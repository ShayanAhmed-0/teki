import crypto from "node:crypto";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { RequestError } from "octokit";
import { authRouter, loadUser, requireAdmin, requireUser, userOf } from "./auth.js";
import { clearMemo } from "./requestCache.js";
import { config, getGitHubAppConfig, migrateLegacyPrivateKey, ROOT_DIR } from "./config.js";
import { col, getDb } from "./db.js";
import { backfillEmbeddings, embeddingsEnabled } from "./embeddings.js";
import { attachment, DOC_FORMATS, ExportError, renderDocument, renderReport, type DocFormat, type RenderedFile } from "./exports/index.js";
import { deleteGeneratedFiles, downloadUrl, openGeneratedFile, saveGeneratedFile } from "./generatedFiles.js";
import { inviteEmail, mailEnabled, sendMail, verifyMail } from "./mailer.js";
import { oauthRouter } from "./oauth.js";
import { publicHelpRouter } from "./publicHelp.js";
import { HttpError, installUrl, listBranches } from "./github/app.js";
import {
  claimInstallation,
  listInstallationsForOrg,
  listReposForOrg,
  listUnclaimedInstallations,
  moveInstallation,
  releaseInstallation,
  resolveRepo,
  shareInstallation,
  unshareInstallation,
} from "./github/repoIndex.js";
import { appSetByHostEnv, githubRouter, registerWebhookHandlers } from "./github/routes.js";
import { listModels, runTurn, type AgentEvent } from "./harness/agent.js";
import { applyEvent, type AssistantItem } from "./harness/display.js";
import { PROVIDER_PRESETS, ProviderConfigError } from "./harness/providers/presets.js";
import type { ProjectAccess, ProjectContext } from "./harness/projects.js";
import { emptyReport, type SowContext, type SowMode } from "./harness/sow.js";
import type { RepoAccess } from "./harness/tools.js";
import * as orgs from "./orgs.js";
import { loadOrg, orgOf } from "./orgs.js";
import * as projects from "./projects.js";
import * as store from "./store.js";
import { extractSowText, MAX_SOW_UPLOAD_BYTES, normalize, titleFromFileName } from "./sowText.js";
import { openRepoWorkspace } from "./workspace/manager.js";
import type { Workspace } from "./workspace/workspace.js";

migrateLegacyPrivateKey();

export const app = express();
// Locally the Next.js proxy runs on this machine. Hosted (e.g. Vercel -> Render), set TRUST_PROXY (e.g. "true" or a hop
// count) so req.ip is the visitor, not the proxy; the public "Ask TEKI" rate limits are per visitor.
const trustProxy = process.env.TRUST_PROXY?.trim();
app.set("trust proxy", !trustProxy ? "loopback" : trustProxy === "true" ? true : /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
/** Conversations with a turn in progress (one at a time per conversation). */
const busy = new Set<string>();

app.use(express.static(path.join(ROOT_DIR, "public"))); // style.css for the /setup page
// Identity lookups are memoized briefly (requestCache.ts); anything that may change data clears the memo,
// before and after it runs. Sign-in, OAuth and GitHub App callbacks count too, even as GETs.
app.use((req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) || /^\/(auth|github|setup)(\/|$)/.test(req.path)) {
    clearMemo();
    res.on("finish", clearMemo);
  }
  next();
});
app.use(loadUser);
app.use(githubRouter());
app.use(express.json({ limit: "2mb" }));
app.use(authRouter());
app.use(oauthRouter());
app.use(publicHelpRouter()); // public: landing-page "Ask about TEKI" (rate-limited, no user data)

/** What the signed-in user can see in the current organization (restricted projects are hidden). */
const scopeOf = (req: Request) => projects.scopeFor(orgOf(req), userOf(req).id);

const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

// The UI is the Next.js app; send stray visits to the API port there.
app.get("/", (_req, res) => {
  if (!config.publicUrl.endsWith(`:${config.port}`)) res.redirect(config.publicUrl);
  else res.type("text").send("TEKI API is running. Start the web app with `npm run dev:web`.");
});

// ---------- Public ----------

app.get("/api/status", (req, res) => {
  registerWebhookHandlers();
  const gh = getGitHubAppConfig();
  res.json({
    githubConfigured: Boolean(gh),
    appSlug: gh?.slug ?? null,
    installUrl: req.user ? installUrl() : null,
    inviteEmails: mailEnabled(),
    semanticSearch: embeddingsEnabled(),
    appFromEnv: appSetByHostEnv(),
  });
});

app.get("/api/providers", (_req, res) => {
  res.json({
    presets: PROVIDER_PRESETS,
    allowCustomEndpoints: process.env.TEKI_ALLOW_CUSTOM_ENDPOINTS !== "false",
    // Which presets have a server-side default key, so the UI can mark the key field optional.
    serverKeys: PROVIDER_PRESETS.filter((p) =>
      p.kind === "anthropic" ? process.env.ANTHROPIC_API_KEY : process.env[`${p.id.toUpperCase()}_API_KEY`],
    ).map((p) => p.id),
  });
});

// Everything below needs a signed-in user, working in one organization (X-Teki-Org header, see orgs.ts).
app.use("/api", requireUser, loadOrg);

// ---------- Models & settings ----------

/** Lists models available to the user's key. POST so the key never appears in a URL or access log. */
app.post("/api/models", asyncRoute(async (req, res) => {
  res.json(await listModels(req.body?.provider ?? {}));
}));

app.get("/api/settings", asyncRoute(async (req, res) => {
  res.json(await store.loadSettings(userOf(req).id));
}));

app.put("/api/settings", asyncRoute(async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "settings must be an object");
  res.json(await store.saveSettings(userOf(req).id, body as store.UserSettings));
}));

// ---------- Organizations, members & invitations ----------

app.get("/api/orgs", asyncRoute(async (req, res) => {
  res.json({ orgs: await orgs.listOrgsForUser(userOf(req).id), current: orgOf(req) });
}));

app.post("/api/orgs", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = await orgs.createOrg(user.id, String(req.body?.name ?? ""));
  await orgs.setLastOrg(user.id, org._id);
  res.status(201).json({ id: org._id, name: org.name, role: "owner", personal: false, members: 1 });
}));

