import fs from "node:fs";
import path from "node:path";
import * as tar from "tar";
import { CACHE_DIR } from "../config.js";
import { installationOctokit } from "../github/app.js";

const REPOS_DIR = CACHE_DIR;
const COMPLETE_MARKER = ".teki-snapshot.json";

export interface SnapshotMeta {
  installationId: number;
  owner: string;
  repo: string;
  ref: string;
  sha: string;
  defaultBranch: string;
  description: string | null;
  syncedAt: string;
}

export interface Snapshot {
  dir: string;
  meta: SnapshotMeta;
}

const inFlight = new Map<string, Promise<Snapshot>>();

/**
 * Ensures a local, read-only copy of `owner/repo` at `ref` (default branch if omitted) exists.
 * Snapshots are keyed by commit SHA, so a new commit on the branch produces a fresh snapshot.
 */
export async function syncRepo(installationId: number, owner: string, repo: string, ref?: string): Promise<Snapshot> {
  const octokit = await installationOctokit(installationId);
  const { data: repoInfo } = await octokit.request("GET /repos/{owner}/{repo}", { owner, repo });
  const targetRef = ref || repoInfo.default_branch;
  const { data: commit } = await octokit.request("GET /repos/{owner}/{repo}/commits/{ref}", { owner, repo, ref: targetRef });
  const sha = commit.sha;

  const dir = path.join(REPOS_DIR, `${owner}__${repo}`, sha);
  const markerPath = path.join(dir, COMPLETE_MARKER);
  if (fs.existsSync(markerPath)) {
    return { dir, meta: JSON.parse(fs.readFileSync(markerPath, "utf8")) as SnapshotMeta };
  }

  const key = `${owner}/${repo}@${sha}`;
  const existing = inFlight.get(key);
  if (existing) return existing;

  const job = (async (): Promise<Snapshot> => {
    const tmpDir = `${dir}.tmp-${process.pid}-${Date.now()}`;
    const tarPath = `${tmpDir}.tar.gz`;
    fs.mkdirSync(tmpDir, { recursive: true });
    try {
      const res = await octokit.request("GET /repos/{owner}/{repo}/tarball/{ref}", { owner, repo, ref: sha });
      fs.writeFileSync(tarPath, Buffer.from(res.data as ArrayBuffer));
      await tar.x({
        file: tarPath,
        cwd: tmpDir,
        strip: 1,
        // Skip symlinks/hardlinks so nothing in the snapshot can point outside it.
        filter: (_p, entry) => !("type" in entry) || (entry.type !== "SymbolicLink" && entry.type !== "Link"),
        onwarn: (_code, message) => console.warn(`[snapshot] ${key}: ${message}`),
      });
      const meta: SnapshotMeta = {
        installationId,
        owner,
        repo,
        ref: targetRef,
        sha,
        defaultBranch: repoInfo.default_branch,
        description: repoInfo.description,
        syncedAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(tmpDir, COMPLETE_MARKER), JSON.stringify(meta, null, 2));
      fs.rmSync(dir, { recursive: true, force: true });
      await renameWithRetry(tmpDir, dir);
      console.log(`[snapshot] synced ${key} -> ${dir}`);
      return { dir, meta };
    } catch (err) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      throw err;
    } finally {
      fs.rmSync(tarPath, { force: true });
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, job);
  return job;
}

export const SNAPSHOT_MARKER = COMPLETE_MARKER;

/** Windows antivirus/indexers briefly lock freshly extracted files; retry the rename a few times. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 8 || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw err;
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
    }
  }
}
