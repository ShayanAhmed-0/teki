import type {
  AgentEvent,
  Conversation,
  ConversationSummary,
  ProviderSettings,
  ProvidersResponse,
  Repo,
  RepoRef,
  Status,
  User,
  AuthProvider,
  Identity,
  Sow,
  SowMode,
  SowSummary,
  Project,
  ProjectDetail,
  ProjectFile,
  ProjectFileKind,
  ProjectPatch,
  ProjectSummary,
  ProjectAccess,
  ProjectMoveResult,
  InviteResult,
  OrgOverview,
  InstallationsResponse,
  InvitePreview,
  OrgContext,
  OrgInvite,
  OrgMember,
  OrgRole,
  OrgSummary,
} from "./types";

/** Organization every request works in (sent as X-Teki-Org; the server checks membership). */
let orgHeader: string | null = null;
export function setOrgHeader(id: string | null): void {
  orgHeader = id;
}
const orgHeaders = (): Record<string, string> => (orgHeader ? { "X-Teki-Org": orgHeader } : {});

/** Error from the TEKI backend, with the HTTP status (0 = backend unreachable). */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function errorFrom(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!body && (res.status === 500 || res.status === 502 || res.status === 504)) {
    return new ApiError("Can't reach the TEKI backend. Is it running? (npm run dev)", 0);
  }
  return new ApiError(body?.error ?? `${res.status} ${res.statusText}`, res.status);
}

/** Session expired or signed out elsewhere: go to the login page and come back afterwards. */
function toLogin() {
  const here = window.location.pathname + window.location.search;
  // Full reload so in-memory chat state from the old session is dropped.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (!window.location.pathname.startsWith("/login")) window.location.assign(`/login?next=${encodeURIComponent(here)}`);
}

async function request<T>(path: string, init?: RequestInit & { noAuthRedirect?: boolean }): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...orgHeaders(), ...init?.headers },
  });
  if (res.status === 401 && !init?.noAuthRedirect) toLogin();
  if (!res.ok) throw await errorFrom(res);
  return (res.status === 204 ? null : await res.json()) as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const auth = {
  me: () => request<User>("/api/auth/me", { noAuthRedirect: true }),
  login: (email: string, password: string) =>
    request<User>("/api/auth/login", { ...json("POST", { email, password }), noAuthRedirect: true }),
  signup: (name: string, email: string, password: string) =>
    request<User>("/api/auth/signup", { ...json("POST", { name, email, password }), noAuthRedirect: true }),
  logout: () => request<null>("/api/auth/logout", { method: "POST", noAuthRedirect: true }),
  providers: () => request<AuthProvider[]>("/api/auth/providers", { noAuthRedirect: true }),
  identities: () => request<Identity[]>("/api/auth/identities"),
  unlink: (provider: string) => request<null>(`/api/auth/identities/${provider}`, { method: "DELETE" }),
};