/** Remember the org as the user's default (the client also sends it on every request). */
app.post("/api/orgs/:id/switch", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = await orgs.requireMembership(String(req.params.id), user.id);
  await orgs.setLastOrg(user.id, org.id);
  res.json(org);
}));

app.patch("/api/orgs/:id", asyncRoute(async (req, res) => {
  const user = userOf(req);
  await orgs.renameOrg(await orgs.requireMembership(String(req.params.id), user.id), String(req.body?.name ?? ""));
  res.json(await orgs.requireMembership(String(req.params.id), user.id));
}));

app.delete("/api/orgs/:id", asyncRoute(async (req, res) => {
  const org = await orgs.requireMembership(String(req.params.id), userOf(req).id);
  const chats = await (await col.conversations()).find({ orgId: org.id }, { projection: { _id: 1 } }).toArray();
  if (chats.some((c) => busy.has(c._id))) throw new HttpError(409, "TEKI is still answering in a chat of this organization.");
  await orgs.deleteOrg(org);
  res.status(204).end();
}));

/** Setup status of an organization: what's connected and shared (for the setup checklist and the help chat). */
async function orgOverview(org: orgs.OrgContext, sc: projects.Scope) {
  const [members, installs, repos, projectList, sowCount, invites] = await Promise.all([
    orgs.listMembers(org.id),
    listInstallationsForOrg(org.id).catch(() => []),
    listReposForOrg(org.id).catch(() => []),
    projects.listProjects(sc),
    (await col.sows()).countDocuments(sc.hidden.length ? { orgId: org.id, projectId: { $nin: sc.hidden } } : { orgId: org.id }),
    orgs.atLeast(org.role, "admin") ? orgs.listInvites(org) : Promise.resolve([]),
  ]);
  return {
    id: org.id,
    name: org.name,
    role: org.role,
    personal: org.personal,
    members: members.length,
    pendingInvites: invites.length,
    githubAccounts: installs.map((i) => i.account),
    repoCount: repos.length,
    projectCount: projectList.length,
    restrictedProjects: projectList.filter((p) => p.access.restricted).length,
    sowCount,
    inviteEmails: mailEnabled(),
    githubConfigured: Boolean(getGitHubAppConfig()),
  };
}

app.get("/api/orgs/:id/overview", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = await orgs.requireMembership(String(req.params.id), user.id);
  res.json(await orgOverview(org, await projects.scopeFor(org, user.id)));
}));

/** Plain-text snapshot of the user's setup for the "Ask about TEKI" chat. */
async function helpContext(user: { id: string; name: string; email: string; role: string }, org: orgs.OrgContext, sc: projects.Scope): Promise<string> {
  const [o, all] = await Promise.all([orgOverview(org, sc), orgs.listOrgsForUser(user.id)]);
  const lines = [
    `- Signed in as ${user.name || "(no name)"} <${user.email}>${/@users\.noreply\.github\.com$/i.test(user.email) ? " (a GitHub noreply placeholder: invitations to their real address won't match this account)" : ""}${user.role === "admin" ? "; they are the TEKI server admin" : ""}.`,
    `- Current workspace: "${o.name}" (${o.personal ? "their personal workspace" : "a team organization"}); their role here: ${o.role}.`,
    `- Members here: ${o.members}${o.pendingInvites ? `; pending invitations: ${o.pendingInvites}` : ""}.`,
    `- GitHub: ${!o.githubConfigured ? "the TEKI GitHub App isn't set up on this server yet (the server admin must run /setup)" : o.githubAccounts.length ? `connected accounts: ${o.githubAccounts.join(", ")} (${o.repoCount} repositories)` : "no GitHub account is connected to this workspace yet, so it has no repositories"}.`,
    `- Projects they can see here: ${o.projectCount}${o.restrictedProjects ? ` (${o.restrictedProjects} restricted)` : ""}; SOWs: ${o.sowCount}.`,
    `- Invitation emails: ${o.inviteEmails ? "sent automatically" : "not configured (admins copy the invite link)"}.`,
    `- All their workspaces: ${all.map((w) => `"${w.name}" (${w.personal ? "personal" : "team"}, ${w.role}, ${w.members} member${w.members === 1 ? "" : "s"})`).join("; ")}.`,
  ];
  return lines.join("\n");
}

app.get("/api/orgs/:id/members", asyncRoute(async (req, res) => {
  const org = await orgs.requireMembership(String(req.params.id), userOf(req).id);
  res.json({
    members: await orgs.listMembers(org.id),
    invites: orgs.atLeast(org.role, "admin") ? await orgs.listInvites(org) : [],
  });
}));

app.patch("/api/orgs/:id/members/:userId", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = await orgs.requireMembership(String(req.params.id), user.id);
  await orgs.changeRole(org, user.id, String(req.params.userId), req.body?.role);
  res.json({ members: await orgs.listMembers(org.id) });
}));

/** Remove a member, or leave (userId = yourself). */
app.delete("/api/orgs/:id/members/:userId", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = await orgs.requireMembership(String(req.params.id), user.id);
  await orgs.removeMember(org, user.id, String(req.params.userId));
  res.status(204).end();
}));

app.post("/api/orgs/:id/transfer", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = await orgs.requireMembership(String(req.params.id), user.id);
  await orgs.transferOwnership(org, user.id, String(req.body?.userId ?? ""));
  res.json({ members: await orgs.listMembers(org.id) });
}));

/**
 * Creates an invitation and returns its link right away (shown once), so the admin can share it immediately. When
 * SMTP is configured the email goes out in the background; its outcome is recorded on the invite (emailStatus),
 * which the pending-invitations list shows. Only the invited email can accept it.
 */
async function inviteAndEmail(org: orgs.OrgContext, user: { id: string; name: string }, email: unknown, role: unknown) {
  const emailing = mailEnabled();
  const { invite, token, expiresAt } = await orgs.createInvite(org, user.id, email, role, emailing);
  const link = `${config.publicUrl}/app?invite=${token}`;
  if (emailing) {
    const msg = inviteEmail({ orgName: org.name, inviterName: user.name, role: invite.role, link, expiresAt });
    void sendMail({ to: invite.email, ...msg }).then(
      () => orgs.setInviteEmailStatus(invite.id, "sent"),
      (err: Error) => {
        console.warn(`[mail] invite to ${invite.email} failed: ${err.message}`);
        return orgs.setInviteEmailStatus(invite.id, "failed", err.message);
      },
    ).catch((err: Error) => console.warn(`[mail] couldn't record invite email status: ${err.message}`));
  }
  return { invite, link, emailing };
}

