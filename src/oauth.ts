/**
 * Social login (OAuth 2.0 authorization code + PKCE) for GitHub, Google, Microsoft, GitLab and Discord.
 * A provider is enabled when its client id and secret are set in the environment.
 *
 * Flows (GET /auth/:provider?mode=...):
 *  - login   : sign in or sign up with the provider.
 *  - link    : connect the provider to the signed-in account (Settings → Account).
 *  - install : GitHub only. After installing the GitHub App, verify with GitHub which installations this GitHub user
 *              can access and connect them to a TEKI organization the signed-in user administers.
 */
import crypto from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { createSession, createUser, requireUser, userOf } from "./auth.js";
import { config, getGitHubAppConfig } from "./config.js";
import { col, type IdentityDoc, type OAuthStateDoc } from "./db.js";
import { HttpError } from "./github/app.js";
import { claimInstallation, installationOwner, shareInstallation } from "./github/repoIndex.js";
import { requireMembership } from "./orgs.js";

interface Profile {
  id: string;
  email: string | null;
  /** Only verified emails are used to link to an existing account. */
  emailVerified: boolean;
  name: string | null;
  username: string | null;
  avatarUrl: string | null;
}

interface ProviderDef {
  id: string;
  label: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  clientId: () => string | undefined;
  clientSecret: () => string | undefined;
  extraAuthorizeParams?: Record<string, string>;
  profile: (token: string) => Promise<Profile>;
}

const UA = { "User-Agent": "TEKI" };

async function getJson<T>(url: string, token: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...UA, ...headers } });
  if (!res.ok) throw Object.assign(new Error(`${new URL(url).host} returned ${res.status}`), { status: res.status });
  return (await res.json()) as T;
}

const gitlabBase = () => (process.env.GITLAB_URL || "https://gitlab.com").replace(/\/$/, "");
const msTenant = () => process.env.MICROSOFT_TENANT || "common";

