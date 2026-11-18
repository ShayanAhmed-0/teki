/** Opens repository snapshots as Workspaces, syncing from GitHub when needed. */
import { resolveRepo } from "../github/repoIndex.js";
import { syncRepo } from "./snapshot.js";
import { Workspace } from "./workspace.js";

const byDir = new Map<string, Workspace>();

/** Opens one of the organization's repositories (access is checked against the org's installations). */
export async function openRepoWorkspace(orgId: string, fullName: string, ref?: string): Promise<Workspace> {
  const repo = await resolveRepo(fullName, orgId);
  const snap = await syncRepo(repo.installationId, repo.owner, repo.name, ref || undefined);
  let ws = byDir.get(snap.dir);
  if (!ws) {
    ws = new Workspace(snap.dir, {
      name: `${snap.meta.owner}/${snap.meta.repo}`,
      ref: snap.meta.ref,
      sha: snap.meta.sha,
      description: snap.meta.description,
      webUrl: `https://github.com/${snap.meta.owner}/${snap.meta.repo}/blob/${snap.meta.sha}/`,
    });
    byDir.set(snap.dir, ws);
  }
  return ws;
}
