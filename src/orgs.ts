/**
 * Organizations (team workspaces) with role-based access.
 *
 * An organization owns GitHub App installations, projects, SOWs and project files. Every member works in it with
 * one role:
 *   owner  - exactly one; everything below plus deleting the org, transferring ownership and managing admins
 *   admin  - invite/remove people (members & viewers), connect GitHub installations, delete projects, rename the org
 *   member - create and edit projects, SOWs, screenshots and documents
 *   viewer - read everything in the org and chat; can't change shared content
 * Chats are private to their author but belong to one org, whose repositories and projects they use.
 *
 * Requests pick the org with the `X-Teki-Org` header (falls back to the user's last/personal org). Membership is
 * checked on every request.
 */
import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { ObjectId } from "mongodb";
import { col, projectFileBucket, type OrgDoc, type OrgInviteDoc, type OrgMemberDoc, type OrgRole } from "./db.js";
import { HttpError } from "./github/app.js";
import { releaseOrgInstallations } from "./github/repoIndex.js";
import { memo } from "./requestCache.js";

export type { OrgRole } from "./db.js";

export interface OrgContext {
  id: string;
  name: string;
  role: OrgRole;
  personal: boolean;
  ownerId: string;
}

declare module "express-serve-static-core" {
  interface Request {
    org?: OrgContext;
  }
}

const RANK: Record<OrgRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };
export const ROLES: OrgRole[] = ["owner", "admin", "member", "viewer"];
export const atLeast = (role: OrgRole, min: OrgRole) => RANK[role] >= RANK[min];

const INVITE_DAYS = 14;
const MAX_MEMBERS = 500;
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const memberId = (orgId: string, userId: string) => `${orgId}:${userId}`;
const ID_RE = /^[a-zA-Z0-9-]{8,64}$/;

const ROLE_WORD: Record<OrgRole, string> = { owner: "the owner", admin: "an admin", member: "a member", viewer: "a viewer" };

/** Throws 403 unless the org role is at least `min`. */
export function assertRole(org: OrgContext, min: OrgRole, action: string): void {
  if (!atLeast(org.role, min)) {
    const who = min === "owner" ? "the owner" : min === "admin" ? "admins and the owner" : "members, admins and the owner";
    throw new HttpError(403, `You're ${ROLE_WORD[org.role]} of "${org.name}". Only ${who} can ${action}.`);
  }
}

// ---------- Orgs & membership ----------

export async function createOrg(ownerId: string, name: string, personal = false): Promise<OrgDoc> {
  const clean = name.trim().slice(0, 80);
  if (!clean) throw new HttpError(400, "Give the organization a name.");
  const now = new Date();
  const org: OrgDoc = { _id: crypto.randomUUID(), name: clean, ownerId, personal, createdAt: now, updatedAt: now };
  await (await col.orgs()).insertOne(org);
  await (await col.orgMembers()).insertOne({ _id: memberId(org._id, ownerId), orgId: org._id, userId: ownerId, role: "owner", addedBy: null, createdAt: now });
  return org;
}

/** The user's personal org (created if missing). */
export async function ensurePersonalOrg(user: { _id: string; name: string }): Promise<string> {
  const existing = await (await col.orgs()).findOne({ ownerId: user._id, personal: true }, { projection: { _id: 1 } });
  if (existing) return existing._id;
  return (await createOrg(user._id, `${user.name || "My"}'s workspace`, true))._id;
}

async function contextFor(orgId: string, userId: string): Promise<OrgContext | null> {
  if (!ID_RE.test(orgId)) return null;
  const [m, org] = await Promise.all([(await col.orgMembers()).findOne({ _id: memberId(orgId, userId) }), (await col.orgs()).findOne({ _id: orgId })]);
  if (!m || !org) return null;
  return { id: org._id, name: org.name, role: m.role, personal: org.personal, ownerId: org.ownerId };
}

/** The user's context in an org; 404 when they aren't a member (doesn't reveal whether the org exists). */
export async function requireMembership(orgId: string, userId: string, min: OrgRole = "viewer", action = "do this"): Promise<OrgContext> {
  const ctx = await contextFor(orgId, userId);
  if (!ctx) throw new HttpError(404, "Organization not found.");
  assertRole(ctx, min, action);
  return ctx;
}

