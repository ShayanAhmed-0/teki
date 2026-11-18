/**
 * Persistence in MongoDB: per-user settings and chat history. Every query is scoped by userId.
 */
import fs from "node:fs";
import path from "node:path";
import { CONVERSATIONS_DIR, SETTINGS_FILE } from "./config.js";
import { col, type ConversationDoc, type RepoRef, type SowDoc, type SowRef } from "./db.js";
import { queueSync, removeSources } from "./embeddings.js";
import type { SowReport } from "./harness/sow.js";
import type { DisplayItem } from "./harness/display.js";
import type { TranscriptEntry } from "./harness/types.js";

export type { RepoRef, SowRef } from "./db.js";

// ---------- Settings (non-secret; API keys stay in the browser) ----------

export type UserSettings = Record<string, unknown>;

export async function loadSettings(userId: string): Promise<UserSettings> {
  return (await (await col.settings()).findOne({ _id: userId }))?.data ?? {};
}

export async function saveSettings(userId: string, settings: UserSettings): Promise<UserSettings> {
  // Defence in depth: never persist anything that looks like a key, even if a client sends it.
  const clean = JSON.parse(JSON.stringify(settings, (k, v) => (/api.?key|secret|token|password/i.test(k) ? undefined : v)));
  if (JSON.stringify(clean).length > 64_000) throw Object.assign(new Error("Settings are too large."), { status: 400 });
  await (await col.settings()).updateOne({ _id: userId }, { $set: { data: clean, updatedAt: new Date() } }, { upsert: true });
  return clean;
}

// ---------- Conversations ----------

/** API shape (dates as ISO strings, no internal fields). */
export interface StoredConversation {
  id: string;
  /** Organization whose repositories and projects the chat uses. */
  orgId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  repos: RepoRef[];
  display: DisplayItem[];
  transcript: TranscriptEntry[];
  native: { key: string; messages: unknown[] } | null;
  sow: SowRef | null;
  report: SowReport | null;
  projectId: string | null;
  kind: "help" | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  repos: RepoRef[];
  sow: SowRef | null;
  projectId: string | null;
  kind: "help" | null;
  messages: number;
}

const ID_RE = /^[a-zA-Z0-9-]{8,64}$/;
function checkId(id: string) {
  if (!ID_RE.test(id)) throw Object.assign(new Error("Invalid chat id"), { status: 400 });
}

function fromDoc(d: ConversationDoc): StoredConversation {
  return {
    id: d._id,
    orgId: d.orgId,
    title: d.title,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    repos: d.repos,
    display: d.display,
    transcript: d.transcript,
    native: d.native,
    sow: d.sow ?? null,
    report: d.report ?? null,
    projectId: d.projectId ?? null,
    kind: d.kind ?? null,
  };
}

/** MongoDB documents max out at 16 MB. Provider-native history (full tool results) is the bulky part; drop it when
 * it gets large. The chat still continues from the provider-neutral transcript. */
const MAX_NATIVE_BYTES = 8 * 1024 * 1024;

function toDoc(userId: string, c: StoredConversation): ConversationDoc {
  let native = c.native;
  if (native && JSON.stringify(native.messages).length > MAX_NATIVE_BYTES) native = null;
  return {
    _id: c.id,
    userId,
    orgId: c.orgId,
    title: c.title,
    createdAt: new Date(c.createdAt),
    updatedAt: new Date(c.updatedAt),
    repos: c.repos,
    display: c.display,
    transcript: c.transcript,
    native,
    sow: c.sow ?? null,
    report: c.report ?? null,
    projectId: c.projectId ?? null,
    kind: c.kind ?? null,
  };
}

export async function getConversation(userId: string, id: string): Promise<StoredConversation | null> {
  checkId(id);
  const d = await (await col.conversations()).findOne({ _id: id, userId });
  return d ? fromDoc(d) : null;
}

export async function saveConversation(userId: string, c: StoredConversation): Promise<void> {
  checkId(c.id);
  const doc = toDoc(userId, c);
  // Filter on userId too, so one user can never overwrite another user's chat.
  await (await col.conversations()).replaceOne({ _id: c.id, userId }, doc, { upsert: true });
}

export async function deleteConversation(userId: string, id: string): Promise<void> {
  checkId(id);
  await (await col.conversations()).deleteOne({ _id: id, userId });
}

/** The user's own chats in one organization. */
export async function listConversations(userId: string, orgId: string): Promise<ConversationSummary[]> {
  const docs = await (await col.conversations())
    .find({ userId, orgId }, { projection: { title: 1, createdAt: 1, updatedAt: 1, repos: 1, sow: 1, projectId: 1, kind: 1, "display.role": 1 } })
    .sort({ updatedAt: -1 })
    .limit(500)
    .toArray();
  return docs.map((d) => ({
    id: d._id,
    title: d.title,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
    repos: d.repos,
    sow: d.sow ?? null,
    projectId: d.projectId ?? null,
    kind: d.kind ?? null,
    messages: (d.display ?? []).filter((x) => x.role === "user").length,
  }));
}