app.post("/api/orgs/:id/invites", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = await orgs.requireMembership(String(req.params.id), user.id);
  res.status(201).json(await inviteAndEmail(org, user, req.body?.email, req.body?.role));
}));

/** Sends a fresh invitation (new link; the old one stops working). */
app.post("/api/orgs/:id/invites/:inviteId/resend", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = await orgs.requireMembership(String(req.params.id), user.id);
  const { email, role } = await orgs.getInvite(org, String(req.params.inviteId));
  res.status(201).json(await inviteAndEmail(org, user, email, role));
}));

app.delete("/api/orgs/:id/invites/:inviteId", asyncRoute(async (req, res) => {
  const org = await orgs.requireMembership(String(req.params.id), userOf(req).id);
  await orgs.revokeInvite(org, String(req.params.inviteId));
  res.status(204).end();
}));

app.get("/api/invites/:token", asyncRoute(async (req, res) => {
  res.json(await orgs.previewInvite(String(req.params.token), userOf(req)));
}));

app.post("/api/invites/:token/accept", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const orgId = await orgs.acceptInvite(String(req.params.token), user);
  res.json(await orgs.requireMembership(orgId, user.id));
}));

// ---------- GitHub (installations belong to the current organization) ----------

app.get("/api/installations", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = orgOf(req);
  const canManage = orgs.atLeast(org.role, "admin");
  // Orgs this user could move an installation to.
  const targets = canManage ? (await orgs.listOrgsForUser(user.id)).filter((o) => o.id !== org.id && orgs.atLeast(o.role, "admin")).map((o) => ({ id: o.id, name: o.name })) : [];
  const installs = await listInstallationsForOrg(org.id);
  const names = await orgs.orgNames(installs.flatMap((i) => [i.ownerOrgId, ...i.sharedWith]));
  res.json({
    mine: installs.map(({ ownerOrgId, sharedWith, ...i }) => ({
      ...i,
      // Shared from another organization: who owns it. Owned: which organizations it's shared with.
      ownerName: i.owned ? null : (names.get(ownerOrgId) ?? "another organization"),
      sharedWith: i.owned ? sharedWith.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id)! })) : [],
    })),
    // The server admin can adopt installations that were made while nobody was signed in.
    unclaimed: user.role === "admin" && canManage ? await listUnclaimedInstallations() : [],
    canManage,
    moveTargets: targets,
  });
}));

app.post("/api/installations/:id/claim", requireAdmin, asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "admin", "connect GitHub installations");
  const result = await claimInstallation(Number(req.params.id), org.id, userOf(req).id);
  if (result === "owned-by-other") throw new HttpError(409, "Another TEKI organization already has this installation.");
  if (result === "not-found") throw new HttpError(404, "Installation not found.");
  res.json({ result });
}));

/** Disconnect an installation from the current organization (it stays installed on GitHub). */
app.delete("/api/installations/:id", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "admin", "disconnect GitHub installations");
  if (!(await releaseInstallation(Number(req.params.id), org.id))) throw new HttpError(404, "Installation not found in this organization.");
  res.status(204).end();
}));

/** Move an installation to another organization; the user must be an admin (or owner) of both. */
app.post("/api/installations/:id/move", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const from = orgOf(req);
  orgs.assertRole(from, "admin", "move GitHub installations");
  const to = await orgs.requireMembership(String(req.body?.orgId ?? ""), user.id, "admin", "receive GitHub installations");
  if (!(await moveInstallation(Number(req.params.id), from.id, to.id, user.id))) throw new HttpError(404, "Installation not found in this organization.");
  res.json({ ok: true });
}));

/**
 * Share an installation the current organization owns with another organization (admin of both). The other
 * organization can then use its repositories; chats, projects and members stay separate.
 */
app.post("/api/installations/:id/share", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const from = orgOf(req);
  orgs.assertRole(from, "admin", "share GitHub installations");
  const to = await orgs.requireMembership(String(req.body?.orgId ?? ""), user.id, "admin", "receive GitHub installations");
  if (to.id === from.id) throw new HttpError(400, "Pick another organization.");
  if (!(await shareInstallation(Number(req.params.id), from.id, to.id))) {
    throw new HttpError(404, "Only the organization that connected this GitHub account can share it.");
  }
  res.json({ ok: true });
}));

/** Stop sharing an installation with one organization (admin of the owning organization). */
app.delete("/api/installations/:id/share/:orgId", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "admin", "stop sharing GitHub installations");
  if (!(await unshareInstallation(Number(req.params.id), org.id, String(req.params.orgId)))) {
    throw new HttpError(404, "This GitHub account isn't shared with that organization.");
  }
  res.status(204).end();
}));

/** Every repository connected to the current organization. */
app.get("/api/repos", asyncRoute(async (req, res) => {
  res.json(await listReposForOrg(orgOf(req).id, req.query.refresh === "1"));
}));

app.get("/api/repos/:owner/:repo/branches", asyncRoute(async (req, res) => {
  const repo = await resolveRepo(`${req.params.owner}/${req.params.repo}`, orgOf(req).id);
  res.json(await listBranches(repo.installationId, repo.owner, repo.name));
}));

// ---------- Scope-of-work documents (shared within the organization) ----------

async function requireSow(sc: projects.Scope, id: string): Promise<store.StoredSow> {
  const s = await store.getSow(sc.orgId, id, sc.hidden);
  if (!s) throw new HttpError(404, "Scope-of-work document not found.");
  return s;
}

const sowTitle = (input: unknown, fallback: string) => (typeof input === "string" && input.trim() ? input.trim().slice(0, 120) : fallback);

app.get("/api/sows", asyncRoute(async (req, res) => {
  const projectId = typeof req.query.projectId === "string" && req.query.projectId ? req.query.projectId : undefined;
  const sc = await scopeOf(req);
  res.json(await store.listSows(sc.orgId, projectId, sc.hidden));
}));

/** projectId from a request (body or query): null when absent, otherwise checked to be one of the org's projects. */
async function parseProjectId(sc: projects.Scope, input: unknown): Promise<string | null> {
  if (input == null || input === "") return null;
  return (await projects.requireProject(sc, String(input))).id;
}

