/**
 * Projects: a named body of work (client project, product, prototype) that groups repositories, scope-of-work
 * documents, live links, screenshots and other materials. Every query is scoped by orgId.
 *
 * File bytes live in GridFS; metadata (and text extracted from documents) in `project_files`, which has a text
 * index so chats can ask "did we build something like this before?" across every project.
 */
import crypto from "node:crypto";
import path from "node:path";
import type { Readable } from "node:stream";
import type { ObjectId } from "mongodb";
import { col, getDb, projectFileBucket, type ProjectDoc, type ProjectFileDoc, type ProjectFileKind, type ProjectLink, type ProjectLinkKind, type RepoRef } from "./db.js";
import { invalidateEmbeddings, queueSync, removeSources, semanticSearch, type SemanticHit } from "./embeddings.js";
import type { OrgContext } from "./orgs.js";
import { extractSowText } from "./sowText.js";

export type { ProjectLink, ProjectLinkKind, ProjectFileKind } from "./db.js";

export const MAX_PROJECT_FILE_BYTES = 25 * 1024 * 1024;
const MAX_LINKS = 50;
const MAX_TAGS = 20;
const MAX_FILES_PER_PROJECT = 500;
export const LINK_KINDS: ProjectLinkKind[] = ["live", "staging", "demo", "design", "docs", "other"];

export class ProjectError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// ---------- Who can see what ----------

/**
 * What one user can see in one organization. Restricted projects (and their files and SOWs) are hidden from
 * members who aren't on the project's access list; admins and the owner see everything.
 */
export interface Scope {
  orgId: string;
  userId: string;
  /** Project ids this user can't see. */
  hidden: string[];
}

export async function scopeFor(org: Pick<OrgContext, "id" | "role">, userId: string): Promise<Scope> {
  if (org.role === "owner" || org.role === "admin") return { orgId: org.id, userId, hidden: [] };
  const hidden = await (await col.projects())
    .find({ orgId: org.id, "access.restricted": true, createdBy: { $ne: userId }, "access.userIds": { $ne: userId } }, { projection: { _id: 1 } })
    .toArray();
  return { orgId: org.id, userId, hidden: hidden.map((d) => d._id) };
}

/** Filters for project documents, and for files/SOWs that may belong to a project. */
const projectQ = (sc: Scope) => (sc.hidden.length ? { orgId: sc.orgId, _id: { $nin: sc.hidden } } : { orgId: sc.orgId });
export const childQ = (sc: Scope) => (sc.hidden.length ? { orgId: sc.orgId, projectId: { $nin: sc.hidden } } : { orgId: sc.orgId });

// ---------- API shapes ----------

