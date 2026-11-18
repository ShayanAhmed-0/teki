import { App, Octokit } from "octokit";
import { getGitHubAppConfig } from "../config.js";

let cached: { key: string; app: App } | null = null;

/** Returns the GitHub App client, or null if the app is not configured yet. */
export function getApp(): App | null {
  const cfg = getGitHubAppConfig();
  if (!cfg) return null;
  const key = `${cfg.appId}:${cfg.webhookSecret}:${cfg.privateKey.length}`;
  if (cached?.key === key) return cached.app;
  const app = new App({
    appId: cfg.appId,
    privateKey: cfg.privateKey,
    ...(cfg.webhookSecret ? { webhooks: { secret: cfg.webhookSecret } } : {}),
  });
  cached = { key, app };
  return app;
}

export function requireApp(): App {
  const app = getApp();
  if (!app) throw new HttpError(503, "GitHub App is not configured. Open /setup first.");
  return app;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface InstallationSummary {
  id: number;
  account: string;
  accountType: string;
  repositorySelection: string;
}

export interface RepoSummary {
  id: number;
  fullName: string;
  owner: string;
  name: string;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  language: string | null;
}

export async function listInstallations(): Promise<InstallationSummary[]> {
  const app = requireApp();
  const installs = await app.octokit.paginate("GET /app/installations", { per_page: 100 });
  return installs.map((i) => ({
    id: i.id,
    account: (i.account as { login?: string; name?: string } | null)?.login ?? (i.account as { name?: string } | null)?.name ?? "unknown",
    accountType: i.target_type,
    repositorySelection: i.repository_selection,
  }));
}

export async function installationOctokit(installationId: number): Promise<Octokit> {
  return (await requireApp().getInstallationOctokit(installationId)) as unknown as Octokit;
}

export async function listInstallationRepos(installationId: number): Promise<RepoSummary[]> {
  const octokit = await installationOctokit(installationId);
  const repos = await octokit.paginate("GET /installation/repositories", { per_page: 100 });
  return repos.map((r) => ({
    id: r.id,
    fullName: r.full_name,
    owner: r.owner.login,
    name: r.name,
    private: r.private,
    defaultBranch: r.default_branch,
    description: r.description,
    language: r.language,
  }));
}

export async function listBranches(installationId: number, owner: string, repo: string): Promise<string[]> {
  const octokit = await installationOctokit(installationId);
  const branches = await octokit.paginate("GET /repos/{owner}/{repo}/branches", { owner, repo, per_page: 100 });
  return branches.map((b) => b.name);
}

/** Install URL for the configured app (GitHub redirects back to the app's Setup URL afterwards). */
export function installUrl(): string | null {
  const cfg = getGitHubAppConfig();
  return cfg?.slug ? `https://github.com/apps/${cfg.slug}/installations/new` : null;
}
