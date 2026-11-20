/**
 * Repositories the GitHub App can see, and which TEKI organization each installation belongs to.
 * Members only ever see repositories from installations connected to their organization.
 */
import { col } from "../db.js";
import { HttpError, listInstallationRepos, listInstallations, type InstallationSummary, type RepoSummary } from "./app.js";

export interface IndexedRepo extends RepoSummary {
  installationId: number;
  account: string;
}

const TTL_MS = 60_000;
let cache: { at: number; repos: IndexedRepo[] } | null = null;
let inFlight: Promise<IndexedRepo[]> | null = null;

/** Every repository across all installations of the app (server-internal; never returned unfiltered). */
async function listAllRepos(force = false): Promise<IndexedRepo[]> {
  if (!force && cache && Date.now() - cache.at < TTL_MS) return cache.repos;
  inFlight ??= (async () => {
    try {
      const installs = await listInstallations();
      const lists = await Promise.all(
        installs.map(async (inst) =>
          (await listInstallationRepos(inst.id)).map((r) => ({ ...r, installationId: inst.id, account: inst.account })),
        ),
      );
      const repos = lists.flat().sort((a, b) => a.fullName.localeCompare(b.fullName));
      cache = { at: Date.now(), repos };
      return repos;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function invalidateRepoIndex(): void {
  cache = null;
}

// ---------- Installation ownership ----------

/** Installations an organization can use: the ones it owns plus the ones shared with it. */
export async function orgInstallationIds(orgId: string): Promise<Set<number>> {
  const docs = await (await col.installations()).find({ $or: [{ orgId }, { sharedWith: orgId }] }, { projection: { _id: 1 } }).toArray();
  return new Set(docs.map((d) => d._id));
}

export interface OrgInstallation extends InstallationSummary {
  /** True when this organization owns the connection; false when another organization shared it. */
  owned: boolean;
  /** Owner: the organizations it's shared with. Shared: the owning organization. (ids; names are added by the caller) */
  ownerOrgId: string;
  sharedWith: string[];
}

export async function listInstallationsForOrg(orgId: string): Promise<OrgInstallation[]> {
  const docs = await (await col.installations()).find({ $or: [{ orgId }, { sharedWith: orgId }] }).toArray();
  const byId = new Map(docs.map((d) => [d._id, d]));
  return (await listInstallations())
    .filter((i) => byId.has(i.id))
    .map((i) => {
      const d = byId.get(i.id)!;
      return { ...i, owned: d.orgId === orgId, ownerOrgId: d.orgId, sharedWith: d.sharedWith ?? [] };
    });
}

/** The organization that owns an installation, or null if no organization has it. */
export async function installationOwner(installationId: number): Promise<string | null> {
  return (await (await col.installations()).findOne({ _id: installationId }, { projection: { orgId: 1 } }))?.orgId ?? null;
}

/** Installations nobody has claimed yet (e.g. installed before anyone signed in). Admin-only view. */
export async function listUnclaimedInstallations(): Promise<InstallationSummary[]> {
  const claimed = new Set((await (await col.installations()).find({}, { projection: { _id: 1 } }).toArray()).map((d) => d._id));
  return (await listInstallations()).filter((i) => !claimed.has(i.id));
}

/**
 * Connect an installation to an organization, if no organization has it yet.
 * First claim wins, so one organization can't take over another's installation (it can be moved by someone who is
 * an admin of both, see moveInstallation).
 */
export async function claimInstallation(
  installationId: number,
  orgId: string,
  userId: string,
): Promise<"claimed" | "already-yours" | "owned-by-other" | "not-found"> {
  const inst = (await listInstallations()).find((i) => i.id === installationId);
  if (!inst) return "not-found";
  const installations = await col.installations();
  const existing = await installations.findOne({ _id: installationId });
  if (existing) return existing.orgId === orgId || existing.sharedWith?.includes(orgId) ? "already-yours" : "owned-by-other";
  try {
    await installations.insertOne({ _id: installationId, orgId, account: inst.account, claimedBy: userId, claimedAt: new Date() });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return "owned-by-other"; // lost a race
    throw err;
  }
  invalidateRepoIndex();
  return "claimed";
}

export async function claimUnclaimedInstallations(orgId: string, userId: string): Promise<void> {
  try {
    for (const inst of await listUnclaimedInstallations()) await claimInstallation(inst.id, orgId, userId);
  } catch (err) {
    // GitHub App may not be configured yet; installations get claimed when installed later.
    console.warn("[github] could not claim installations:", (err as Error).message);
  }
}

/**
 * Disconnect an installation. Without orgId (GitHub uninstalled it): gone for everyone. From an organization it's
 * shared with: only that organization loses it. From the owner: only the owner loses it; the first organization it
 * was shared with becomes the owner, so the others keep their repositories.
 */
export async function releaseInstallation(installationId: number, orgId?: string): Promise<boolean> {
  const installations = await col.installations();
  try {
    if (!orgId) return (await installations.deleteOne({ _id: installationId })).deletedCount > 0;
    const doc = await installations.findOne({ _id: installationId });
    if (!doc) return false;
    if (doc.orgId !== orgId) {
      return (await installations.updateOne({ _id: installationId, sharedWith: orgId }, { $pull: { sharedWith: orgId } })).modifiedCount > 0;
    }
    const [heir, ...rest] = doc.sharedWith ?? [];
    if (!heir) return (await installations.deleteOne({ _id: installationId, orgId })).deletedCount > 0;
    return (await installations.updateOne({ _id: installationId, orgId }, { $set: { orgId: heir, sharedWith: rest } })).modifiedCount > 0;
  } finally {
    invalidateRepoIndex();
  }
}

/** An organization is going away: disconnect everything it owns or uses (owned ones pass to an organization it shared with). */
export async function releaseOrgInstallations(orgId: string): Promise<void> {
  const docs = await (await col.installations()).find({ $or: [{ orgId }, { sharedWith: orgId }] }, { projection: { _id: 1 } }).toArray();
  for (const d of docs) await releaseInstallation(d._id, orgId);
}

/** Move an installation from one org to another (caller checks the user is an admin of both). Sharing stays as it was. */
export async function moveInstallation(installationId: number, fromOrgId: string, toOrgId: string, userId: string): Promise<boolean> {
  const r = await (await col.installations()).updateOne(
    { _id: installationId, orgId: fromOrgId },
    // The new owner can't also be in its own share list; the old owner doesn't keep access.
    { $set: { orgId: toOrgId, claimedBy: userId, claimedAt: new Date() }, $pull: { sharedWith: toOrgId } },
  );
  invalidateRepoIndex();
  return r.modifiedCount > 0;
}

/**
 * Let another organization use an installation the owner organization has connected (caller checks the user is an
 * admin of both). Each organization keeps its own chats, projects and members; only the repositories are shared.
 */
export async function shareInstallation(installationId: number, ownerOrgId: string, toOrgId: string): Promise<boolean> {
  if (ownerOrgId === toOrgId) return false;
  const r = await (await col.installations()).updateOne({ _id: installationId, orgId: ownerOrgId }, { $addToSet: { sharedWith: toOrgId } });
  invalidateRepoIndex();
  return r.matchedCount > 0;
}

/** The owner stops sharing with one organization. */
export async function unshareInstallation(installationId: number, ownerOrgId: string, fromOrgId: string): Promise<boolean> {
  const r = await (await col.installations()).updateOne({ _id: installationId, orgId: ownerOrgId }, { $pull: { sharedWith: fromOrgId } });
  invalidateRepoIndex();
  return r.modifiedCount > 0;
}

// ---------- Per-organization repository views ----------

export async function listReposForOrg(orgId: string, force = false): Promise<IndexedRepo[]> {
  const [all, mine] = await Promise.all([listAllRepos(force), orgInstallationIds(orgId)]);
  return all.filter((r) => mine.has(r.installationId));
}

/** Find one of the organization's repos by "owner/name" (case-insensitive). Refreshes the index once if not found. */
export async function resolveRepo(fullName: string, orgId: string): Promise<IndexedRepo> {
  const wanted = fullName.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/, "").toLowerCase();
  const find = (list: IndexedRepo[]) => list.find((r) => r.fullName.toLowerCase() === wanted);
  const hit = find(await listReposForOrg(orgId)) ?? find(await listReposForOrg(orgId, true));
  if (!hit) {
    throw new HttpError(
      404,
      `Repository "${fullName}" isn't connected to this organization. An admin can install the TEKI GitHub App on it (Settings → GitHub), or check the name.`,
    );
  }
  return hit;
}