export const api = {
  status: () => request<Status>("/api/status"),
  providers: () => request<ProvidersResponse>("/api/providers"),
  models: (provider: ProviderSettings) => request<string[]>("/api/models", json("POST", { provider })),
  getSettings: () => request<Record<string, unknown>>("/api/settings"),
  putSettings: (s: Record<string, unknown>) => request<Record<string, unknown>>("/api/settings", json("PUT", s)),
  installations: () => request<InstallationsResponse>("/api/installations"),
  claimInstallation: (id: number) => request<{ result: string }>(`/api/installations/${id}/claim`, { method: "POST" }),
  disconnectInstallation: (id: number) => request<null>(`/api/installations/${id}`, { method: "DELETE" }),
  moveInstallation: (id: number, orgId: string) => request<{ ok: true }>(`/api/installations/${id}/move`, json("POST", { orgId })),
  shareInstallation: (id: number, orgId: string) => request<{ ok: true }>(`/api/installations/${id}/share`, json("POST", { orgId })),
  unshareInstallation: (id: number, orgId: string) =>
    request<null>(`/api/installations/${id}/share/${encodeURIComponent(orgId)}`, { method: "DELETE" }),

  orgs: () => request<{ orgs: OrgSummary[]; current: OrgContext }>("/api/orgs"),
  createOrg: (name: string) => request<OrgSummary>("/api/orgs", json("POST", { name })),
  switchOrg: (id: string) => request<OrgContext>(`/api/orgs/${id}/switch`, { method: "POST" }),
  renameOrg: (id: string, name: string) => request<OrgContext>(`/api/orgs/${id}`, json("PATCH", { name })),
  deleteOrg: (id: string) => request<null>(`/api/orgs/${id}`, { method: "DELETE" }),
  orgOverview: (id: string) => request<OrgOverview>(`/api/orgs/${id}/overview`),
  members: (id: string) => request<{ members: OrgMember[]; invites: OrgInvite[] }>(`/api/orgs/${id}/members`),
  setMemberRole: (id: string, userId: string, role: OrgRole) => request<{ members: OrgMember[] }>(`/api/orgs/${id}/members/${userId}`, json("PATCH", { role })),
  removeMember: (id: string, userId: string) => request<null>(`/api/orgs/${id}/members/${userId}`, { method: "DELETE" }),
  transferOwnership: (id: string, userId: string) => request<{ members: OrgMember[] }>(`/api/orgs/${id}/transfer`, json("POST", { userId })),
  invite: (id: string, email: string, role: OrgRole) => request<InviteResult>(`/api/orgs/${id}/invites`, json("POST", { email, role })),
  resendInvite: (id: string, inviteId: string) => request<InviteResult>(`/api/orgs/${id}/invites/${inviteId}/resend`, { method: "POST" }),
  revokeInvite: (id: string, inviteId: string) => request<null>(`/api/orgs/${id}/invites/${inviteId}`, { method: "DELETE" }),
  previewInvite: (token: string) => request<InvitePreview>(`/api/invites/${encodeURIComponent(token)}`),
  acceptInvite: (token: string) => request<OrgContext>(`/api/invites/${encodeURIComponent(token)}/accept`, { method: "POST" }),
  repos: (refresh = false) => request<Repo[]>(`/api/repos${refresh ? "?refresh=1" : ""}`),
  branches: (fullName: string) => {
    const [owner, repo] = fullName.split("/");
    return request<string[]>(`/api/repos/${encodeURIComponent(owner!)}/${encodeURIComponent(repo!)}/branches`);
  },
  conversations: () => request<ConversationSummary[]>("/api/conversations"),
  conversation: (id: string) => request<Conversation>(`/api/conversations/${id}`),
  createConversation: (repos: RepoRef[], sow?: { id: string; mode: SowMode } | null, projectId?: string | null, kind?: "help") =>
    request<Conversation>("/api/conversations", json("POST", kind === "help" ? { kind } : { repos, sow: sow ?? null, projectId: projectId ?? null })),
  updateConversation: (
    id: string,
    patch: { title?: string; repos?: RepoRef[]; sow?: { id: string; mode: SowMode } | null; clearReport?: boolean; projectId?: string | null },
  ) =>
    request<Conversation>(`/api/conversations/${id}`, json("PATCH", patch)),
  deleteConversation: (id: string) => request<null>(`/api/conversations/${id}`, { method: "DELETE" }),

  sows: () => request<SowSummary[]>("/api/sows"),
  sow: (id: string) => request<Sow>(`/api/sows/${id}`),
  createSowFromText: (text: string, title?: string, projectId?: string) => request<SowSummary>("/api/sows", json("POST", { text, title, projectId })),
  uploadSow: (file: File, title?: string, projectId?: string) =>
    request<SowSummary>(`/api/sows/upload?${new URLSearchParams({ name: file.name, ...(title ? { title } : {}), ...(projectId ? { projectId } : {}) })}`, {
      method: "POST",
      body: file,
      headers: { "Content-Type": "application/octet-stream", "X-File-Type": file.type || "application/octet-stream" },
    }),
  updateSow: (id: string, patch: { title?: string; text?: string; projectId?: string | null }) => request<SowSummary>(`/api/sows/${id}`, json("PATCH", patch)),
  deleteSow: (id: string) => request<null>(`/api/sows/${id}`, { method: "DELETE" }),
  moveSow: (id: string, orgId: string) => request<{ ok: true; orgId: string; orgName: string }>(`/api/sows/${id}/move`, json("POST", { orgId })),

  projects: () => request<ProjectSummary[]>("/api/projects"),
  project: (id: string) => request<ProjectDetail>(`/api/projects/${id}`),
  createProject: (p: ProjectPatch & { name: string }) => request<Project>("/api/projects", json("POST", p)),
  updateProject: (id: string, patch: ProjectPatch) => request<Project>(`/api/projects/${id}`, json("PATCH", patch)),
  deleteProject: (id: string) => request<null>(`/api/projects/${id}`, { method: "DELETE" }),
  setProjectAccess: (id: string, access: Partial<ProjectAccess>) => request<Project>(`/api/projects/${id}/access`, json("PUT", access)),
  moveProject: (id: string, orgId: string) => request<ProjectMoveResult>(`/api/projects/${id}/move`, json("POST", { orgId })),
  uploadProjectFile: (projectId: string, file: File, opts: { kind?: ProjectFileKind; title?: string; caption?: string } = {}) =>
    request<ProjectFile>(
      `/api/projects/${projectId}/files?${new URLSearchParams({
        name: file.name,
        ...(opts.kind ? { kind: opts.kind } : {}),
        ...(opts.title ? { title: opts.title } : {}),
        ...(opts.caption ? { caption: opts.caption } : {}),
      })}`,
      { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream" } },
    ),
  updateProjectFile: (projectId: string, fileId: string, patch: { title?: string; caption?: string; kind?: ProjectFileKind }) =>
    request<ProjectFile>(`/api/projects/${projectId}/files/${fileId}`, json("PATCH", patch)),
  deleteProjectFile: (projectId: string, fileId: string) => request<null>(`/api/projects/${projectId}/files/${fileId}`, { method: "DELETE" }),
};

/** Sends a question and yields the backend's Server-Sent Events as they arrive. */
export async function* askStream(
  conversationId: string,
  text: string,
  provider: ProviderSettings,
  signal?: AbortSignal,
  /** Replaces the chat's last question/answer pair if that answer failed, instead of repeating the question. */
  retry = false,
): AsyncGenerator<AgentEvent> {
  const res = await fetch(`/api/conversations/${conversationId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...orgHeaders() },
    body: JSON.stringify({ text, provider, ...(retry ? { retry: true } : {}) }),
    signal,
  });
  if (res.status === 401) toLogin();
  if (!res.ok || !res.body) throw await errorFrom(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      const data = chunk
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6))
        .join("\n");
      if (data) yield JSON.parse(data) as AgentEvent;
    }
  }
}