// ---------- Scope-of-work documents ----------

/** SOWs belong to an organization; every member can see them. */
export interface SowSummary {
  id: string;
  createdBy: string;
  title: string;
  fileName: string | null;
  chars: number;
  projectId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredSow extends SowSummary {
  text: string;
}

const sowSummary = (d: Omit<SowDoc, "text"> & { text?: string }): SowSummary => ({
  id: d._id,
  createdBy: d.createdBy,
  title: d.title,
  fileName: d.fileName,
  chars: d.chars,
  projectId: d.projectId ?? null,
  createdAt: d.createdAt.toISOString(),
  updatedAt: d.updatedAt.toISOString(),
});

/** SOWs of restricted projects the user can't see are excluded (hidden = those project ids). */
const visible = (orgId: string, hidden: string[]) => (hidden.length ? { orgId, projectId: { $nin: hidden } } : { orgId });

export async function listSows(orgId: string, projectId?: string, hidden: string[] = []): Promise<SowSummary[]> {
  if (projectId && hidden.includes(projectId)) return [];
  const docs = await (await col.sows()).find(projectId ? { orgId, projectId } : visible(orgId, hidden), { projection: { text: 0 } }).sort({ updatedAt: -1 }).limit(500).toArray();
  return docs.map(sowSummary);
}

export async function getSow(orgId: string, id: string, hidden: string[] = []): Promise<StoredSow | null> {
  checkId(id);
  const d = await (await col.sows()).findOne({ _id: id, ...visible(orgId, hidden) });
  return d ? { ...sowSummary(d), text: d.text } : null;
}

export async function createSow(
  orgId: string,
  createdBy: string,
  input: { id: string; title: string; fileName: string | null; mimeType: string | null; text: string; projectId?: string | null },
): Promise<SowSummary> {
  checkId(input.id);
  const now = new Date();
  const doc: SowDoc = { _id: input.id, orgId, createdBy, ...input, projectId: input.projectId ?? null, chars: input.text.length, createdAt: now, updatedAt: now };
  delete (doc as { id?: string }).id;
  await (await col.sows()).insertOne(doc);
  queueSync("sow", doc._id);
  return sowSummary(doc);
}

export async function updateSow(orgId: string, id: string, patch: { title?: string; text?: string; projectId?: string | null }, hidden: string[] = []): Promise<SowSummary | null> {
  checkId(id);
  const set: Partial<SowDoc> = { updatedAt: new Date() };
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.text !== undefined) Object.assign(set, { text: patch.text, chars: patch.text.length });
  if (patch.projectId !== undefined) set.projectId = patch.projectId;
  const d = await (await col.sows()).findOneAndUpdate({ _id: id, ...visible(orgId, hidden) }, { $set: set }, { returnDocument: "after", projection: { text: 0 } });
  if (d) queueSync("sow", id);
  return d ? sowSummary(d) : null;
}

export async function deleteSow(orgId: string, id: string, hidden: string[] = []): Promise<void> {
  checkId(id);
  const r = await (await col.sows()).deleteOne({ _id: id, ...visible(orgId, hidden) });
  if (r.deletedCount) await removeSources(orgId, { source: "sow", sourceIds: [id] });
}

// ---------- One-time import of the earlier file-based store ----------

/** Earlier versions kept chats/settings as files in ~/.teki. Give them to the first (admin) account. */
export async function importLegacyFileData(userId: string, orgId: string): Promise<void> {
  let imported = 0;
  if (fs.existsSync(CONVERSATIONS_DIR)) {
    for (const name of fs.readdirSync(CONVERSATIONS_DIR)) {
      if (!name.endsWith(".json")) continue;
      const file = path.join(CONVERSATIONS_DIR, name);
      try {
        const c = JSON.parse(fs.readFileSync(file, "utf8")) as StoredConversation;
        await saveConversation(userId, { ...c, orgId });
        fs.renameSync(file, `${file}.imported`);
        imported++;
      } catch (err) {
        console.warn(`[store] could not import ${name}:`, (err as Error).message);
      }
    }
  }
  if (fs.existsSync(SETTINGS_FILE)) {
    try {
      const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) as UserSettings;
      if (Object.keys(s).length) await saveSettings(userId, s);
      fs.renameSync(SETTINGS_FILE, `${SETTINGS_FILE}.imported`);
    } catch (err) {
      console.warn("[store] could not import settings:", (err as Error).message);
    }
  }
  if (imported) console.log(`[store] imported ${imported} chat(s) from files`);
}
