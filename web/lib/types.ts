// Mirrors the TEKI backend API (src/server.ts, src/store.ts, src/harness/*).

export interface User {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  hasPassword: boolean;
  avatarUrl: string | null;
}

export interface AuthProvider {
  id: string;
  label: string;
}

export interface Identity {
  provider: string;
  email: string | null;
  username: string | null;
  createdAt: string;
}

export interface Status {
  githubConfigured: boolean;
  appSlug: string | null;
  installUrl: string | null;
  /** Invitations are emailed (SMTP configured). */
  inviteEmails?: boolean;
  /** Meaning-based project search (embeddings configured). */
  semanticSearch?: boolean;
  /** The GitHub App comes from the host environment, so /setup can't replace it. */
  appFromEnv?: boolean;
}

export interface ProviderPreset {
  id: string;
  label: string;
  kind: "anthropic" | "openai-compatible";
  baseURL?: string;
  needsKey: boolean;
  defaultModel?: string;
  keyUrl?: string;
}

export interface ProvidersResponse {
  presets: ProviderPreset[];
  allowCustomEndpoints: boolean;
  serverKeys: string[];
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** Sent with each request; the key is used for that request only. */
export interface ProviderSettings {
  preset: string;
  apiKey?: string;
  model: string;
  baseURL?: string;
  effort?: Effort;
}

export interface Installation {
  id: number;
  account: string;
  accountType: string;
  repositorySelection: string;
}

export interface Repo {
  id: number;
  fullName: string;
  owner: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  language: string | null;
  installationId: number;
  account: string;
}

export interface RepoRef {
  fullName: string;
  ref?: string;
}

export type Usage = { input: number; output: number; cacheRead: number };

export type AgentEvent =
  | { type: "thinking"; delta: string }
  | { type: "text"; delta: string }
  /** Replace the streamed answer so far (drops a looping reply before a retry). */
  | { type: "text_reset"; answer: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string }
  | { type: "report"; report: SowReport }
  | { type: "notice"; message: string }
  | { type: "done"; stopReason: string | null; usage: Usage; provider: string; model: string }
  | { type: "error"; message: string };

export interface ToolTrace {
  id: string;
  name: string;
  input: unknown;
  ok?: boolean;
  summary?: string;
}

export type TraceItem = { kind: "thinking"; text: string } | { kind: "tool"; tool: ToolTrace };

export interface UserItem {
  role: "user";
  id: string;
  text: string;
  at: string;
}

export interface AssistantItem {
  role: "assistant";
  id: string;
  answer: string;
  trace: TraceItem[];
  notices: string[];
  error?: string;
  done?: { usage: Usage; provider: string; model: string };
  at: string;
  /** Client-only: still streaming. */
  pending?: boolean;
}

export type DisplayItem = UserItem | AssistantItem;

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  repos: RepoRef[];
  sow: SowRef | null;
  projectId: string | null;
  kind?: "help" | null;
  messages: number;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  repos: RepoRef[];
  display: DisplayItem[];
  sow: SowRef | null;
  report: SowReport | null;
  projectId: string | null;
  kind?: "help" | null;
}

// ---------- Scope of work ----------

/** coverage: check the SOW against the attached repos. reuse: find features that already exist in any repo. */
export type SowMode = "coverage" | "reuse";

export interface SowRef {
  id: string;
  title: string;
  mode: SowMode;
}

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

export interface Sow extends SowSummary {
  text: string;
}

export type RequirementStatus = "implemented" | "partial" | "missing" | "unclear";

export interface RequirementEvidence {
  repo: string;
  path: string;
  startLine?: number;
  endLine?: number;
  url?: string;
  note?: string;
}

export interface RequirementMatch {
  repo: string;
  similarity: number;
  summary: string;
  evidence: RequirementEvidence[];
}

export interface RequirementReport {
  id: string;
  title: string;
  description?: string;
  section?: string;
  status: RequirementStatus;
  confidence?: "high" | "medium" | "low";
  notes?: string;
  evidence: RequirementEvidence[];
  matches: RequirementMatch[];
  updatedAt: string;
}

export interface SowReport {
  sowId: string;
  sowTitle: string;
  mode: SowMode;
  repos: string[];
  summary: string;
  requirements: RequirementReport[];
  updatedAt: string;
}

// ---------- Projects ----------

export type ProjectLinkKind = "live" | "staging" | "demo" | "design" | "docs" | "other";

export interface ProjectLink {
  id: string;
  label: string;
  url: string;
  kind: ProjectLinkKind;
  note?: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  client: string;
  tags: string[];
  repos: RepoRef[];
  links: ProjectLink[];
  createdBy: string;
  /** Restricted: only the listed members, the creator, and admins/owner can see the project. */
  access: ProjectAccess;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectAccess {
  restricted: boolean;
  userIds: string[];
}

export interface ProjectMoveResult {
  project: Project;
  droppedRepos: string[];
  movedChats: number;
  detachedChats: number;
  orgId: string;
  orgName: string;
}

export interface ProjectSummary extends Project {
  counts: { screenshots: number; documents: number; sows: number; chats: number };
  cover: string | null;
}

export type ProjectFileKind = "screenshot" | "document";

export interface ProjectFile {
  id: string;
  projectId: string;
  kind: ProjectFileKind;
  name: string;
  title: string;
  caption: string;
  mimeType: string;
  size: number;
  chars: number;
  url: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectDetail extends Project {
  files: ProjectFile[];
  sows: SowSummary[];
}

export interface ProjectPatch {
  name?: string;
  description?: string;
  client?: string;
  tags?: string[];
  repos?: RepoRef[];
  links?: Omit<ProjectLink, "id">[] | ProjectLink[];
}

// ---------- Organizations ----------

export type OrgRole = "owner" | "admin" | "member" | "viewer";

export interface OrgSummary {
  id: string;
  name: string;
  role: OrgRole;
  personal: boolean;
  members: number;
}

export interface OrgContext {
  id: string;
  name: string;
  role: OrgRole;
  personal: boolean;
  ownerId: string;
}

export interface OrgMember {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: OrgRole;
  joinedAt: string;
}

export interface OrgInvite {
  id: string;
  email: string;
  role: Exclude<OrgRole, "owner">;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  /** Background email delivery; null when email isn't set up. */
  emailStatus: "sending" | "sent" | "failed" | null;
  emailError: string | null;
}

/** Setup status of a workspace (organization settings → Overview). */
export interface OrgOverview {
  id: string;
  name: string;
  role: OrgRole;
  personal: boolean;
  members: number;
  pendingInvites: number;
  githubAccounts: string[];
  repoCount: number;
  projectCount: number;
  restrictedProjects: number;
  sowCount: number;
  inviteEmails: boolean;
  githubConfigured: boolean;
}

export interface InviteResult {
  invite: OrgInvite;
  link: string;
  /** An email with the link is being sent in the background (follow it via OrgInvite.emailStatus). */
  emailing: boolean;
}

export interface InvitePreview {
  orgName: string;
  role: Exclude<OrgRole, "owner">;
  email: string;
  invitedBy: string;
  emailMatches: boolean;
}

/** An installation as the current organization sees it. */
export interface OrgInstallation extends Installation {
  /** This organization connected it (and can share, move or disconnect it). */
  owned: boolean;
  /** When shared from another organization: that organization's name. */
  ownerName: string | null;
  /** When owned: the organizations it's shared with. */
  sharedWith: { id: string; name: string }[];
}

export interface InstallationsResponse {
  mine: OrgInstallation[];
  unclaimed: Installation[];
  canManage: boolean;
  moveTargets: { id: string; name: string }[];
}
