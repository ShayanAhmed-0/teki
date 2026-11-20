/** MongoDB connection, collections and indexes. */
import dns from "node:dns";
import { GridFSBucket, MongoClient, type Binary, type Collection, type Db } from "mongodb";
import type { DisplayItem } from "./harness/display.js";
import type { SowMode, SowReport } from "./harness/sow.js";
import type { TranscriptEntry } from "./harness/types.js";

export interface UserDoc {
  _id: string;
  email: string; // lowercase
  name: string;
  /** Absent for accounts created through a social login. */
  passwordHash?: string;
  avatarUrl?: string;
  role: "admin" | "user";
  /** Organization the user last switched to (default when a request doesn't name one). */
  lastOrgId?: string;
  createdAt: Date;
}

// ---------- Organizations ----------

/** owner: one per org, can do everything. admin: people, GitHub, deleting projects. member: edit content. viewer: read + chat. */
export type OrgRole = "owner" | "admin" | "member" | "viewer";

/** A team/company workspace. Owns GitHub installations, projects, SOWs and their files. */
export interface OrgDoc {
  _id: string;
  name: string;
  ownerId: string;
  /** Every user gets one personal org; it can't be deleted or left. */
  personal: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrgMemberDoc {
  _id: string; // `${orgId}:${userId}`
  orgId: string;
  userId: string;
  role: OrgRole;
  addedBy: string | null;
  createdAt: Date;
}

/** Pending invitation. Accepted with the link's token by a signed-in user with the invited email. */
export interface OrgInviteDoc {
  _id: string;
  /** sha256 of the token in the invite link (the token itself is never stored). */
  tokenHash: string;
  orgId: string;
  email: string; // lowercase
  role: Exclude<OrgRole, "owner">;
  invitedBy: string;
  createdAt: Date;
  expiresAt: Date;
  /** Email delivery, which runs in the background after the link is returned. Absent when SMTP isn't set up. */
  emailStatus?: "sending" | "sent" | "failed";
  emailError?: string;
}

/** A social login linked to a user. */
export interface IdentityDoc {
  _id: string; // `${provider}:${providerUserId}`
  provider: string;
  providerUserId: string;
  userId: string;
  email: string | null;
  username: string | null;
  createdAt: Date;
}

/** In-flight OAuth authorization (CSRF state + PKCE verifier). Expires after 10 minutes. */
export interface OAuthStateDoc {
  _id: string; // state
  provider: string;
  verifier: string;
  mode: "login" | "link" | "install";
  userId: string | null;
  /** install mode: organization the verified installations are connected to. */
  orgId?: string | null;
  next: string;
  installationId: number | null;
  expiresAt: Date;
}

export interface SessionDoc {
  _id: string; // sha256(token)
  userId: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface SettingsDoc {
  _id: string; // userId
  data: Record<string, unknown>;
  updatedAt: Date;
}

export interface RepoRef {
  /** owner/name */
  fullName: string;
  /** Branch/tag/sha; default branch when omitted. */
  ref?: string;
}

export interface ConversationDoc {
  _id: string;
  /** Chats are private to the user who created them... */
  userId: string;
  /** ...and live in one organization, whose repositories and projects they use. */
  orgId: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
  repos: RepoRef[];
  display: DisplayItem[];
  transcript: TranscriptEntry[];
  native: { key: string; messages: unknown[] } | null;
  /** Scope-of-work document attached to the chat, and how to analyse it. */
  sow?: SowRef | null;
  /** Structured project-status report built by the SOW tools. */
  report?: SowReport | null;
  /** Project this chat belongs to (null/absent: a general chat). */
  projectId?: string | null;
  /** "help": an "Ask about TEKI" chat (answers about the app itself, not about code). */
  kind?: "help" | null;
}

export interface SowRef {
  id: string;
  title: string;
  mode: SowMode;
}

/** An uploaded scope-of-work document (text extracted at upload). */
export interface SowDoc {
  _id: string;
  orgId: string;
  createdBy: string;
  title: string;
  fileName: string | null;
  mimeType: string | null;
  text: string;
  chars: number;
  /** Project the SOW belongs to (null/absent: only in the SOW library). */
  projectId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ProjectLinkKind = "live" | "staging" | "demo" | "design" | "docs" | "other";

export interface ProjectLink {
  id: string;
  label: string;
  url: string;
  kind: ProjectLinkKind;
  note?: string;
}

/** A body of work (client project, product, prototype): repos, SOWs, live links, screenshots and materials. */
export interface ProjectDoc {
  _id: string;
  orgId: string;
  createdBy: string;
  name: string;
  description: string;
  client: string;
  tags: string[];
  repos: RepoRef[];
  links: ProjectLink[];
  /** Restricted projects are visible only to the listed members, the creator, and org admins/owner. */
  access?: ProjectAccessDoc;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectAccessDoc {
  restricted: boolean;
  userIds: string[];
}

/** One embedded chunk of a project, project file or SOW, for semantic search. */
export interface EmbeddingDoc {
  _id: string; // `${source}:${sourceId}:${chunk}`
  orgId: string;
  /** Project the source belongs to (null: a SOW that's only in the library). */
  projectId: string | null;
  source: "project" | "file" | "sow";
  sourceId: string;
  chunk: number;
  text: string;
  /** sha256 of model + the source's full text; unchanged sources aren't re-embedded. */
  hash: string;
  model: string;
  /** float32 little-endian. */
  vector: Binary;
  updatedAt: Date;
}

export type ProjectFileKind = "screenshot" | "document";

/** A file attached to a project. The bytes live in GridFS (bucket "project_files", same _id). */
export interface ProjectFileDoc {
  _id: string;
  orgId: string;
  createdBy: string;
  projectId: string;
  kind: ProjectFileKind;
  /** Original file name. */
  name: string;
  title: string;
  caption: string;
  mimeType: string;
  size: number;
  /** Text extracted from documents (null for images and files we can't read). */
  text: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Which TEKI organization a GitHub App installation belongs to. */
export interface InstallationDoc {
  _id: number; // GitHub installation id
  orgId: string; // the organization that owns the connection (can share, move or disconnect it everywhere)
  /** Other organizations that can also use this installation's repositories. */
  sharedWith?: string[];
  account: string;
  claimedBy: string;
  claimedAt: Date;
}

let client: MongoClient | null = null;
let db: Db | null = null;
let connecting: Promise<Db> | null = null;

/**
 * Node on some Windows setups only sees 127.0.0.1 as its DNS server and can't resolve the SRV records that
 * mongodb+srv:// URIs need. Fall back to public resolvers (override with TEKI_DNS_SERVERS) in that case.
 */
async function ensureSrvResolvable(uri: string): Promise<void> {
  if (!uri.startsWith("mongodb+srv://")) return;
  const host = new URL(uri.replace("mongodb+srv://", "http://")).hostname;
  try {
    await dns.promises.resolveSrv(`_mongodb._tcp.${host}`);
  } catch {
    const servers = (process.env.TEKI_DNS_SERVERS || "1.1.1.1,8.8.8.8").split(",").map((s) => s.trim()).filter(Boolean);
    dns.setServers(servers);
    console.warn(`[db] system DNS couldn't resolve the Atlas SRV record; using ${servers.join(", ")}`);
  }
}

/** Drops any text index other than `keep` (MongoDB allows only one text index per collection). */
async function replaceTextIndex(c: Collection, keep: string): Promise<void> {
  let indexes: { name?: string; weights?: unknown }[];
  try {
    indexes = await c.listIndexes().toArray();
  } catch {
    return; // collection doesn't exist yet
  }
  for (const ix of indexes) if (ix.weights && ix.name && ix.name !== keep) await c.dropIndex(ix.name);
}

export async function getDb(): Promise<Db> {
  if (db) return db;
  connecting ??= (async () => {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI is not set in .env");
    await ensureSrvResolvable(uri);
    client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000, appName: "teki" });
    await client.connect();
    const d = client.db(process.env.MONGODB_DB || "teki");
    // Text indexes are one per collection: replace ones from earlier versions (scoped by userId) first.
    await replaceTextIndex(d.collection("sows"), "sows_org_text");
    await replaceTextIndex(d.collection("project_files"), "project_files_org_text");
    await Promise.all([
      d.collection<UserDoc>("users").createIndex({ email: 1 }, { unique: true }),
      d.collection<OrgMemberDoc>("org_members").createIndex({ userId: 1 }),
      d.collection<OrgMemberDoc>("org_members").createIndex({ orgId: 1 }),
      d.collection<OrgInviteDoc>("org_invites").createIndex({ tokenHash: 1 }, { unique: true }),
      d.collection<OrgInviteDoc>("org_invites").createIndex({ orgId: 1 }),
      d.collection<OrgInviteDoc>("org_invites").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      d.collection<InstallationDoc>("installations").createIndex({ orgId: 1 }),
      d.collection<InstallationDoc>("installations").createIndex({ sharedWith: 1 }),
      d.collection<ConversationDoc>("conversations").createIndex({ userId: 1, orgId: 1, updatedAt: -1 }),
      d.collection<SessionDoc>("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      d.collection<SessionDoc>("sessions").createIndex({ userId: 1 }),
      d.collection<ConversationDoc>("conversations").createIndex({ userId: 1, updatedAt: -1 }),
      d.collection<InstallationDoc>("installations").createIndex({ userId: 1 }),
      d.collection<SowDoc>("sows").createIndex({ orgId: 1, updatedAt: -1 }),
      d.collection<SowDoc>("sows").createIndex({ orgId: 1, title: "text", text: "text" }, { name: "sows_org_text", weights: { title: 5, text: 1 } }),
      d.collection<ProjectDoc>("projects").createIndex({ orgId: 1, updatedAt: -1 }),
      d.collection<ProjectFileDoc>("project_files").createIndex({ orgId: 1, projectId: 1, createdAt: -1 }),
      d.collection<ProjectFileDoc>("project_files").createIndex(
        { orgId: 1, title: "text", caption: "text", name: "text", text: "text" },
        { name: "project_files_org_text", weights: { title: 6, caption: 6, name: 3, text: 1 } },
      ),
      d.collection<ConversationDoc>("conversations").createIndex({ orgId: 1, projectId: 1 }),
      d.collection<EmbeddingDoc>("embeddings").createIndex({ orgId: 1 }),
      d.collection<EmbeddingDoc>("embeddings").createIndex({ source: 1, sourceId: 1 }),
      d.collection<IdentityDoc>("identities").createIndex({ userId: 1 }),
      d.collection<OAuthStateDoc>("oauth_states").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
    db = d;
    console.log(`[db] connected to MongoDB (${d.databaseName})`);
    return d;
  })().catch((err) => {
    connecting = null;
    throw err;
  });
  return connecting;
}

export const col = {
  users: async (): Promise<Collection<UserDoc>> => (await getDb()).collection<UserDoc>("users"),
  sessions: async (): Promise<Collection<SessionDoc>> => (await getDb()).collection<SessionDoc>("sessions"),
  settings: async (): Promise<Collection<SettingsDoc>> => (await getDb()).collection<SettingsDoc>("settings"),
  conversations: async (): Promise<Collection<ConversationDoc>> => (await getDb()).collection<ConversationDoc>("conversations"),
  installations: async (): Promise<Collection<InstallationDoc>> => (await getDb()).collection<InstallationDoc>("installations"),
  identities: async (): Promise<Collection<IdentityDoc>> => (await getDb()).collection<IdentityDoc>("identities"),
  sows: async (): Promise<Collection<SowDoc>> => (await getDb()).collection<SowDoc>("sows"),
  oauthStates: async (): Promise<Collection<OAuthStateDoc>> => (await getDb()).collection<OAuthStateDoc>("oauth_states"),
  orgs: async (): Promise<Collection<OrgDoc>> => (await getDb()).collection<OrgDoc>("orgs"),
  orgMembers: async (): Promise<Collection<OrgMemberDoc>> => (await getDb()).collection<OrgMemberDoc>("org_members"),
  orgInvites: async (): Promise<Collection<OrgInviteDoc>> => (await getDb()).collection<OrgInviteDoc>("org_invites"),
  projects: async (): Promise<Collection<ProjectDoc>> => (await getDb()).collection<ProjectDoc>("projects"),
  projectFiles: async (): Promise<Collection<ProjectFileDoc>> => (await getDb()).collection<ProjectFileDoc>("project_files"),
  embeddings: async (): Promise<Collection<EmbeddingDoc>> => (await getDb()).collection<EmbeddingDoc>("embeddings"),
};

let bucket: GridFSBucket | null = null;
/** File bytes for project materials and screenshots (keyed by the ProjectFileDoc _id). */
export async function projectFileBucket(): Promise<GridFSBucket> {
  bucket ??= new GridFSBucket(await getDb(), { bucketName: "project_files" });
  return bucket;
}