export interface OrgSummary {
  id: string;
  name: string;
  role: OrgRole;
  personal: boolean;
  members: number;
}

export async function listOrgsForUser(userId: string): Promise<OrgSummary[]> {
  const mine = await (await col.orgMembers()).find({ userId }).toArray();
  const ids = mine.map((m) => m.orgId);
  const [orgs, counts] = await Promise.all([
    (await col.orgs()).find({ _id: { $in: ids } }).toArray(),
    (await col.orgMembers()).aggregate<{ _id: string; n: number }>([{ $match: { orgId: { $in: ids } } }, { $group: { _id: "$orgId", n: { $sum: 1 } } }]).toArray(),
  ]);
  return orgs
    .map((o) => ({
      id: o._id,
      name: o.name,
      role: mine.find((m) => m.orgId === o._id)!.role,
      personal: o.personal,
      members: counts.find((c) => c._id === o._id)?.n ?? 1,
    }))
    .sort((a, b) => Number(b.personal) - Number(a.personal) || a.name.localeCompare(b.name));
}

/** The org a request works in: the requested one if the user is a member, else their last-used or personal org. */
export async function resolveOrg(user: { id: string; name: string }, requested: string | undefined): Promise<OrgContext> {
  if (requested) {
    const ctx = await contextFor(requested, user.id);
    if (!ctx) throw new HttpError(403, "You're not a member of that organization (any more). Reload TEKI to switch.");
    return ctx;
  }
  const u = await (await col.users()).findOne({ _id: user.id }, { projection: { lastOrgId: 1 } });
  if (u?.lastOrgId) {
    const ctx = await contextFor(u.lastOrgId, user.id);
    if (ctx) return ctx;
  }
  const first = await (await col.orgMembers()).find({ userId: user.id }).sort({ createdAt: 1 }).limit(1).next();
  const orgId = first?.orgId ?? (await ensurePersonalOrg({ _id: user.id, name: user.name }));
  return (await contextFor(orgId, user.id))!;
}