/** Create from pasted text: {title?, text, projectId?}. */
app.post("/api/sows", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "member", "add scope-of-work documents");
  const text = normalize(String(req.body?.text ?? ""));
  const firstLine = text.split("\n").find((l) => l.trim())!.replace(/^#+\s*/, "").slice(0, 120);
  const projectId = await parseProjectId(await scopeOf(req), req.body?.projectId);
  const sow = await store.createSow(org.id, userOf(req).id, { id: crypto.randomUUID(), title: sowTitle(req.body?.title, firstLine), fileName: null, mimeType: null, text, projectId });
  if (projectId) await projects.touchProject(org.id, projectId);
  res.status(201).json(sow);
}));

/** Upload a file as the raw request body (application/octet-stream); ?name=<file name>&title=<optional>&projectId=<optional>. */
app.post(
  "/api/sows/upload",
  express.raw({ type: "application/octet-stream", limit: MAX_SOW_UPLOAD_BYTES }),
  asyncRoute(async (req, res) => {
    const org = orgOf(req);
    orgs.assertRole(org, "member", "add scope-of-work documents");
    const fileName = String(req.query.name ?? "").trim().slice(0, 200);
    if (!fileName) throw new HttpError(400, "name is required");
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, "The file is empty.");
    const projectId = await parseProjectId(await scopeOf(req), req.query.projectId);
    const text = await extractSowText(fileName, req.body);
    const sow = await store.createSow(org.id, userOf(req).id, {
      id: crypto.randomUUID(),
      title: sowTitle(req.query.title, titleFromFileName(fileName)),
      fileName,
      mimeType: req.get("x-file-type") ?? null,
      text,
      projectId,
    });
    if (projectId) await projects.touchProject(org.id, projectId);
    res.status(201).json(sow);
  }),
);

app.get("/api/sows/:id", asyncRoute(async (req, res) => {
  res.json(await requireSow(await scopeOf(req), String(req.params.id)));
}));

app.patch("/api/sows/:id", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "member", "edit scope-of-work documents");
  const patch: { title?: string; text?: string; projectId?: string | null } = {};
  if (typeof req.body?.title === "string" && req.body.title.trim()) patch.title = req.body.title.trim().slice(0, 120);
  if (typeof req.body?.text === "string") patch.text = normalize(req.body.text);
  const sc = await scopeOf(req);
  if (req.body?.projectId !== undefined) patch.projectId = await parseProjectId(sc, req.body.projectId);
  const s = await store.updateSow(org.id, String(req.params.id), patch, sc.hidden);
  if (!s) throw new HttpError(404, "Scope-of-work document not found.");
  res.json(s);
}));

app.delete("/api/sows/:id", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "member", "delete scope-of-work documents");
  await store.deleteSow(org.id, String(req.params.id), (await scopeOf(req)).hidden);
  res.status(204).end();
}));

/** Move a SOW to another organization's library: {orgId}. Member (or higher) in both organizations. */
app.post("/api/sows/:id/move", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const from = orgOf(req);
  orgs.assertRole(from, "member", "move scope-of-work documents");
  const to = await orgs.requireMembership(String(req.body?.orgId ?? ""), user.id, "member", "add scope-of-work documents there");
  await projects.moveSow(await scopeOf(req), String(req.params.id), to.id);
  res.json({ ok: true, orgId: to.id, orgName: to.name });
}));

/** {id, mode} -> SowRef (checks the SOW belongs to the org); null/undefined detaches. */
async function parseSowRef(sc: projects.Scope, input: unknown): Promise<store.SowRef | null> {
  if (input == null) return null;
  const { id, mode } = input as { id?: unknown; mode?: unknown };
  if (mode !== "coverage" && mode !== "reuse") throw new HttpError(400, 'sow.mode must be "coverage" or "reuse"');
  const sow = await requireSow(sc, String(id ?? ""));
  return { id: sow.id, title: sow.title, mode: mode as SowMode };
}

// ---------- Projects (shared within the organization) ----------

/** Validates a project's repositories against the organization's repositories (canonical "owner/name" casing). */
async function parseProjectRepos(orgId: string, input: unknown): Promise<store.RepoRef[] | undefined> {
  if (input === undefined) return undefined;
  const repos = parseRepos(input, MAX_REPOS);
  const resolved = await Promise.all(repos.map((r) => resolveRepo(r.fullName, orgId)));
  return repos.map((r, i) => ({ ...r, fullName: resolved[i]!.fullName }));
}

const projectInput = async (orgId: string, body: Record<string, unknown> | undefined): Promise<projects.ProjectInput> => ({
  name: body?.name,
  description: body?.description,
  client: body?.client,
  tags: body?.tags,
  links: body?.links,
  repos: await parseProjectRepos(orgId, body?.repos),
});

app.get("/api/projects", asyncRoute(async (req, res) => {
  res.json(await projects.listProjects(await scopeOf(req)));
}));

app.post("/api/projects", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "member", "create projects");
  res.status(201).json(await projects.createProject(org.id, userOf(req).id, await projectInput(org.id, req.body)));
}));

/** The project with its files and SOWs. */
app.get("/api/projects/:id", asyncRoute(async (req, res) => {
  const sc = await scopeOf(req);
  const project = await projects.requireProject(sc, String(req.params.id));
  const [files, sows] = await Promise.all([projects.listProjectFiles(sc, project.id), store.listSows(sc.orgId, project.id, sc.hidden)]);
  res.json({ ...project, files, sows });
}));

app.patch("/api/projects/:id", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "member", "edit projects");
  res.json(await projects.updateProject(await scopeOf(req), String(req.params.id), await projectInput(org.id, req.body)));
}));

/** Admins, or the project's creator (member or higher), manage who can see a project and move it. */
async function requireProjectManager(req: Request, id: string, action: string): Promise<{ sc: projects.Scope; project: projects.ProjectView }> {
  const org = orgOf(req);
  const sc = await scopeOf(req);
  const project = await projects.requireProject(sc, id);
  const isCreator = project.createdBy === sc.userId && orgs.atLeast(org.role, "member");
  if (!isCreator) orgs.assertRole(org, "admin", action);
  return { sc, project };
}

