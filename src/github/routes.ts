import crypto from "node:crypto";
import fs from "node:fs";
import express, { Router, type Request, type Response } from "express";
import { Octokit } from "octokit";
import { config, DEFAULT_PEM_PATH, getGitHubAppConfig, writeEnv } from "../config.js";
import { getApp, installUrl } from "./app.js";
import { githubLoginEnabled } from "../oauth.js";
import { requireMembership, resolveOrg } from "../orgs.js";
import { claimInstallation, invalidateRepoIndex, releaseInstallation } from "./repoIndex.js";

/** Browser-page guard: send signed-out users to login (and back), refuse non-admins. Returns true if allowed. */
function pageGuard(req: Request, res: Response, admin: boolean): boolean {
  if (!req.user) {
    res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    return false;
  }
  if (admin && req.user.role !== "admin") {
    res.status(403).type("html").send(`<!doctype html><link rel="stylesheet" href="/style.css"><body class="page"><h1>Admins only</h1><p>Only the TEKI admin can create or replace the GitHub App. To give TEKI access to your repositories, use <b>Settings → GitHub → Install</b>.</p><p><a href="/app">Back to TEKI</a></p></body>`);
    return false;
  }
  return true;
}

/** The app's key came from the host's environment (e.g. Render), not from /setup. */
export function appSetByHostEnv(): boolean {
  return Boolean(process.env.GITHUB_APP_PRIVATE_KEY);
}

const HOST_ENV_PAGE = `<!doctype html><link rel="stylesheet" href="/style.css"><body class="page"><h1>GitHub App is set by the server's environment</h1><p>This server reads its GitHub App from the <code>GITHUB_APP_ID</code> and <code>GITHUB_APP_PRIVATE_KEY</code> environment variables, so it can't be replaced from here: a new app would not match that key, and it would be lost on the next restart. To switch apps, change those variables on your host and redeploy.</p><p>To give TEKI access to more repositories, use <b>Settings → GitHub → Install</b>.</p><p><a href="/app">Back to TEKI</a></p></body>`;

const pendingStates = new Set<string>();