/** Express middleware (after requireUser): attaches req.org. */
export async function loadOrg(req: Request, _res: Response, next: NextFunction) {
  try {
    // Invitation links work regardless of which organization the browser has selected.
    if (req.user && !req.path.startsWith("/invites/")) {
      const header = req.get("x-teki-org");
      const user = req.user;
      const requested = header ? header.trim() : undefined;
      req.org = await memo(`org:${user.id}:${requested ?? ""}`, () => resolveOrg(user, requested));
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function orgOf(req: Request): OrgContext {
  if (!req.org) throw new HttpError(400, "No organization selected.");
  return req.org;
}

/** Organization names by id (ids that no longer exist are left out). */
export async function orgNames(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const docs = await (await col.orgs()).find({ _id: { $in: [...new Set(ids)] } }, { projection: { name: 1 } }).toArray();
  return new Map(docs.map((d) => [d._id, d.name]));
}

export async function setLastOrg(userId: string, orgId: string): Promise<void> {
  await (await col.users()).updateOne({ _id: userId }, { $set: { lastOrgId: orgId } });
}

export async function renameOrg(org: OrgContext, name: string): Promise<void> {
  assertRole(org, "admin", "rename the organization");
  const clean = name.trim().slice(0, 80);
  if (!clean) throw new HttpError(400, "Give the organization a name.");
  await (await col.orgs()).updateOne({ _id: org.id }, { $set: { name: clean, updatedAt: new Date() } });
}

/** Deletes the org and everything it owns. GitHub installations become unclaimed (another org can connect them). */
export async function deleteOrg(org: OrgContext): Promise<void> {
  assertRole(org, "owner", "delete the organization");
  if (org.personal) throw new HttpError(400, "Your personal workspace can't be deleted.");
  const files = await (await col.projectFiles()).find({ orgId: org.id }, { projection: { _id: 1 } }).toArray();
  const bucket = await projectFileBucket();
  for (const f of files) await bucket.delete(f._id as unknown as ObjectId).catch(() => {});
  await Promise.all([
    (await col.projectFiles()).deleteMany({ orgId: org.id }),
    (await col.projects()).deleteMany({ orgId: org.id }),
    (await col.embeddings()).deleteMany({ orgId: org.id }),
    (await col.sows()).deleteMany({ orgId: org.id }),
    (await col.conversations()).deleteMany({ orgId: org.id }),
    releaseOrgInstallations(org.id),
    (await col.orgInvites()).deleteMany({ orgId: org.id }),
    (await col.orgMembers()).deleteMany({ orgId: org.id }),
    (await col.users()).updateMany({ lastOrgId: org.id }, { $unset: { lastOrgId: "" } }),
  ]);
  await (await col.orgs()).deleteOne({ _id: org.id });
}

// ---------- Members ----------

export interface MemberView {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: OrgRole;
  joinedAt: string;
}

export async function listMembers(orgId: string): Promise<MemberView[]> {
  const members = await (await col.orgMembers()).find({ orgId }).toArray();
  const users = await (await col.users()).find({ _id: { $in: members.map((m) => m.userId) } }, { projection: { name: 1, email: 1, avatarUrl: 1 } }).toArray();
  return members
    .map((m) => {
      const u = users.find((x) => x._id === m.userId);
      return { userId: m.userId, name: u?.name ?? "(deleted user)", email: u?.email ?? "", avatarUrl: u?.avatarUrl ?? null, role: m.role, joinedAt: m.createdAt.toISOString() };
    })
    .sort((a, b) => RANK[b.role] - RANK[a.role] || a.name.localeCompare(b.name));
}

async function memberOrThrow(orgId: string, userId: string): Promise<OrgMemberDoc> {
  const m = await (await col.orgMembers()).findOne({ _id: memberId(orgId, userId) });
  if (!m) throw new HttpError(404, "That person isn't a member of this organization.");
  return m;
}

/**
 * Change someone's role. Owners can make anyone (except themselves) an admin, member or viewer; admins can only
 * switch members and viewers between those two roles. Ownership moves with transferOwnership.
 */
export async function changeRole(org: OrgContext, actorId: string, targetId: string, role: unknown): Promise<void> {
  if (role !== "admin" && role !== "member" && role !== "viewer") {
    throw new HttpError(400, role === "owner" ? "Use “Transfer ownership” to make someone the owner." : "Role must be admin, member or viewer.");
  }
  assertRole(org, "admin", "change roles");
  if (targetId === actorId) throw new HttpError(400, "You can't change your own role.");
  const target = await memberOrThrow(org.id, targetId);
  if (target.role === "owner") throw new HttpError(403, "The owner's role can't be changed. The owner can transfer ownership instead.");
  if (org.role === "admin" && (target.role === "admin" || role === "admin")) throw new HttpError(403, "Only the owner can add or change admins.");
  await (await col.orgMembers()).updateOne({ _id: target._id }, { $set: { role } });
}

/** Remove a member (admins: members/viewers; owner: anyone else), or leave the org yourself. */
export async function removeMember(org: OrgContext, actorId: string, targetId: string): Promise<void> {
  const target = await memberOrThrow(org.id, targetId);
  if (targetId === actorId) {
    if (target.role === "owner") throw new HttpError(400, "The owner can't leave. Transfer ownership to someone else first, or delete the organization.");
  } else {
    assertRole(org, "admin", "remove people");
    if (target.role === "owner") throw new HttpError(403, "The owner can't be removed.");
    if (org.role === "admin" && target.role === "admin") throw new HttpError(403, "Only the owner can remove admins.");
  }
  await (await col.orgMembers()).deleteOne({ _id: target._id });
  await (await col.users()).updateOne({ _id: targetId, lastOrgId: org.id }, { $unset: { lastOrgId: "" } });
  await (await col.projects()).updateMany({ orgId: org.id, "access.userIds": targetId }, { $pull: { "access.userIds": targetId } });
}

export async function transferOwnership(org: OrgContext, actorId: string, targetId: string): Promise<void> {
  assertRole(org, "owner", "transfer ownership");
  if (org.personal) throw new HttpError(400, "A personal workspace can't be transferred. Create an organization for your team instead.");
  if (targetId === actorId) throw new HttpError(400, "You already own this organization.");
  const target = await memberOrThrow(org.id, targetId);
  const members = await col.orgMembers();
  await members.updateOne({ _id: target._id }, { $set: { role: "owner" } });
  await members.updateOne({ _id: memberId(org.id, actorId) }, { $set: { role: "admin" } });
  await (await col.orgs()).updateOne({ _id: org.id }, { $set: { ownerId: targetId, updatedAt: new Date() } });
}

// ---------- Invites ----------

export interface InviteView {
  id: string;
  email: string;
  role: Exclude<OrgRole, "owner">;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  emailStatus: "sending" | "sent" | "failed" | null;
  emailError: string | null;
}

const inviteView = (i: OrgInviteDoc, names: Map<string, string>): InviteView => ({
  id: i._id,
  email: i.email,
  role: i.role,
  invitedBy: names.get(i.invitedBy) ?? "",
  createdAt: i.createdAt.toISOString(),
  expiresAt: i.expiresAt.toISOString(),
  ...(i.emailStatus === "sending" && Date.now() - i.createdAt.getTime() > 120_000
    ? { emailStatus: "failed" as const, emailError: "The email wasn't confirmed as sent. Share the link instead, or resend." }
    : { emailStatus: i.emailStatus ?? null, emailError: i.emailError ?? null }),
});

export async function listInvites(org: OrgContext): Promise<InviteView[]> {
  assertRole(org, "admin", "see invitations");
  const invites = await (await col.orgInvites()).find({ orgId: org.id, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).toArray();
  const users = await (await col.users()).find({ _id: { $in: invites.map((i) => i.invitedBy) } }, { projection: { name: 1 } }).toArray();
  const names = new Map(users.map((u) => [u._id, u.name]));
  return invites.map((i) => inviteView(i, names));
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Creates an invitation and returns the secret token for the invite link (shown once / emailed). */
export async function createInvite(org: OrgContext, actorId: string, emailInput: unknown, roleInput: unknown, emailing = false): Promise<{ invite: InviteView; token: string; expiresAt: Date }> {
  assertRole(org, "admin", "invite people");
  const email = String(emailInput ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200) throw new HttpError(400, "Enter a valid email address.");
  const role = roleInput === "admin" || roleInput === "viewer" ? roleInput : "member";
  if (role === "admin" && org.role !== "owner") throw new HttpError(403, "Only the owner can invite admins.");

  const user = await (await col.users()).findOne({ email }, { projection: { _id: 1 } });
  if (user && (await (await col.orgMembers()).findOne({ _id: memberId(org.id, user._id) }))) {
    throw new HttpError(409, `${email} is already a member of "${org.name}".`);
  }
  if ((await (await col.orgMembers()).countDocuments({ orgId: org.id })) >= MAX_MEMBERS) throw new HttpError(400, `An organization can have at most ${MAX_MEMBERS} members.`);

  const invites = await col.orgInvites();
  await invites.deleteMany({ orgId: org.id, email }); // one live invite per email
  const token = crypto.randomBytes(24).toString("base64url");
  const now = new Date();
  const doc: OrgInviteDoc = {
    _id: crypto.randomUUID(),
    tokenHash: sha256(token),
    orgId: org.id,
    email,
    role,
    invitedBy: actorId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + INVITE_DAYS * 86400_000),
    ...(emailing ? { emailStatus: "sending" as const } : {}),
  };
  await invites.insertOne(doc);
  const actor = await (await col.users()).findOne({ _id: actorId }, { projection: { name: 1 } });
  return { invite: inviteView(doc, new Map([[actorId, actor?.name ?? ""]])), token, expiresAt: doc.expiresAt };
}

/** Records how the background invite email went. */
export async function setInviteEmailStatus(inviteId: string, status: "sent" | "failed", error?: string): Promise<void> {
  await (await col.orgInvites()).updateOne(
    { _id: inviteId },
    status === "sent" ? { $set: { emailStatus: status }, $unset: { emailError: "" } } : { $set: { emailStatus: status, emailError: (error ?? "").slice(0, 300) } },
  );
}

/** A pending invite's email and role (to send a fresh one). */
export async function getInvite(org: OrgContext, inviteId: string): Promise<{ email: string; role: OrgInviteDoc["role"] }> {
  assertRole(org, "admin", "resend invitations");
  const i = await (await col.orgInvites()).findOne({ _id: inviteId, orgId: org.id, expiresAt: { $gt: new Date() } });
  if (!i) throw new HttpError(404, "Invitation not found (it may have expired or been accepted).");
  return { email: i.email, role: i.role };
}

export async function revokeInvite(org: OrgContext, inviteId: string): Promise<void> {
  assertRole(org, "admin", "revoke invitations");
  await (await col.orgInvites()).deleteOne({ _id: inviteId, orgId: org.id });
}

async function inviteByToken(token: string): Promise<OrgInviteDoc> {
  const invite = typeof token === "string" && token.length >= 20 ? await (await col.orgInvites()).findOne({ tokenHash: sha256(token) }) : null;
  if (!invite || invite.expiresAt < new Date()) throw new HttpError(404, "This invitation link is invalid or has expired. Ask for a new one.");
  return invite;
}

export async function previewInvite(token: string, user: { email: string }) {
  const invite = await inviteByToken(token);
  const [org, inviter] = await Promise.all([
    (await col.orgs()).findOne({ _id: invite.orgId }),
    (await col.users()).findOne({ _id: invite.invitedBy }, { projection: { name: 1 } }),
  ]);
  if (!org) throw new HttpError(404, "This organization no longer exists.");
  return { orgName: org.name, role: invite.role, email: invite.email, invitedBy: inviter?.name ?? "", emailMatches: invite.email === user.email.toLowerCase() };
}

/** Joins the org. The signed-in account's email must match the invitation, so a forwarded link is useless. */
export async function acceptInvite(token: string, user: { id: string; email: string }): Promise<string> {
  const invite = await inviteByToken(token);
  if (invite.email !== user.email.toLowerCase()) {
    throw new HttpError(403, `This invitation is for ${invite.email}, but you're signed in as ${user.email}. Sign in with the invited email to accept.`);
  }
  const members = await col.orgMembers();
  try {
    await members.insertOne({ _id: memberId(invite.orgId, user.id), orgId: invite.orgId, userId: user.id, role: invite.role, addedBy: invite.invitedBy, createdAt: new Date() });
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err; // already a member: keep their current role
  }
  await (await col.orgInvites()).deleteOne({ _id: invite._id });
  await setLastOrg(user.id, invite.orgId);
  return invite.orgId;
}

// ---------- Migration from per-user data ----------

/**
 * Earlier versions scoped everything by userId. Give every user a personal org and move their installations,
 * projects, files, SOWs and chats into it. Idempotent: only touches documents without an orgId.
 */
export async function migrateToOrgs(): Promise<void> {
  const users = await (await col.users()).find({}, { projection: { _id: 1, name: 1 } }).toArray();
  let moved = 0;
  for (const u of users) {
    const orgId = await ensurePersonalOrg(u);
    const legacy = { userId: u._id, orgId: { $exists: false } } as Record<string, unknown>;
    const owned = { $set: { orgId, createdBy: u._id }, $unset: { userId: "" as const } };
    const results = await Promise.all([
      (await col.installations()).updateMany(legacy, { $set: { orgId, claimedBy: u._id }, $unset: { userId: "" } }),
      (await col.projects()).updateMany(legacy, owned),
      (await col.projectFiles()).updateMany(legacy, owned),
      (await col.sows()).updateMany(legacy, owned),
      (await col.conversations()).updateMany(legacy, { $set: { orgId } }), // chats keep their author
    ]);
    moved += results.reduce((n, r) => n + r.modifiedCount, 0);
  }
  if (moved) console.log(`[orgs] moved ${moved} document(s) into personal workspaces`);
}