/** {restricted, userIds}: who (besides admins and the creator) can see the project. */
app.put("/api/projects/:id/access", asyncRoute(async (req, res) => {
  const { sc, project } = await requireProjectManager(req, String(req.params.id), "change who can see this project");
  const members = new Set((await orgs.listMembers(sc.orgId)).map((m) => m.userId));
  res.json(await projects.setProjectAccess(sc, project.id, req.body ?? {}, members));
}));

/** Move to another organization: {orgId}. Needs member (or higher) in the target organization. */
app.post("/api/projects/:id/move", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const { sc, project } = await requireProjectManager(req, String(req.params.id), "move projects to another organization");
  const to = await orgs.requireMembership(String(req.body?.orgId ?? ""), user.id, "member", "add projects there");
  const chats = await (await col.conversations()).find({ orgId: sc.orgId, projectId: project.id }, { projection: { _id: 1 } }).toArray();
  if (chats.some((c) => busy.has(c._id))) throw new HttpError(409, "TEKI is still answering in one of this project's chats.");
  const targetRepos = new Set((await listReposForOrg(to.id).catch(() => [])).map((r) => r.fullName.toLowerCase()));
  const result = await projects.moveProject(sc, project.id, to.id, targetRepos);
  res.json({ ...result, orgId: to.id, orgName: to.name });
}));

app.delete("/api/projects/:id", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "admin", "delete projects");
  const id = String(req.params.id);
  const chats = await (await col.conversations()).find({ orgId: org.id, projectId: id }, { projection: { _id: 1 } }).toArray();
  if (chats.some((c) => busy.has(c._id))) throw new HttpError(409, "TEKI is still answering in one of this project's chats.");
  await projects.deleteProject(await scopeOf(req), id);
  res.status(204).end();
}));

/** Upload a screenshot or document as the raw body; ?name=<file>&kind=screenshot|document&title=&caption= */
app.post(
  "/api/projects/:id/files",
  express.raw({ type: "application/octet-stream", limit: projects.MAX_PROJECT_FILE_BYTES }),
  asyncRoute(async (req, res) => {
    const org = orgOf(req);
    orgs.assertRole(org, "member", "add files to projects");
    const fileName = String(req.query.name ?? "").trim();
    if (!fileName) throw new HttpError(400, "name is required");
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new HttpError(400, "The file is empty.");
    res.status(201).json(
      await projects.addProjectFile(await scopeOf(req), String(req.params.id), {
        fileName,
        data: req.body,
        createdBy: userOf(req).id,
        kind: req.query.kind,
        title: req.query.title,
        caption: req.query.caption,
      }),
    );
  }),
);

app.patch("/api/projects/:id/files/:fileId", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "member", "edit project files");
  res.json(await projects.updateProjectFile(await scopeOf(req), String(req.params.id), String(req.params.fileId), req.body ?? {}));
}));

app.delete("/api/projects/:id/files/:fileId", asyncRoute(async (req, res) => {
  const org = orgOf(req);
  orgs.assertRole(org, "member", "delete project files");
  await projects.deleteProjectFile(await scopeOf(req), String(req.params.id), String(req.params.fileId));
  res.status(204).end();
}));

/**
 * File bytes. Images and PDFs render inline; anything else downloads. Sandboxed so a file can never run script on
 * this origin. <img src> can't send the org header, so access is checked against the file's own organization.
 */
app.get("/api/projects/:id/files/:fileId/raw", asyncRoute(async (req, res) => {
  const projectId = String(req.params.id);
  const fileId = String(req.params.fileId);
  const orgId = await projects.fileOrg(projectId, fileId);
  if (!orgId) throw new HttpError(404, "File not found.");
  const member = await orgs.requireMembership(orgId, userOf(req).id).catch(() => {
    throw new HttpError(404, "File not found.");
  });
  const opened = await projects.openProjectFile(await projects.scopeFor(member, userOf(req).id), projectId, fileId);
  if (!opened) throw new HttpError(404, "File not found.");
  const { file, stream } = opened;
  const inline = projects.INLINE_TYPES.has(file.mimeType) && req.query.download !== "1";
  res.setHeader("Content-Type", inline ? file.mimeType : "application/octet-stream");
  res.setHeader("Content-Length", String(file.size));
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'");
  res.setHeader("Cache-Control", "private, max-age=3600");
  stream.on("error", (err) => {
    console.error("[projects] file stream failed:", err.message);
    if (!res.headersSent) res.status(500).end();
    else res.destroy();
  });
  stream.pipe(res);
}));

/** ProjectAccess for the agent tools, bound to what one user can see in one organization. */
function projectAccessFor(sc: projects.Scope): ProjectAccess {
  return {
    search: (query, limit) => projects.searchProjects(sc, query, limit),
    async get(idOrName) {
      const project = await projects.findProject(sc, idOrName);
      if (!project) return null;
      const [files, sows] = await Promise.all([projects.listProjectFiles(sc, project.id), store.listSows(sc.orgId, project.id, sc.hidden)]);
      return { project, files, sows: sows.map((s) => ({ id: s.id, title: s.title })) };
    },
    readDocument: (id) => projects.getDocumentText(sc, id),
  };
}

// ---------- Conversations (private to their author, inside one organization) ----------

/** Most repositories a project or chat can have attached. */
const MAX_REPOS = 25;

function parseRepos(input: unknown, max = MAX_REPOS): store.RepoRef[] {
  if (input == null) return [];
  if (!Array.isArray(input)) throw new HttpError(400, "repos must be an array");
  const seen = new Set<string>();
  const out: store.RepoRef[] = [];
  for (const r of input) {
    const fullName = String((r as store.RepoRef)?.fullName ?? "").trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) throw new HttpError(400, `Invalid repository "${fullName}"`);
    const ref = (r as store.RepoRef).ref ? String((r as store.RepoRef).ref).trim() : undefined;
    const key = `${fullName.toLowerCase()}@${ref ?? ""}`;
    if (!seen.has(key)) out.push({ fullName, ...(ref ? { ref } : {}) });
    seen.add(key);
  }
  if (out.length > max) throw new HttpError(400, `Attach at most ${max} repositories.`);
  return out;
}

/** Download/refresh snapshots up front so errors surface at attach time and the first question is fast. */
async function warmRepos(orgId: string, repos: store.RepoRef[]): Promise<store.RepoRef[]> {
  const opened = await Promise.all(repos.map((r) => openRepoWorkspace(orgId, r.fullName, r.ref)));
  return repos.map((r, i) => ({ ...r, fullName: opened[i]!.info.name })); // canonical casing
}