const PROVIDERS: ProviderDef[] = [
  {
    id: "github",
    label: "GitHub",
    authorizeUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    // Ignored by GitHub Apps (they use app permissions); used if a classic OAuth App is configured instead.
    scopes: ["read:user", "user:email"],
    // Defaults to the TEKI GitHub App's own OAuth credentials (written by /setup).
    clientId: () => process.env.GITHUB_OAUTH_CLIENT_ID || process.env.GITHUB_CLIENT_ID,
    clientSecret: () => process.env.GITHUB_OAUTH_CLIENT_SECRET || process.env.GITHUB_CLIENT_SECRET,
    async profile(token) {
      const gh = { "X-GitHub-Api-Version": "2022-11-28" };
      const u = await getJson<{ id: number; login: string; name: string | null; email: string | null; avatar_url: string }>(
        "https://api.github.com/user",
        token,
        gh,
      );
      let email: string | null = null;
      let verified = false;
      try {
        // Needs the "Email addresses" (read) account permission on the GitHub App, or user:email for an OAuth App.
        const emails = await getJson<{ email: string; primary: boolean; verified: boolean }[]>("https://api.github.com/user/emails", token, gh);
        const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
        if (primary) {
          email = primary.email;
          verified = true;
        }
      } catch {
        // Fall through to the public email / noreply address.
      }
      if (!email && u.email) email = u.email; // public profile email; not treated as verified
      // GitHub's own noreply address is unique per account; good enough to create an account without linking.
      if (!email) email = `${u.id}+${u.login}@users.noreply.github.com`;
      return { id: String(u.id), email, emailVerified: verified, name: u.name || u.login, username: u.login, avatarUrl: u.avatar_url };
    },
  },
  {
    id: "google",
    label: "Google",
    authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    scopes: ["openid", "email", "profile"],
    clientId: () => process.env.GOOGLE_CLIENT_ID,
    clientSecret: () => process.env.GOOGLE_CLIENT_SECRET,
    extraAuthorizeParams: { prompt: "select_account" },
    async profile(token) {
      const u = await getJson<{ sub: string; email?: string; email_verified?: boolean; name?: string; picture?: string }>(
        "https://openidconnect.googleapis.com/v1/userinfo",
        token,
      );
      return { id: u.sub, email: u.email ?? null, emailVerified: u.email_verified === true, name: u.name ?? null, username: null, avatarUrl: u.picture ?? null };
    },
  },
  {
    id: "microsoft",
    label: "Microsoft",
    get authorizeUrl() {
      return `https://login.microsoftonline.com/${msTenant()}/oauth2/v2.0/authorize`;
    },
    get tokenUrl() {
      return `https://login.microsoftonline.com/${msTenant()}/oauth2/v2.0/token`;
    },
    scopes: ["openid", "email", "profile"],
    clientId: () => process.env.MICROSOFT_CLIENT_ID,
    clientSecret: () => process.env.MICROSOFT_CLIENT_SECRET,
    extraAuthorizeParams: { prompt: "select_account" },
    async profile(token) {
      const u = await getJson<{ sub: string; email?: string; name?: string }>("https://graph.microsoft.com/oidc/userinfo", token);
      // Microsoft doesn't guarantee the email is verified, so it is never used to link to an existing account.
      return { id: u.sub, email: u.email ?? null, emailVerified: false, name: u.name ?? null, username: null, avatarUrl: null };
    },
  },
  {
    id: "gitlab",
    label: "GitLab",
    get authorizeUrl() {
      return `${gitlabBase()}/oauth/authorize`;
    },
    get tokenUrl() {
      return `${gitlabBase()}/oauth/token`;
    },
    scopes: ["read_user"],
    clientId: () => process.env.GITLAB_CLIENT_ID,
    clientSecret: () => process.env.GITLAB_CLIENT_SECRET,
    async profile(token) {
      const u = await getJson<{ id: number; username: string; name: string; email?: string; confirmed_at?: string | null; avatar_url?: string }>(
        `${gitlabBase()}/api/v4/user`,
        token,
      );
      return {
        id: String(u.id),
        email: u.email ?? null,
        emailVerified: Boolean(u.email && u.confirmed_at),
        name: u.name,
        username: u.username,
        avatarUrl: u.avatar_url ?? null,
      };
    },
  },
  {
    id: "discord",
    label: "Discord",
    authorizeUrl: "https://discord.com/oauth2/authorize",
    tokenUrl: "https://discord.com/api/oauth2/token",
    scopes: ["identify", "email"],
    clientId: () => process.env.DISCORD_CLIENT_ID,
    clientSecret: () => process.env.DISCORD_CLIENT_SECRET,
    async profile(token) {
      const u = await getJson<{ id: string; username: string; global_name?: string | null; email?: string | null; verified?: boolean; avatar?: string | null }>(
        "https://discord.com/api/users/@me",
        token,
      );
      return {
        id: u.id,
        email: u.email ?? null,
        emailVerified: Boolean(u.email && u.verified),
        name: u.global_name || u.username,
        username: u.username,
        avatarUrl: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png` : null,
      };
    },
  },
];

const enabled = (p: ProviderDef) => Boolean(p.clientId() && p.clientSecret());
const findProvider = (id: string) => PROVIDERS.find((p) => p.id === id && enabled(p));
const callbackUrl = (id: string) => `${config.publicUrl}/auth/${id}/callback`;

export function enabledProviders(): { id: string; label: string }[] {
  return PROVIDERS.filter(enabled).map((p) => ({ id: p.id, label: p.label }));
}

export function githubLoginEnabled(): boolean {
  return Boolean(findProvider("github"));
}

/** Only same-site relative redirects (no open redirects). */
function safeNext(next: unknown): string {
  const n = typeof next === "string" && next ? next : "/app";
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/app";
}

function withParam(url: string, key: string, value: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
}

async function exchangeCode(p: ProviderDef, code: string, verifier: string): Promise<string> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: callbackUrl(p.id),
    client_id: p.clientId()!,
    client_secret: p.clientSecret()!,
    code_verifier: verifier,
  });
  const res = await fetch(p.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", ...UA },
    body,
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    throw new HttpError(400, `${p.label} sign-in failed: ${data.error_description || data.error || `token endpoint returned ${res.status}`}`);
  }
  return data.access_token;
}

/**
 * GitHub: connect TEKI App installations this GitHub user can actually access (verified with GitHub) to an org.
 * Only `onlyId` when given; otherwise every such installation that no organization has yet.
 */
async function claimVerifiedGitHubInstallations(token: string, orgId: string, userId: string, onlyId: number | null): Promise<string[]> {
  const appId = getGitHubAppConfig()?.appId;
  if (!appId) return [];
  const results: string[] = [];
  try {
    const data = await getJson<{ installations: { id: number; app_id: number }[] }>("https://api.github.com/user/installations?per_page=100", token, {
      "X-GitHub-Api-Version": "2022-11-28",
    });
    for (const inst of data.installations.filter((i) => String(i.app_id) === String(appId) && (onlyId == null || i.id === onlyId))) {
      let result: string = await claimInstallation(inst.id, orgId, userId);
      // Already connected to another organization: if this person is an admin there too, share it instead of
      // refusing (the GitHub check above proved they can access the installation).
      if (result === "owned-by-other" && onlyId != null) {
        const owner = await installationOwner(inst.id);
        const adminOfOwner = owner ? await requireMembership(owner, userId, "admin").then(() => true, () => false) : false;
        if (owner && adminOfOwner && (await shareInstallation(inst.id, owner, orgId))) result = "shared";
      }
      results.push(`${inst.id}:${result}`);
    }
  } catch (err) {
    // Only works with the GitHub App's own user tokens; a separate OAuth App can't list installations.
    console.warn("[oauth] could not list GitHub installations:", (err as Error).message);
  }
  return results;
}

export function oauthRouter(): Router {
  const r = Router();
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

  r.get("/api/auth/providers", (_req, res) => {
    res.json(enabledProviders());
  });

  r.get("/api/auth/identities", requireUser, wrap(async (req, res) => {
    const ids = await (await col.identities()).find({ userId: userOf(req).id }).toArray();
    res.json(ids.map((i) => ({ provider: i.provider, email: i.email, username: i.username, createdAt: i.createdAt })));
  }));

  r.delete("/api/auth/identities/:provider", requireUser, wrap(async (req, res) => {
    const user = userOf(req);
    const identities = await col.identities();
    const all = await identities.find({ userId: user.id }).toArray();
    if (!all.some((i) => i.provider === req.params.provider)) throw new HttpError(404, "Not connected.");
    if (!user.hasPassword && all.length <= 1) {
      throw new HttpError(400, "This is your only way to sign in. Connect another provider first.");
    }
    await identities.deleteMany({ userId: user.id, provider: String(req.params.provider) });
    res.status(204).end();
  }));

  /** Start an OAuth flow. */
  r.get("/auth/:provider", wrap(async (req, res) => {
    const p = findProvider(String(req.params.provider));
    if (!p) throw new HttpError(404, "That sign-in provider isn't configured.");
    const mode = req.query.mode === "link" || req.query.mode === "install" ? req.query.mode : "login";
    if (mode !== "login" && !req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
    if (mode === "install" && p.id !== "github") throw new HttpError(400, "Only GitHub can verify installations.");
    // Installations are connected to an organization; only its admins (and owner) may do that.
    const orgId = mode === "install" ? (await requireMembership(String(req.query.org ?? ""), req.user!.id, "admin", "connect GitHub installations")).id : null;

    const state = crypto.randomBytes(24).toString("base64url");
    const verifier = crypto.randomBytes(48).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const installationId = Number(req.query.installation_id);
    const doc: OAuthStateDoc = {
      _id: state,
      provider: p.id,
      verifier,
      mode,
      userId: req.user?.id ?? null,
      next: safeNext(req.query.next),
      installationId: Number.isInteger(installationId) && installationId > 0 ? installationId : null,
      orgId,
      expiresAt: new Date(Date.now() + 10 * 60_000),
    };
    await (await col.oauthStates()).insertOne(doc);

    const url = new URL(p.authorizeUrl);
    url.search = new URLSearchParams({
      client_id: p.clientId()!,
      redirect_uri: callbackUrl(p.id),
      response_type: "code",
      scope: p.scopes.join(" "),
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      ...p.extraAuthorizeParams,
    }).toString();
    res.redirect(url.toString());
  }));

  /** Provider redirects back here. */
  r.get("/auth/:provider/callback", async (req, res) => {
    const providerId = String(req.params.provider);
    const fail = (message: string, next = "/login") => res.redirect(withParam(next, "auth_error", message));
    try {
      const p = findProvider(providerId);
      if (!p) return fail("That sign-in provider isn't configured.");
      if (req.query.error) return fail(String(req.query.error_description || req.query.error));

      /**
       * Accounts created while GitHub couldn't share an email got a placeholder noreply address, which no invitation
       * can match. Once GitHub vouches for a real address, switch to it (unless another account already uses it).
       */
      async function upgradePlaceholderEmail(uid: string, email: string | null, verified: boolean) {
        if (!email || !verified || /@users\.noreply\.github\.com$/i.test(email)) return;
        const users = await col.users();
        const u = await users.findOne({ _id: uid }, { projection: { email: 1 } });
        if (!u || !/@users\.noreply\.github\.com$/i.test(u.email)) return;
        const lower = email.toLowerCase();
        if (await users.findOne({ email: lower }, { projection: { _id: 1 } })) return;
        await users.updateOne({ _id: uid }, { $set: { email: lower } });
        console.log(`[auth] replaced a GitHub noreply placeholder with the account's verified email`);
      }

      const stateId = String(req.query.state ?? "");
      const state = await (await col.oauthStates()).findOneAndDelete({ _id: stateId, provider: p.id });
      if (!state || state.expiresAt < new Date()) return fail("The sign-in link expired. Please try again.");
      // Link/install must finish as the same TEKI user who started it.
      if (state.mode !== "login" && (!req.user || req.user.id !== state.userId)) return fail("Please sign in again and retry.");

      const token = await exchangeCode(p, String(req.query.code ?? ""), state.verifier);
      const profile = await p.profile(token);
      const identities = await col.identities();
      const identityId = `${p.id}:${profile.id}`;
      const existing = await identities.findOne({ _id: identityId });
      const errorTarget = state.mode === "login" ? "/login" : "/app";

      let userId: string;
      if (state.mode === "login") {
        if (existing) {
          userId = existing.userId;
          await upgradePlaceholderEmail(userId, profile.email, profile.emailVerified);
        } else {
          const users = await col.users();
          const email = profile.email?.toLowerCase() ?? null;
          if (!email) return fail(`${p.label} didn't share an email address. Allow email access and try again.`);
          const byEmail = await users.findOne({ email });
          if (byEmail) {
            // Link only when the provider vouches for the email; otherwise someone could take over the account.
            if (!profile.emailVerified) {
              return fail(`An account with ${email} already exists. Sign in with your password, then connect ${p.label} in Settings → Account.`);
            }
            userId = byEmail._id;
          } else {
            const user = await createUser({ name: profile.name ?? profile.username ?? "", email, avatarUrl: profile.avatarUrl ?? undefined });
            userId = user._id;
          }
          await identities.insertOne(identityDoc(identityId, p.id, profile, userId));
        }
        await createSession(res, userId);
      } else {
        userId = state.userId!;
        if (existing && existing.userId !== userId) {
          return fail(`That ${p.label} account is already connected to another TEKI account.`, errorTarget);
        }
        if (!existing) await identities.insertOne(identityDoc(identityId, p.id, profile, userId));
      }

      let next = state.next;
      if (p.id === "github" && state.mode === "install" && state.orgId) {
        // Re-check: the user must still be an admin of the org when GitHub sends them back.
        await requireMembership(state.orgId, userId, "admin", "connect GitHub installations");
        const claims = await claimVerifiedGitHubInstallations(token, state.orgId, userId, state.installationId);
        if (state.installationId) {
          // The installation from GitHub's redirect counts only if GitHub lists it for this GitHub user.
          const result = claims.find((c) => c.startsWith(`${state.installationId}:`))?.split(":")[1];
          next = withParam(state.next, "installed", result ?? "not-verified");
        } else {
          next = withParam(state.next, "installed", claims.some((c) => c.endsWith(":claimed")) ? "claimed" : claims.length ? "nothing-new" : "none-found");
        }
      }
      console.log(`[oauth] ${p.id} ${state.mode} ok for user ${userId.slice(0, 8)}`);
      res.redirect(next);
    } catch (err) {
      console.error(`[oauth] ${providerId} callback failed:`, (err as Error).message);
      fail(err instanceof HttpError ? err.message : "Sign-in failed. Please try again.");
    }
  });

  return r;
}

function identityDoc(id: string, provider: string, profile: Profile, userId: string): IdentityDoc {
  return {
    _id: id,
    provider,
    providerUserId: profile.id,
    userId,
    email: profile.email,
    username: profile.username,
    createdAt: new Date(),
  };
}