export interface ProjectView {
  id: string;
  name: string;
  description: string;
  client: string;
  tags: string[];
  repos: RepoRef[];
  links: ProjectLink[];
  createdBy: string;
  access: { restricted: boolean; userIds: string[] };
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummary extends ProjectView {
  counts: { screenshots: number; documents: number; sows: number; chats: number };
  /** URL of the newest screenshot, for a thumbnail. */
  cover: string | null;
}

export interface ProjectFileView {
  id: string;
  projectId: string;
  kind: ProjectFileKind;
  name: string;
  title: string;
  caption: string;
  mimeType: string;
  size: number;
  /** Characters of extracted text (0 when the file has none). */
  chars: number;
  url: string;
  createdAt: string;
  updatedAt: string;
}

const ID_RE = /^[a-zA-Z0-9-]{8,64}$/;
function checkId(id: string, what = "id") {
  if (!ID_RE.test(id)) throw new ProjectError(400, `Invalid ${what}`);
}

export const fileUrl = (projectId: string, fileId: string) => `/api/projects/${projectId}/files/${fileId}/raw`;

const view = (d: ProjectDoc): ProjectView => ({
  id: d._id,
  name: d.name,
  description: d.description,
  client: d.client,
  tags: d.tags,
  repos: d.repos,
  links: d.links,
  createdBy: d.createdBy,
  access: { restricted: Boolean(d.access?.restricted), userIds: d.access?.userIds ?? [] },
  createdAt: d.createdAt.toISOString(),
  updatedAt: d.updatedAt.toISOString(),
});

const fileView = (d: Omit<ProjectFileDoc, "text"> & { text?: string | null; chars?: number }): ProjectFileView => ({
  id: d._id,
  projectId: d.projectId,
  kind: d.kind,
  name: d.name,
  title: d.title,
  caption: d.caption,
  mimeType: d.mimeType,
  size: d.size,
  chars: d.chars ?? d.text?.length ?? 0,
  url: fileUrl(d.projectId, d._id),
  createdAt: d.createdAt.toISOString(),
  updatedAt: d.updatedAt.toISOString(),
});

// ---------- Input validation ----------

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

function parseTags(input: unknown): string[] {
  if (input == null) return [];
  const list = Array.isArray(input) ? input : String(input).split(",");
  const out: string[] = [];
  for (const t of list) {
    const tag = str(t, 40);
    if (tag && !out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  return out.slice(0, MAX_TAGS);
}

export function parseLinks(input: unknown): ProjectLink[] {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new ProjectError(400, "links must be an array");
  if (input.length > MAX_LINKS) throw new ProjectError(400, `A project can have at most ${MAX_LINKS} links.`);
  return input.map((raw) => {
    const l = (raw ?? {}) as Record<string, unknown>;
    let url: URL;
    try {
      url = new URL(str(l.url, 2000));
    } catch {
      throw new ProjectError(400, `"${str(l.url, 80)}" is not a valid URL.`);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new ProjectError(400, "Links must start with http:// or https://");
    const kind = LINK_KINDS.includes(l.kind as ProjectLinkKind) ? (l.kind as ProjectLinkKind) : "live";
    const note = str(l.note, 300);
    return {
      id: typeof l.id === "string" && ID_RE.test(l.id) ? l.id : crypto.randomUUID(),
      label: str(l.label, 120) || url.hostname,
      url: url.toString(),
      kind,
      ...(note ? { note } : {}),
    };
  });
}

export interface ProjectInput {
  name?: unknown;
  description?: unknown;
  client?: unknown;
  tags?: unknown;
  links?: unknown;
  /** Already validated by the caller (repository access is checked there). */
  repos?: RepoRef[];
}

// ---------- Projects ----------

export async function listProjects(sc: Scope): Promise<ProjectSummary[]> {
  const orgId = sc.orgId;
  const [docs, fileCounts, covers, sowCounts, chatCounts] = await Promise.all([
    (await col.projects()).find(projectQ(sc)).sort({ updatedAt: -1 }).limit(500).toArray(),
    (await col.projectFiles())
      .aggregate<{ _id: { p: string; k: ProjectFileKind }; n: number }>([{ $match: { orgId } }, { $group: { _id: { p: "$projectId", k: "$kind" }, n: { $sum: 1 } } }])
      .toArray(),
    (await col.projectFiles())
      .aggregate<{ _id: string; f: string }>([
        { $match: { orgId, kind: "screenshot" } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: "$projectId", f: { $first: "$_id" } } },
      ])
      .toArray(),
    (await col.sows()).aggregate<{ _id: string; n: number }>([{ $match: { orgId, projectId: { $type: "string" } } }, { $group: { _id: "$projectId", n: { $sum: 1 } } }]).toArray(),
    (await col.conversations())
      .aggregate<{ _id: string; n: number }>([{ $match: { orgId, projectId: { $type: "string" } } }, { $group: { _id: "$projectId", n: { $sum: 1 } } }])
      .toArray(),
  ]);
  const count = (list: { _id: string; n: number }[], id: string) => list.find((x) => x._id === id)?.n ?? 0;
  return docs.map((d) => {
    const cover = covers.find((c) => c._id === d._id);
    return {
      ...view(d),
      counts: {
        screenshots: fileCounts.find((c) => c._id.p === d._id && c._id.k === "screenshot")?.n ?? 0,
        documents: fileCounts.find((c) => c._id.p === d._id && c._id.k === "document")?.n ?? 0,
        sows: count(sowCounts, d._id),
        chats: count(chatCounts, d._id),
      },
      cover: cover ? fileUrl(d._id, cover.f) : null,
    };
  });
}

export async function getProject(sc: Scope, id: string): Promise<ProjectView | null> {
  checkId(id, "project id");
  if (sc.hidden.includes(id)) return null;
  const d = await (await col.projects()).findOne({ _id: id, orgId: sc.orgId });
  return d ? view(d) : null;
}

export async function requireProject(sc: Scope, id: string): Promise<ProjectView> {
  const p = await getProject(sc, id);
  if (!p) throw new ProjectError(404, "Project not found.");
  return p;
}

/** Find a project by id or (case-insensitive) name. */
export async function findProject(sc: Scope, idOrName: string): Promise<ProjectView | null> {
  const key = idOrName.trim();
  if (ID_RE.test(key)) {
    const byId = await getProject(sc, key);
    if (byId) return byId;
  }
  const all = await (await col.projects()).find(projectQ(sc)).toArray();
  const lower = key.toLowerCase();
  const hit = all.find((p) => p.name.toLowerCase() === lower) ?? all.find((p) => p.name.toLowerCase().includes(lower));
  return hit ? view(hit) : null;
}

export async function createProject(orgId: string, createdBy: string, input: ProjectInput): Promise<ProjectView> {
  const name = str(input.name, 120);
  if (!name) throw new ProjectError(400, "A project needs a name.");
  const now = new Date();
  const doc: ProjectDoc = {
    _id: crypto.randomUUID(),
    orgId,
    createdBy,
    name,
    description: str(input.description, 20_000),
    client: str(input.client, 120),
    tags: parseTags(input.tags),
    repos: input.repos ?? [],
    links: parseLinks(input.links),
    createdAt: now,
    updatedAt: now,
  };
  await (await col.projects()).insertOne(doc);
  queueSync("project", doc._id);
  return view(doc);
}

export async function updateProject(sc: Scope, id: string, input: ProjectInput): Promise<ProjectView> {
  await requireProject(sc, id);
  const orgId = sc.orgId;
  const set: Partial<ProjectDoc> = { updatedAt: new Date() };
  if (input.name !== undefined) {
    const name = str(input.name, 120);
    if (!name) throw new ProjectError(400, "A project needs a name.");
    set.name = name;
  }
  if (input.description !== undefined) set.description = str(input.description, 20_000);
  if (input.client !== undefined) set.client = str(input.client, 120);
  if (input.tags !== undefined) set.tags = parseTags(input.tags);
  if (input.links !== undefined) set.links = parseLinks(input.links);
  if (input.repos !== undefined) set.repos = input.repos;
  const d = await (await col.projects()).findOneAndUpdate({ _id: id, orgId }, { $set: set }, { returnDocument: "after" });
  if (!d) throw new ProjectError(404, "Project not found.");
  queueSync("project", id);
  return view(d);
}

export async function touchProject(orgId: string, id: string): Promise<void> {
  await (await col.projects()).updateOne({ _id: id, orgId }, { $set: { updatedAt: new Date() } });
}

/**
 * Deletes the project and its screenshots/materials. Its SOWs stay in the SOW library and its chats stay in the
 * history; both are just detached from the project.
 */
export async function deleteProject(sc: Scope, id: string): Promise<void> {
  await requireProject(sc, id);
  const orgId = sc.orgId;
  const sowIds = (await (await col.sows()).find({ orgId, projectId: id }, { projection: { _id: 1 } }).toArray()).map((s) => s._id);
  const files = await (await col.projectFiles()).find({ orgId, projectId: id }, { projection: { _id: 1 } }).toArray();
  const bucket = await projectFileBucket();
  for (const f of files) await bucket.delete(f._id as unknown as ObjectId).catch(() => {});
  await (await col.projectFiles()).deleteMany({ orgId, projectId: id });
  await (await col.sows()).updateMany({ orgId, projectId: id }, { $set: { projectId: null } });
  await (await col.conversations()).updateMany({ orgId, projectId: id }, { $set: { projectId: null } });
  await (await col.projects()).deleteOne({ _id: id, orgId });
  await removeSources(orgId, { projectId: id, source: "project" });
  await removeSources(orgId, { projectId: id, source: "file" });
  for (const s of sowIds) queueSync("sow", s); // SOWs stay in the library, now without a project
}

// ---------- Files (screenshots & materials) ----------

const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };
const DOC_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
};

/** Image type from the file's magic bytes (never trust the client's content type). */
function sniffImage(data: Buffer): string | null {
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.subarray(0, 6).toString("latin1") === "GIF87a" || data.subarray(0, 6).toString("latin1") === "GIF89a") return "image/gif";
  if (data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** Content types the browser may render inline. Everything else is served as a download. */
export const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"]);

export async function listProjectFiles(sc: Scope, projectId: string): Promise<ProjectFileView[]> {
  checkId(projectId, "project id");
  if (sc.hidden.includes(projectId)) return [];
  const orgId = sc.orgId;
  const docs = await (await col.projectFiles())
    .aggregate<ProjectFileDoc & { chars: number }>([
      { $match: { orgId, projectId } },
      { $sort: { createdAt: -1 } },
      { $addFields: { chars: { $strLenCP: { $ifNull: ["$text", ""] } } } },
      { $project: { text: 0 } },
    ])
    .toArray();
  return docs.map(fileView);
}

export async function addProjectFile(
  sc: Scope,
  projectId: string,
  input: { fileName: string; data: Buffer; createdBy: string; kind?: unknown; title?: unknown; caption?: unknown },
): Promise<ProjectFileView> {
  await requireProject(sc, projectId);
  const orgId = sc.orgId;
  const files = await col.projectFiles();
  if ((await files.countDocuments({ orgId, projectId })) >= MAX_FILES_PER_PROJECT) {
    throw new ProjectError(400, `A project can hold at most ${MAX_FILES_PER_PROJECT} files.`);
  }
  const name = path.basename(input.fileName).slice(0, 200) || "file";
  const ext = path.extname(name).toLowerCase();
  const image = sniffImage(input.data);
  const kind: ProjectFileKind = input.kind === "document" || input.kind === "screenshot" ? input.kind : image ? "screenshot" : "document";
  if (kind === "screenshot" && !image) throw new ProjectError(400, "Screenshots must be PNG, JPEG, GIF or WebP images.");

  let text: string | null = null;
  if (!image) {
    try {
      text = await extractSowText(name, input.data);
    } catch {
      text = null; // stored as a plain attachment (e.g. .zip, .pptx, .fig): downloadable, not searchable by content
    }
  }
  const mimeType = image ?? (ext === ".pdf" && input.data.subarray(0, 5).toString("latin1") === "%PDF-" ? "application/pdf" : DOC_TYPES[ext] ?? IMAGE_TYPES[ext] ?? "application/octet-stream");
  const now = new Date();
  const doc: ProjectFileDoc = {
    _id: crypto.randomUUID(),
    orgId,
    createdBy: input.createdBy,
    projectId,
    kind,
    name,
    title: str(input.title, 160) || path.basename(name, ext).replace(/[_-]+/g, " ").trim() || name,
    caption: str(input.caption, 2000),
    mimeType,
    size: input.data.length,
    text,
    createdAt: now,
    updatedAt: now,
  };

  const bucket = await projectFileBucket();
  await new Promise<void>((resolve, reject) => {
    const up = bucket.openUploadStreamWithId(doc._id as unknown as ObjectId, name, { metadata: { orgId, projectId, contentType: mimeType } });
    up.once("finish", () => resolve());
    up.once("error", reject);
    up.end(input.data);
  });
  try {
    await files.insertOne(doc);
  } catch (err) {
    await bucket.delete(doc._id as unknown as ObjectId).catch(() => {});
    throw err;
  }
  await touchProject(orgId, projectId);
  queueSync("file", doc._id);
  return fileView(doc);
}

export async function updateProjectFile(sc: Scope, projectId: string, fileId: string, patch: { title?: unknown; caption?: unknown; kind?: unknown }): Promise<ProjectFileView> {
  await requireProject(sc, projectId);
  checkId(fileId, "file id");
  const orgId = sc.orgId;
  const set: Partial<ProjectFileDoc> = { updatedAt: new Date() };
  if (patch.title !== undefined) {
    const title = str(patch.title, 160);
    if (title) set.title = title;
  }
  if (patch.caption !== undefined) set.caption = str(patch.caption, 2000);
  const files = await col.projectFiles();
  if (patch.kind === "document" || patch.kind === "screenshot") {
    const cur = await files.findOne({ _id: fileId, orgId, projectId }, { projection: { mimeType: 1 } });
    if (patch.kind === "screenshot" && cur && !cur.mimeType.startsWith("image/")) throw new ProjectError(400, "Only images can be screenshots.");
    set.kind = patch.kind;
  }
  const d = await files.findOneAndUpdate({ _id: fileId, orgId, projectId }, { $set: set }, { returnDocument: "after", projection: { text: 0 } });
  if (!d) throw new ProjectError(404, "File not found.");
  queueSync("file", fileId);
  return fileView(d);
}

export async function deleteProjectFile(sc: Scope, projectId: string, fileId: string): Promise<void> {
  await requireProject(sc, projectId);
  checkId(fileId, "file id");
  const orgId = sc.orgId;
  const r = await (await col.projectFiles()).deleteOne({ _id: fileId, orgId, projectId });
  if (r.deletedCount) {
    await (await projectFileBucket()).delete(fileId as unknown as ObjectId).catch(() => {});
    await removeSources(orgId, { source: "file", sourceIds: [fileId] });
  }
}

/** Which organization a project file belongs to (for routes that can't carry the org header, like <img src>). */
export async function fileOrg(projectId: string, fileId: string): Promise<string | null> {
  checkId(projectId, "project id");
  checkId(fileId, "file id");
  const d = await (await col.projectFiles()).findOne({ _id: fileId, projectId }, { projection: { orgId: 1 } });
  return d?.orgId ?? null;
}

export async function openProjectFile(sc: Scope, projectId: string, fileId: string): Promise<{ file: ProjectFileView; stream: Readable } | null> {
  checkId(projectId, "project id");
  checkId(fileId, "file id");
  if (sc.hidden.includes(projectId)) return null;
  const d = await (await col.projectFiles()).findOne({ _id: fileId, orgId: sc.orgId, projectId }, { projection: { text: 0 } });
  if (!d) return null;
  const stream = (await projectFileBucket()).openDownloadStream(fileId as unknown as ObjectId);
  return { file: fileView(d), stream };
}

/** Text of a project document or SOW by id, for the read_project_document tool. */
export async function getDocumentText(
  sc: Scope,
  docId: string,
): Promise<{ kind: "document" | "screenshot" | "sow"; title: string; projectId: string | null; text: string | null } | null> {
  if (!ID_RE.test(docId)) return null;
  const f = await (await col.projectFiles()).findOne({ _id: docId, ...childQ(sc) });
  if (f) return { kind: f.kind, title: f.title, projectId: f.projectId, text: f.text ?? (f.caption || null) };
  const s = await (await col.sows()).findOne({ _id: docId, ...childQ(sc) });
  if (s) return { kind: "sow", title: s.title, projectId: s.projectId ?? null, text: s.text };
  return null;
}

// ---------- Search across projects ----------

const STOPWORDS = new Set(
  "a an and are as at be but by can did do for from had has have how i in into is it its me my of on or our similar something that the their them there this to us was we were what when where which who will with you your built build before project projects app apps feature".split(" "),
);

export function searchTerms(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}+#.-]*/gu) ?? [];
  const out = new Set<string>();
  for (const w of words) {
    const t = w.replace(/[.-]+$/, "");
    if (t.length < 2 || STOPWORDS.has(t)) continue;
    // Crude stemming so "dashboards" matches "dashboard" and "booking" matches "book".
    out.add(t.length > 4 ? t.replace(/(ies|es|s|ing|ed)$/, (m) => (m === "ies" ? "y" : "")) : t);
  }
  return [...out].slice(0, 20);
}

function countHits(text: string, terms: string[]): number {
  const hay = text.toLowerCase();
  return terms.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
}

function snippets(text: string, terms: string[], max = 2): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const l = line.trim();
    if (l.length < 4 || countHits(l, terms) === 0) continue;
    out.push(l.length > 260 ? `${l.slice(0, 257)}...` : l);
    if (out.length >= max) break;
  }
  return out;
}