/** The user's chat plus their membership in its organization (a chat is unreachable after leaving the org). */
async function requireConversation(userId: string, id: string): Promise<{ c: store.StoredConversation; org: orgs.OrgContext }> {
  const c = await store.getConversation(userId, id);
  if (!c) throw new HttpError(404, "Chat not found.");
  const org = await orgs.requireMembership(c.orgId, userId).catch(() => {
    throw new HttpError(404, "Chat not found (you're no longer a member of its organization).");
  });
  return { c, org };
}

const publicView = ({ native: _n, transcript: _t, ...c }: store.StoredConversation) => c;

app.get("/api/conversations", asyncRoute(async (req, res) => {
  res.json(await store.listConversations(userOf(req).id, orgOf(req).id));
}));

app.post("/api/conversations", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const org = orgOf(req);
  const sc = await scopeOf(req);
  const help = req.body?.kind === "help";
  const sow = help ? null : await parseSowRef(sc, req.body?.sow);
  const projectId = help ? null : await parseProjectId(sc, req.body?.projectId);
  // A project chat starts with the project's repositories unless the client chose others.
  const wanted = help ? [] : req.body?.repos === undefined && projectId ? (await projects.requireProject(sc, projectId)).repos : parseRepos(req.body?.repos);
  const repos = await warmRepos(org.id, wanted);
  const now = new Date().toISOString();
  const c: store.StoredConversation = {
    id: crypto.randomUUID(),
    orgId: org.id,
    title: help ? "Ask about TEKI" : "New chat",
    createdAt: now,
    updatedAt: now,
    repos,
    display: [],
    transcript: [],
    native: null,
    sow,
    report: null,
    projectId,
    kind: help ? "help" : null,
  };
  await store.saveConversation(user.id, c);
  res.status(201).json(publicView(c));
}));

app.get("/api/conversations/:id", asyncRoute(async (req, res) => {
  res.json(publicView((await requireConversation(userOf(req).id, String(req.params.id))).c));
}));

app.patch("/api/conversations/:id", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const { c, org } = await requireConversation(user.id, String(req.params.id));
  if (typeof req.body?.title === "string" && req.body.title.trim()) c.title = req.body.title.trim().slice(0, 120);
  if (req.body?.sow !== undefined || req.body?.clearReport) {
    if (busy.has(c.id)) throw new HttpError(409, "TEKI is still answering in this chat.");
  }
  const sc = await projects.scopeFor(org, user.id);
  if (req.body?.sow !== undefined) {
    const sow = await parseSowRef(sc, req.body.sow);
    // A different document or mode starts a fresh report.
    if (sow?.id !== c.sow?.id || sow?.mode !== c.sow?.mode) c.report = null;
    c.sow = sow;
  }
  if (req.body?.clearReport) c.report = null;
  if (req.body?.projectId !== undefined) c.projectId = await parseProjectId(sc, req.body.projectId);
  if (req.body?.repos !== undefined) c.repos = await warmRepos(org.id, parseRepos(req.body.repos));
  c.updatedAt = new Date().toISOString();
  await store.saveConversation(user.id, c);
  res.json(publicView(c));
}));

app.delete("/api/conversations/:id", asyncRoute(async (req, res) => {
  const id = String(req.params.id);
  if (busy.has(id)) throw new HttpError(409, "TEKI is still answering in this chat.");
  await store.deleteConversation(userOf(req).id, id);
  await deleteGeneratedFiles(userOf(req).id, id).catch((err) => console.error("[files] cleanup failed:", err.message));
  res.status(204).end();
}));

