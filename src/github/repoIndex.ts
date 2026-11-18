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

export async function orgInstallationIds(orgId: string): Promise<Set<number>> {
  const docs = await (await col.installations()).find({ orgId }, { projection: { _id: 1 } }).toArray();
  return new Set(docs.map((d) => d._id));
}

export async function listInstallationsForOrg(orgId: string): Promise<InstallationSummary[]> {
  const mine = await orgInstallationIds(orgId);
  return (await listInstallations()).filter((i) => mine.has(i.id));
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
  if (existing) return existing.orgId === orgId ? "already-yours" : "owned-by-other";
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

export async function releaseInstallation(installationId: number, orgId?: string): Promise<boolean> {
  const r = await (await col.installations()).deleteOne(orgId ? { _id: installationId, orgId } : { _id: installationId });
  invalidateRepoIndex();
  return r.deletedCount > 0;
}

/** Move an installation from one org to another (caller checks the user is an admin of both). */
export async function moveInstallation(installationId: number, fromOrgId: string, toOrgId: string, userId: string): Promise<boolean> {
  const r = await (await col.installations()).updateOne({ _id: installationId, orgId: fromOrgId }, { $set: { orgId: toOrgId, claimedBy: userId, claimedAt: new Date() } });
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