function isPublicUrl(url: string): boolean {
  return !/localhost|127\.0\.0\.1|0\.0\.0\.0/.test(url);
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function githubRouter(): Router {
  const router = Router();

  /**
   * One-click GitHub App creation via the App Manifest flow.
   * https://docs.github.com/apps/sharing-github-apps/registering-a-github-app-from-a-manifest
   */
  router.get("/setup", (req, res) => {
    if (!pageGuard(req, res, true)) return;
    if (appSetByHostEnv()) return void res.status(409).type("html").send(HOST_ENV_PAGE);
    const existing = getGitHubAppConfig();
    const org = typeof req.query.org === "string" ? req.query.org.trim() : "";
    const state = crypto.randomBytes(16).toString("hex");
    pendingStates.add(state);

    const webhooksOn = isPublicUrl(config.publicUrl);
    const manifest = {
      name: `TEKI ${crypto.randomBytes(3).toString("hex")}`,
      url: config.publicUrl,
      description: "TEKI - Technically Eligible Knowledge Interface. Reads and searches your code to answer questions.",
      redirect_url: `${config.publicUrl}/setup/callback`,
      setup_url: `${config.publicUrl}/github/installed`,
      setup_on_update: true,
      // Lets users sign in to TEKI with GitHub; their identity is also used to verify installations.
      callback_urls: [`${config.publicUrl}/auth/github/callback`],
      request_oauth_on_install: false,
      public: false,
      // Webhooks are optional; only configure them when GitHub can actually reach this server.
      ...(webhooksOn ? { hook_attributes: { url: `${config.publicUrl}/github/webhooks`, active: true } } : {}),
      default_permissions: { contents: "read", metadata: "read", pull_requests: "read", issues: "read", emails: "read" },
      default_events: webhooksOn ? ["push"] : [],
    };
    const target = org
      ? `https://github.com/organizations/${encodeURIComponent(org)}/settings/apps/new?state=${state}`
      : `https://github.com/settings/apps/new?state=${state}`;

    res.type("html").send(`<!doctype html><html><head><title>TEKI setup</title>
<link rel="stylesheet" href="/style.css"></head><body class="page">
<h1>TEKI &middot; GitHub App setup</h1>
${existing ? `<p class="ok">A GitHub App is already configured (id ${escapeHtml(existing.appId)}${existing.slug ? `, <code>${escapeHtml(existing.slug)}</code>` : ""}). Creating a new one will replace it.</p>
${installUrl() ? `<p><a class="btn" href="${installUrl()}">Install the existing app on repositories</a></p>` : ""}` : ""}
<p>This creates a private GitHub App with <b>read-only</b> access to code, metadata, issues and pull requests.</p>
<p>Webhooks: <b>${webhooksOn ? "enabled" : "disabled"}</b> ${webhooksOn ? "" : "(PUBLIC_URL is local - not needed, TEKI fetches from GitHub on demand)"}.</p>
<form method="get" action="/setup"><label>Create under an organization (optional): <input name="org" value="${escapeHtml(org)}" placeholder="my-org"></label> <button class="btn">Use</button></form>
<form method="post" action="${target}">
  <input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
  <button class="btn primary" type="submit">Create GitHub App${org ? ` for ${escapeHtml(org)}` : ""}</button>
</form>
<p><a href="/app">Back to TEKI</a></p></body></html>`);
  });

  router.get("/setup/callback", async (req, res, next) => {
    if (!pageGuard(req, res, true)) return;
    try {
      const code = String(req.query.code ?? "");
      const state = String(req.query.state ?? "");
      if (!code || !pendingStates.has(state)) {
        res.status(400).send("Invalid or expired setup state. Start again at /setup.");
        return;
      }
      pendingStates.delete(state);
      if (appSetByHostEnv()) return void res.status(409).type("html").send(HOST_ENV_PAGE);

      const { data } = await new Octokit().request("POST /app-manifests/{code}/conversions", { code });
      // Private key lives in ~/.teki (outside the project folder, which may be cloud-synced).
      fs.writeFileSync(DEFAULT_PEM_PATH, data.pem, { mode: 0o600 });
      writeEnv({
        GITHUB_APP_ID: String(data.id),
        GITHUB_APP_SLUG: data.slug ?? "",
        GITHUB_APP_PRIVATE_KEY_PATH: DEFAULT_PEM_PATH.replace(/\\/g, "/"),
        GITHUB_WEBHOOK_SECRET: data.webhook_secret ?? "",
      });
      console.log(`[github] created app ${data.slug} (id ${data.id})`);
      invalidateRepoIndex();
      res.redirect(installUrl() ?? "/app");
    } catch (err) {
      next(err);
    }
  });

  /** Install the app on a GitHub account/org for one TEKI organization (?org=<id>; admins only). */
  router.get("/github/install", async (req, res, next) => {
    if (!pageGuard(req, res, false)) return;
    try {
      const url = installUrl();
      if (!url) return res.redirect("/setup");
      const org = typeof req.query.org === "string" && req.query.org ? req.query.org : (await resolveOrg(req.user!, undefined)).id;
      await requireMembership(org, req.user!.id, "admin", "connect GitHub installations");
      // GitHub hands `state` back to the setup URL, so we know which TEKI organization the installation is for.
      res.redirect(`${url}?state=${encodeURIComponent(org)}`);
    } catch (err) {
      next(err);
    }
  });

  /**
   * GitHub's "Setup URL": users land here after installing / updating the app. The installation is connected to the
   * TEKI organization in `state` (or the user's current one), unless another organization already has it.
   */
  router.get("/github/installed", async (req, res, next) => {
    if (!pageGuard(req, res, false)) return;
    try {
      const id = Number(req.query.installation_id);
      if (!Number.isInteger(id) || id <= 0) return res.redirect("/app");
      const state = typeof req.query.state === "string" && req.query.state ? req.query.state : undefined;
      const org = await requireMembership(state ?? (await resolveOrg(req.user!, undefined)).id, req.user!.id, "admin", "connect GitHub installations");
      // Preferred: ask GitHub which installations this person can access (can't be spoofed with a crafted URL).
      if (githubLoginEnabled()) {
        return res.redirect(`/auth/github?mode=install&installation_id=${id}&org=${encodeURIComponent(org.id)}&next=${encodeURIComponent("/app")}`);
      }
      // Fallback without GitHub OAuth credentials: first claim wins.
      const result = await claimInstallation(id, org.id, req.user!.id);
      console.log(`[github] installation ${id} -> ${req.user!.email}: ${result}`);
      res.redirect(`/app?installed=${encodeURIComponent(result)}`);
    } catch (err) {
      next(err);
    }
  });

  router.post("/github/webhooks", express.text({ type: "*/*", limit: "25mb" }), async (req, res) => {
    const app = getApp();
    if (!app || !getGitHubAppConfig()?.webhookSecret) {
      res.status(503).send("webhooks not configured");
      return;
    }
    try {
      await app.webhooks.verifyAndReceive({
        id: String(req.header("x-github-delivery")),
        name: String(req.header("x-github-event")) as never,
        signature: String(req.header("x-hub-signature-256")),
        payload: req.body as string,
      });
      res.status(202).send("ok");
    } catch (err) {
      console.warn("[github] webhook rejected:", (err as Error).message);
      res.status(400).send("invalid webhook");
    }
  });

  return router;
}

/** Register webhook handlers once the app exists. Safe to call repeatedly. */
let registeredFor: unknown = null;
export function registerWebhookHandlers(): void {
  const app = getApp();
  if (!app || registeredFor === app || !getGitHubAppConfig()?.webhookSecret) return;
  registeredFor = app;
  app.webhooks.on("installation", async ({ payload }) => {
    console.log(`[github] installation ${payload.action}: ${payload.installation.id}`);
    if (payload.action === "deleted") await releaseInstallation(payload.installation.id);
    else invalidateRepoIndex();
  });
  app.webhooks.on("installation_repositories", ({ payload }) => {
    console.log(
      `[github] installation ${payload.installation.id} repos +${payload.repositories_added.length} -${payload.repositories_removed.length}`,
    );
    invalidateRepoIndex();
  });
  app.webhooks.on("push", ({ payload }) => {
    // Snapshots are keyed by commit SHA, so the next sync picks up the new commit automatically.
    console.log(`[github] push to ${payload.repository.full_name} ${payload.ref} -> ${payload.after.slice(0, 7)}`);
  });
}