/** RepoAccess limited to the organization's repositories; caches opened workspaces for the duration of one turn. */
function repoAccessFor(orgId: string, repos: store.RepoRef[]): RepoAccess {
  const opened = new Map<string, Promise<Workspace>>();
  const attached = repos.map((r) => r.fullName);
  return {
    attached: () => attached,
    open(repo) {
      let name = repo?.trim();
      if (!name) {
        if (repos.length === 1) name = repos[0]!.fullName;
        else if (repos.length === 0) throw new Error('No repository is attached to this chat. Pass repo="owner/name" (see list_repositories).');
        else throw new Error(`Several repositories are attached (${attached.join(", ")}). Pass repo="owner/name".`);
      }
      const ref = repos.find((r) => r.fullName.toLowerCase() === name!.toLowerCase())?.ref;
      const key = `${name.toLowerCase()}@${ref ?? ""}`;
      if (!opened.has(key)) opened.set(key, openRepoWorkspace(orgId, name, ref));
      return opened.get(key)!;
    },
    async listAllNames(query) {
      const terms = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      return (await listReposForOrg(orgId))
        .filter((r) => terms.every((t) => `${r.fullName} ${r.language ?? ""} ${r.description ?? ""}`.toLowerCase().includes(t)))
        .map((r) => r.fullName);
    },
    async listAvailable(query) {
      const all = await listReposForOrg(orgId);
      const terms = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
      const matches = all.filter((r) => {
        const hay = `${r.fullName} ${r.language ?? ""} ${r.description ?? ""}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
      if (all.length === 0) return "No repositories are connected to this organization yet. An admin needs to install the TEKI GitHub App (Settings → GitHub).";
      if (matches.length === 0) return `No accessible repositories match "${query}". ${all.length} repositories are accessible in total.`;
      const lines = matches.slice(0, 200).map((r) => {
        const flags = [r.private ? "private" : "public", r.language, `default branch ${r.defaultBranch}`].filter(Boolean).join(", ");
        const mark = attached.some((a) => a.toLowerCase() === r.fullName.toLowerCase()) ? " [attached]" : "";
        return `- ${r.fullName}${mark} (${flags})${r.description ? ` - ${r.description}` : ""}`;
      });
      return `${matches.length} accessible repositor${matches.length === 1 ? "y" : "ies"}${matches.length > 200 ? " (showing 200)" : ""}:\n${lines.join("\n")}`;
    },
  };
}

/** Ask a question; responds with a Server-Sent Events stream of AgentEvents. */
app.post("/api/conversations/:id/messages", asyncRoute(async (req, res) => {
  const user = userOf(req);
  const id = String(req.params.id);
  const { c: convo, org } = await requireConversation(user.id, id);
  const text = String(req.body?.text ?? "").trim();
  if (!text) throw new HttpError(400, "text is required");
  if (text.length > 50_000) throw new HttpError(400, "That message is too long.");
  if (busy.has(id)) throw new HttpError(409, "TEKI is still answering the previous question.");

  const sc = await projects.scopeFor(org, user.id);
  // Load the attached scope-of-work document (if any); its report is updated in place by the SOW tools.
  let sow: SowContext | null = null;
  if (convo.sow) {
    const doc = await store.getSow(org.id, convo.sow.id, sc.hidden);
    if (!doc) throw new HttpError(410, `The scope-of-work document "${convo.sow.title}" was deleted. Attach another one or remove it from this chat.`);
    const attachedNames = convo.repos.map((r) => r.fullName);
    const fresh = !convo.report || convo.report.sowId !== doc.id || convo.report.mode !== convo.sow.mode;
    convo.report = fresh ? emptyReport(doc, convo.sow.mode, attachedNames) : { ...convo.report!, sowTitle: doc.title, repos: attachedNames };
    sow = { id: doc.id, title: doc.title, text: doc.text, mode: convo.sow.mode, report: convo.report };
  }

  // The chat's project (if any), summarised into the system prompt.
  let project: ProjectContext | null = null;
  if (convo.projectId) {
    const p = await projects.getProject(sc, convo.projectId);
    if (p) {
      const [files, sows] = await Promise.all([projects.listProjectFiles(sc, p.id), store.listSows(org.id, p.id, sc.hidden)]);
      project = { project: p, files, sows: sows.map((s) => ({ id: s.id, title: s.title })) };
    }
  }

  busy.add(id);
  const now = () => new Date().toISOString();
  // Retry: replace the failed question/answer pair instead of repeating it. The model never saw the failed turn
  // (history is only updated on success), so only the visible transcript needs cleaning up.
  if (req.body?.retry === true) {
    const [q, a] = convo.display.slice(-2);
    if (q?.role === "user" && q.text === text && a?.role === "assistant" && a.error) convo.display.splice(-2, 2);
  }
  convo.display.push({ role: "user", id: crypto.randomUUID(), text, at: now() });
  let turn: AssistantItem = { role: "assistant", id: crypto.randomUUID(), answer: "", trace: [], notices: [], at: now() };
  if (convo.title === "New chat" || (convo.kind === "help" && convo.title === "Ask about TEKI")) {
    convo.title = (convo.kind === "help" ? "TEKI help: " : "") + text.replace(/\s+/g, " ").slice(0, 80);
  }
  const help = convo.kind === "help" ? await helpContext(user, org, sc) : null;
  let saving: Promise<void> = Promise.resolve();
  const persist = () => {
    convo.updatedAt = now();
    const snapshot = { ...convo, display: [...convo.display, turn] };
    // Serialize writes so an older autosave can never land after a newer one.
    saving = saving.then(() => store.saveConversation(user.id, snapshot)).catch((err) => console.error("[chat] save failed:", err.message));
    return saving;
  };

  try {
    await persist();
  } catch {
    // reported by persist
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    // no-transform stops proxies/compression middleware (incl. the Next.js proxy) from buffering the stream.
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    Connection: "keep-alive",
  });
  res.flushHeaders();
  const abort = new AbortController();
  const isOpen = () => !res.writableEnded && !res.destroyed;
  res.on("error", () => abort.abort()); // client went away mid-write; never crash the process
  res.on("close", () => abort.abort());
  const send = (e: AgentEvent) => {
    turn = applyEvent(turn, e);
    if (isOpen()) res.write(`data: ${JSON.stringify(e)}\n\n`);
  };
  // Comment lines keep idle connections alive through proxies while the model thinks or tools run.
  const heartbeat = setInterval(() => isOpen() && res.write(": ping\n\n"), 10_000);
  // Save progress periodically so a crash or reload doesn't lose a long answer.
  const autosave = setInterval(() => void persist(), 5_000);

  try {
    await runTurn(convo, req.body?.provider, text, repoAccessFor(org.id, convo.repos), send, abort.signal, {
      sow,
      projects: projectAccessFor(sc),
      project,
      help,
      files: help
        ? undefined
        : {
            async save(name, mimeType, data) {
              const doc = await saveGeneratedFile({ userId: user.id, orgId: org.id, conversationId: id, name, mimeType, data });
              return { url: downloadUrl(id, doc._id, doc.name) };
            },
          },
    });
  } catch (err) {
    if (abort.signal.aborted) {
      turn = applyEvent(turn, { type: "notice", message: "Stopped." });
      console.log(`[chat] ${id.slice(0, 8)} cancelled by client`);
    } else {
      const status = (err as { status?: number }).status;
      const msg = status === 401 || status === 403 ? "provider rejected credentials" : (err as Error)?.message;
      console.error(`[chat] ${id.slice(0, 8)} failed:`, msg);
      send({ type: "error", message: describeError(err) });
    }
  } finally {
    clearInterval(heartbeat);
    clearInterval(autosave);
    convo.display.push(turn);
    convo.updatedAt = now();
    saving = saving.then(() => store.saveConversation(user.id, convo)).catch((err) => console.error("[chat] save failed:", err.message));
    await saving;
    busy.delete(id);
    if (isOpen()) res.end();
  }
}));

// ---------- Exports & downloads (PDF, Word, Excel, CSV) ----------

function parseFormat(input: unknown, allowed: readonly DocFormat[] = DOC_FORMATS): DocFormat {
  const f = String(input ?? "").toLowerCase() as DocFormat;
  if (!allowed.includes(f)) throw new HttpError(400, `format must be one of: ${allowed.join(", ")}`);
  return f;
}

async function rendered(fn: () => Promise<RenderedFile>): Promise<RenderedFile> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ExportError) throw new HttpError(400, err.message);
    throw err;
  }
}

function sendFile(res: Response, file: RenderedFile, stem: string) {
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Content-Length", String(file.buffer.length));
  res.setHeader("Content-Disposition", attachment(stem, file.ext));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.end(file.buffer);
}

/** Turn Markdown and/or tables (an answer, a table from an answer) into a file. */
app.post("/api/export", asyncRoute(async (req, res) => {
  const format = parseFormat(req.body?.format);
  const title = String(req.body?.title ?? "TEKI export").slice(0, 160);
  const file = await rendered(() => renderDocument(format, { title, markdown: req.body?.markdown, tables: req.body?.tables }));
  sendFile(res, file, req.body?.fileName ? String(req.body.fileName) : title);
}));

/** A chat's scope-of-work report. */
app.get("/api/conversations/:id/report/export", asyncRoute(async (req, res) => {
  const { c } = await requireConversation(userOf(req).id, String(req.params.id));
  if (!c.report) throw new HttpError(404, "This chat has no scope-of-work report yet.");
  const report = c.report;
  const file = await rendered(() => renderReport(parseFormat(req.query.format, ["pdf", "docx", "xlsx", "csv"]), report));
  sendFile(res, file, `${report.mode === "reuse" ? "Reuse search" : "Project status"} - ${report.sowTitle}`);
}));

/** A whole chat (questions and answers) as a document. */
app.get("/api/conversations/:id/export", asyncRoute(async (req, res) => {
  const { c } = await requireConversation(userOf(req).id, String(req.params.id));
  const format = parseFormat(req.query.format, ["pdf", "docx", "md"]);
  const parts: string[] = [];
  for (const item of c.display) {
    if (item.role === "user") parts.push(`## You\n\n${item.text.split("\n").map((l) => `> ${l}`).join("\n")}`);
    else if (item.answer?.trim()) parts.push(`## TEKI\n\n${item.answer.trim()}`);
  }
  if (!parts.length) throw new HttpError(400, "This chat has no messages yet.");
  const when = new Date(c.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const repos = c.repos.map((r) => r.fullName).join(", ");
  const file = await rendered(() => renderDocument(format, { title: c.title, subtitle: [repos && `Repositories: ${repos}`, `Chat from ${when}`].filter(Boolean).join("\n"), markdown: parts.join("\n\n---\n\n") }));
  sendFile(res, file, c.title);
}));

/** Files TEKI created in a chat (create_file). Only the chat's author can download them. */
app.get(["/api/conversations/:id/files/:fileId", "/api/conversations/:id/files/:fileId/:name"], asyncRoute(async (req, res) => {
  const user = userOf(req);
  const id = String(req.params.id);
  await requireConversation(user.id, id);
  const opened = await openGeneratedFile(user.id, id, String(req.params.fileId));
  if (!opened) throw new HttpError(404, "File not found. It may have been removed with an older version of this chat.");
  const { doc, stream } = opened;
  const dot = doc.name.lastIndexOf(".");
  res.setHeader("Content-Type", doc.mimeType);
  res.setHeader("Content-Length", String(doc.size));
  res.setHeader("Content-Disposition", attachment(dot > 0 ? doc.name.slice(0, dot) : doc.name, dot > 0 ? doc.name.slice(dot + 1) : "bin"));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  res.setHeader("Cache-Control", "private, max-age=3600");
  stream.on("error", (err) => {
    console.error("[files] stream failed:", err.message);
    if (!res.headersSent) res.status(500).end();
    else res.destroy();
  });
  stream.pipe(res);
}));

// ---------- Errors ----------

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const isConnErr = err instanceof Anthropic.APIConnectionError || err instanceof OpenAI.APIConnectionError;
  const status = err instanceof HttpError || err instanceof ProviderConfigError || err instanceof projects.ProjectError ? err.status
    : isConnErr ? 502
    : (err as { status?: number }).status ?? 500;
  // Provider auth errors can echo (part of) the user's key - never log their raw message.
  const logMsg = status === 401 || status === 403 ? "unauthorized" : (err as Error).message;
  if (status >= 500 || !(err instanceof HttpError || err instanceof projects.ProjectError)) console.error(`[error] ${status}:`, logMsg);
  if (res.headersSent) return void res.end();
  res.status(typeof status === "number" && status >= 400 && status < 600 ? status : 500).json({ error: describeError(err) });
});