export interface ProjectSearchHit {
  project: ProjectView;
  score: number;
  /** Matched documents/SOWs with snippets. */
  documents: { id: string; kind: "document" | "sow"; title: string; snippets: string[] }[];
  screenshots: ProjectFileView[];
  matchedScreenshotIds: string[];
  sows: { id: string; title: string }[];
  otherDocuments: { id: string; title: string; name: string }[];
}


/** Semantic matches below this cosine similarity are ignored; above it they score in proportion. */
const SEM_FLOOR = 0.25;
const semScore = (s: number) => Math.max(0, s - SEM_FLOOR) * 40;

function excerpt(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 260 ? `${t.slice(0, 257)}...` : t;
}

/**
 * Ranks the user's projects against a free-text query. Combines meaning-based search (embeddings, when configured)
 * with keyword matching on the project fields (name, tags, description, links, repos) and a full-text search over
 * project materials, screenshot captions and SOWs. An empty query lists every project (most recently updated first).
 */
export async function searchProjects(
  sc: Scope,
  query: string,
  limit = 6,
): Promise<{ hits: ProjectSearchHit[]; total: number; librarySows: { id: string; title: string; snippets: string[] }[]; semantic: boolean }> {
  const orgId = sc.orgId;
  const terms = searchTerms(query);
  const [projectDocs, semHitsRaw] = await Promise.all([
    (await col.projects()).find(projectQ(sc)).sort({ updatedAt: -1 }).limit(500).toArray(),
    query.trim() ? semanticSearch(orgId, query, sc.hidden, 80) : Promise.resolve([] as SemanticHit[]),
  ]);
  const projects = projectDocs.map(view);
  const scores = new Map<string, number>();
  const add = (id: string, n: number) => scores.set(id, (scores.get(id) ?? 0) + n);

  for (const p of projects) {
    if (!terms.length) {
      if (!semHitsRaw.length) add(p.id, 1);
      continue;
    }
    add(
      p.id,
      countHits(p.name, terms) * 6 +
        countHits(p.tags.join(" "), terms) * 5 +
        countHits(p.client, terms) * 3 +
        countHits(p.description, terms) * 2 +
        countHits(p.links.map((l) => `${l.label} ${l.url} ${l.note ?? ""}`).join(" "), terms) * 2 +
        countHits(p.repos.map((r) => r.fullName.replace(/[/_-]/g, " ")).join(" "), terms) * 2,
    );
  }

  type FileHit = Pick<ProjectFileDoc, "_id" | "projectId" | "kind" | "title"> & { score: number };
  type SowHit = { _id: string; projectId?: string | null; title: string; score: number };
  let fileHits: FileHit[] = [];
  let sowHits: SowHit[] = [];
  if (terms.length) {
    const search = terms.join(" ");
    [fileHits, sowHits] = await Promise.all([
      (await col.projectFiles())
        .find({ ...childQ(sc), $text: { $search: search } }, { projection: { _id: 1, projectId: 1, kind: 1, title: 1, score: { $meta: "textScore" } } })
        .sort({ score: { $meta: "textScore" } })
        .limit(60)
        .toArray() as unknown as Promise<FileHit[]>,
      (await col.sows())
        .find({ ...childQ(sc), $text: { $search: search } }, { projection: { _id: 1, projectId: 1, title: 1, score: { $meta: "textScore" } } })
        .sort({ score: { $meta: "textScore" } })
        .limit(30)
        .toArray() as unknown as Promise<SowHit[]>,
    ]);
    for (const f of fileHits) add(f.projectId, Math.min(f.score, 10) * 2);
    for (const s of sowHits) if (s.projectId) add(s.projectId, Math.min(s.score, 10) * 2);
  }

  // Meaning-based matches: keep the strong ones (relative to the best match) and fold them into the ranking.
  const top = semHitsRaw[0]?.score ?? 0;
  const semHits = semHitsRaw.filter((h) => h.score >= SEM_FLOOR && h.score >= top - 0.15);
  const semFileIds = semHits.filter((h) => h.source === "file").map((h) => h.sourceId);
  const semSowIds = semHits.filter((h) => h.source === "sow").map((h) => h.sourceId);
  const [semFiles, semSows] = await Promise.all([
    semFileIds.length ? (await col.projectFiles()).find({ ...childQ(sc), _id: { $in: semFileIds } }, { projection: { _id: 1, projectId: 1, kind: 1, title: 1 } }).toArray() : [],
    semSowIds.length ? (await col.sows()).find({ ...childQ(sc), _id: { $in: semSowIds } }, { projection: { _id: 1, projectId: 1, title: 1 } }).toArray() : [],
  ]);
  const semExcerpt = new Map<string, string>();
  for (const h of semHits) {
    semExcerpt.set(h.sourceId, excerpt(h.text));
    if (h.source === "project" && h.projectId) add(h.projectId, semScore(h.score) * 1.5);
    else if (h.projectId) add(h.projectId, semScore(h.score));
  }
  for (const f of semFiles) {
    if (fileHits.some((x) => x._id === f._id)) continue;
    fileHits.push({ ...f, score: 0 });
  }
  for (const s of semSows) {
    if (sowHits.some((x) => x._id === s._id)) continue;
    sowHits.push({ ...s, score: 0 });
  }

  const ranked = projects
    .filter((p) => (scores.get(p.id) ?? 0) > 0)
    .sort((a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0))
    .slice(0, limit);
  const ids = ranked.map((p) => p.id);

  const [allFiles, allSows, matchedTexts] = await Promise.all([
    ids.length ? (await col.projectFiles()).find({ orgId, projectId: { $in: ids } }, { projection: { text: 0 } }).sort({ createdAt: -1 }).toArray() : [],
    ids.length ? (await col.sows()).find({ orgId, projectId: { $in: ids } }, { projection: { _id: 1, title: 1, projectId: 1 } }).toArray() : [],
    terms.length
      ? Promise.all([
          (await col.projectFiles()).find({ orgId, _id: { $in: fileHits.filter((f) => f.kind === "document").slice(0, 15).map((f) => f._id) } }, { projection: { _id: 1, text: 1 } }).toArray(),
          (await col.sows()).find({ orgId, _id: { $in: sowHits.slice(0, 15).map((s) => s._id) } }, { projection: { _id: 1, text: 1 } }).toArray(),
        ])
      : [[], []],
  ]);
  const textOf = new Map<string, string>();
  for (const d of [...matchedTexts[0], ...matchedTexts[1]]) textOf.set(d._id, d.text ?? "");
  /** Keyword snippets, else the passage that matched by meaning. */
  const snips = (id: string) => {
    const kw = terms.length ? snippets(textOf.get(id) ?? "", terms) : [];
    if (kw.length) return kw;
    const sem = semExcerpt.get(id);
    return sem ? [sem] : [];
  };

  const hits: ProjectSearchHit[] = ranked.map((project) => {
    const files = allFiles.filter((f) => f.projectId === project.id);
    const matchedFiles = fileHits.filter((f) => f.projectId === project.id);
    const matchedDocIds = new Set(matchedFiles.filter((f) => f.kind === "document").map((f) => f._id));
    const documents: ProjectSearchHit["documents"] = [
      ...matchedFiles.filter((f) => f.kind === "document").map((f) => ({ id: f._id, kind: "document" as const, title: f.title, snippets: snips(f._id) })),
      ...sowHits.filter((s) => s.projectId === project.id).map((s) => ({ id: s._id, kind: "sow" as const, title: s.title, snippets: snips(s._id) })),
    ].slice(0, 6);
    return {
      project,
      score: Math.round(scores.get(project.id) ?? 0),
      documents,
      screenshots: files.filter((f) => f.kind === "screenshot").map(fileView),
      matchedScreenshotIds: matchedFiles.filter((f) => f.kind === "screenshot").map((f) => f._id),
      sows: allSows.filter((s) => s.projectId === project.id).map((s) => ({ id: s._id, title: s.title })),
      otherDocuments: files.filter((f) => f.kind === "document" && !matchedDocIds.has(f._id)).map((f) => ({ id: f._id, title: f.title, name: f.name })),
    };
  });

  const librarySows = sowHits
    .filter((s) => !s.projectId)
    .slice(0, 5)
    .map((s) => ({ id: s._id, title: s.title, snippets: snips(s._id) }));

  return { hits, total: projects.length, librarySows, semantic: semHitsRaw.length > 0 };
}