function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError || err instanceof OpenAI.AuthenticationError) return "The API key was rejected by the provider. Check it in Settings.";
  if (err instanceof Anthropic.RateLimitError || err instanceof OpenAI.RateLimitError) return "The provider rate-limited this request - try again shortly.";
  if (err instanceof Anthropic.NotFoundError || err instanceof OpenAI.NotFoundError) return `Model or endpoint not found: ${(err as Error).message}`;
  if (err instanceof Anthropic.APIConnectionError || err instanceof OpenAI.APIConnectionError) return "Could not reach the provider endpoint. Check the base URL / that the local server is running.";
  if (err instanceof Anthropic.APIError || err instanceof OpenAI.APIError) return `Provider error ${err.status ?? ""}: ${err.message}`;
  if (err instanceof RequestError) {
    if (err.status === 404) return "GitHub: repository, branch or installation not found (is the app still installed on it?).";
    if (err.status === 401) return "GitHub App credentials were rejected. Re-run /setup or check GITHUB_APP_ID and the private key.";
    if (err.status === 403) return `GitHub denied access: ${err.message}`;
    return `GitHub error ${err.status}: ${err.message}`;
  }
  const name = (err as Error)?.name ?? "";
  if (/^Mongo/.test(name)) return "Database error - check the MongoDB connection (MONGODB_URI).";
  return (err as Error)?.message ?? String(err);
}

// TEKI_NO_LISTEN=1 lets tests import the app and listen themselves.
if (process.env.TEKI_NO_LISTEN !== "1") {
  getDb()
    .then(() => orgs.migrateToOrgs())
    .then(() => {
      app.listen(config.port, config.host, () => {
        registerWebhookHandlers();
        console.log(`TEKI API listening on http://${config.host}:${config.port} (public URL: ${config.publicUrl})`);
        if (!getGitHubAppConfig()) console.log(`  GitHub App not configured yet -> sign in as admin and open ${config.publicUrl}/setup`);
        if (!mailEnabled()) console.log("  Invite emails are off (set SMTP_HOST etc. in .env); invite links are shown to copy instead.");
        void verifyMail();
        backfillEmbeddings().catch((err) => console.warn("[embeddings] backfill failed:", (err as Error).message));
      });
    })
    .catch((err) => {
      console.error("[db] could not connect to MongoDB:", (err as Error).message.replace(/\/\/[^@]+@/, "//***@"));
      process.exit(1);
    });
}