// ---------- Access restrictions ----------

/** Restrict a project to some members (plus its creator and the org's admins), or open it to the whole org. */
export async function setProjectAccess(sc: Scope, id: string, input: { restricted?: unknown; userIds?: unknown }, orgMemberIds: Set<string>): Promise<ProjectView> {
  const cur = await requireProject(sc, id);
  const restricted = input.restricted === undefined ? cur.access.restricted : Boolean(input.restricted);
  let userIds = cur.access.userIds;
  if (input.userIds !== undefined) {
    if (!Array.isArray(input.userIds)) throw new ProjectError(400, "userIds must be an array");
    userIds = [...new Set(input.userIds.map(String))];
    const unknown = userIds.filter((u) => !orgMemberIds.has(u));
    if (unknown.length) throw new ProjectError(400, "Only members of this organization can be given access.");
  }
  const d = await (await col.projects()).findOneAndUpdate(
    { _id: id, orgId: sc.orgId },
    { $set: { access: { restricted, userIds: userIds.filter((u) => orgMemberIds.has(u)) }, updatedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!d) throw new ProjectError(404, "Project not found.");
  return view(d);
}

// ---------- Moving between organizations ----------

export interface MoveResult {
  project: ProjectView;
  /** Repositories the target organization has no access to (removed from the project). */
  droppedRepos: string[];
  /** The mover's own chats in the project that moved along. */
  movedChats: number;
  /** Other people's chats in the project: they stay in the old organization, detached from it. */
  detachedChats: number;
}

/**
 * Moves a project with its screenshots, documents and SOWs to another organization. The mover's chats in the
 * project move too; other people's chats stay where they are, detached. Repositories the target org can't reach
 * are dropped, and the access list keeps only people who are members of the target org.
 */
export async function moveProject(sc: Scope, id: string, toOrgId: string, targetRepos: Set<string>): Promise<MoveResult> {
  const p = await requireProject(sc, id);
  const from = sc.orgId;
  if (toOrgId === from) throw new ProjectError(400, "The project is already in that organization.");
  const keep = p.repos.filter((r) => targetRepos.has(r.fullName.toLowerCase()));
  const droppedRepos = p.repos.filter((r) => !keep.includes(r)).map((r) => r.fullName);
  const targetMembers = new Set((await (await col.orgMembers()).find({ orgId: toOrgId }, { projection: { userId: 1 } }).toArray()).map((m) => m.userId));
  const now = new Date();

  const fileIds = (await (await col.projectFiles()).find({ orgId: from, projectId: id }, { projection: { _id: 1 } }).toArray()).map((f) => f._id);
  const sowIds = (await (await col.sows()).find({ orgId: from, projectId: id }, { projection: { _id: 1 } }).toArray()).map((s) => s._id);

  await (await col.projects()).updateOne(
    { _id: id, orgId: from },
    { $set: { orgId: toOrgId, repos: keep, access: { restricted: p.access.restricted, userIds: p.access.userIds.filter((u) => targetMembers.has(u)) }, updatedAt: now } },
  );
  await (await col.projectFiles()).updateMany({ orgId: from, projectId: id }, { $set: { orgId: toOrgId } });
  if (fileIds.length) await (await getDb()).collection("project_files.files").updateMany({ _id: { $in: fileIds } } as never, { $set: { "metadata.orgId": toOrgId } });
  await (await col.sows()).updateMany({ orgId: from, projectId: id }, { $set: { orgId: toOrgId, updatedAt: now } });

  // Chats: the mover's own go along (keeping only repositories and SOWs that exist there); others are detached.
  const convos = await col.conversations();
  const mine = await convos.find({ orgId: from, projectId: id, userId: sc.userId }, { projection: { _id: 1, repos: 1, sow: 1, report: 1 } }).toArray();
  for (const c of mine) {
    const sowMoves = c.sow && sowIds.includes(c.sow.id);
    await convos.updateOne(
      { _id: c._id },
      {
        $set: {
          orgId: toOrgId,
          repos: c.repos.filter((r) => targetRepos.has(r.fullName.toLowerCase())),
          ...(c.sow && !sowMoves ? { sow: null, report: null } : {}),
        },
      },
    );
  }
  const detached = await convos.updateMany({ orgId: from, projectId: id, userId: { $ne: sc.userId } }, { $set: { projectId: null } });

  await (await col.embeddings()).updateMany({ orgId: from, projectId: id }, { $set: { orgId: toOrgId } });
  invalidateEmbeddings(from);
  invalidateEmbeddings(toOrgId);

  const moved = await (await col.projects()).findOne({ _id: id });
  return { project: view(moved!), droppedRepos, movedChats: mine.length, detachedChats: detached.modifiedCount };
}

/** Moves a SOW to another organization's library (detached from its project, if any). */
export async function moveSow(sc: Scope, id: string, toOrgId: string): Promise<void> {
  checkId(id, "SOW id");
  if (toOrgId === sc.orgId) throw new ProjectError(400, "The SOW is already in that organization.");
  const r = await (await col.sows()).updateOne({ _id: id, ...childQ(sc) }, { $set: { orgId: toOrgId, projectId: null, updatedAt: new Date() } });
  if (!r.matchedCount) throw new ProjectError(404, "Scope-of-work document not found.");
  await (await col.embeddings()).updateMany({ source: "sow", sourceId: id }, { $set: { orgId: toOrgId, projectId: null } });
  invalidateEmbeddings(sc.orgId);
  invalidateEmbeddings(toOrgId);
}
