/** Email/password accounts with server-side sessions (http-only cookie). */
import crypto from "node:crypto";
import { promisify } from "node:util";
import { Router, type NextFunction, type Request, type Response } from "express";
import { config } from "./config.js";
import { col, type UserDoc } from "./db.js";
import { HttpError } from "./github/app.js";
import { claimUnclaimedInstallations } from "./github/repoIndex.js";
import { ensurePersonalOrg } from "./orgs.js";
import { importLegacyFileData } from "./store.js";
import { memo } from "./requestCache.js";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const COOKIE = "teki_session";
const SESSION_DAYS = 30;

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  hasPassword: boolean;
  avatarUrl: string | null;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
  }
}

// ---------- Passwords ----------

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, saltB64, hashB64] = stored.split("$");
  if (alg !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  });
  return crypto.timingSafeEqual(actual, expected);
}

// A fixed hash to compare against when the email doesn't exist, so response time doesn't reveal accounts.
const dummyHash = hashPassword(crypto.randomBytes(16).toString("hex"));

// ---------- Sessions ----------

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSessionCookie(res: Response, token: string | null) {
  const secure = config.publicUrl.startsWith("https://");
  const attrs = ["Path=/", "HttpOnly", "SameSite=Lax", ...(secure ? ["Secure"] : [])];
  if (token) attrs.push(`Max-Age=${SESSION_DAYS * 86400}`);
  else attrs.push("Max-Age=0");
  res.append("Set-Cookie", `${COOKIE}=${token ? encodeURIComponent(token) : ""}; ${attrs.join("; ")}`);
}

export async function createSession(res: Response, userId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = new Date();
  await (await col.sessions()).insertOne({
    _id: sha256(token),
    userId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + SESSION_DAYS * 86400_000),
  });
  setSessionCookie(res, token);
}

export const toAuthUser = (u: UserDoc): AuthUser => ({
  id: u._id,
  email: u.email,
  name: u.name,
  role: u.role,
  hasPassword: Boolean(u.passwordHash),
  avatarUrl: u.avatarUrl ?? null,
});

/**
 * Create an account (password or social) with its personal workspace. The first account on the server becomes the
 * admin, and its workspace takes over the existing GitHub installations and any pre-database data.
 */
export async function createUser(input: { name: string; email: string; passwordHash?: string; avatarUrl?: string }): Promise<UserDoc> {
  const users = await col.users();
  if (await users.findOne({ email: input.email }, { projection: { _id: 1 } })) {
    throw new HttpError(409, "An account with this email already exists. Sign in instead.");
  }
  const isFirst = (await users.estimatedDocumentCount()) === 0;
  if (!isFirst && process.env.TEKI_ALLOW_SIGNUP === "false") throw new HttpError(403, "Sign-ups are closed on this TEKI server.");
  const user: UserDoc = {
    _id: crypto.randomUUID(),
    email: input.email,
    name: input.name.slice(0, 80) || input.email.split("@")[0]!,
    ...(input.passwordHash ? { passwordHash: input.passwordHash } : {}),
    ...(input.avatarUrl ? { avatarUrl: input.avatarUrl } : {}),
    role: isFirst ? "admin" : "user",
    createdAt: new Date(),
  };
  try {
    await users.insertOne(user);
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    throw err;
  }
  const orgId = await ensurePersonalOrg(user);
  if (isFirst) {
    await claimUnclaimedInstallations(orgId, user._id);
    await importLegacyFileData(user._id, orgId);
    console.log(`[auth] first user ${user.email} is the admin`);
  }
  return user;
}

/** Attaches req.user when a valid session cookie is present. Never rejects. */
export async function loadUser(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) {
      const found = await memo(`session:${sha256(token)}`, async () => {
        const session = await (await col.sessions()).findOne({ _id: sha256(token) });
        if (!session) return null;
        const user = await (await col.users()).findOne({ _id: session.userId });
        return user ? { user: toAuthUser(user), expiresAt: session.expiresAt } : null;
      });
      if (found && found.expiresAt > new Date()) req.user = found.user;
    }
    next();
  } catch (err) {
    next(err);
  }
}

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, "Please sign in."));
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, "Please sign in."));
  if (req.user.role !== "admin") return next(new HttpError(403, "Only the TEKI admin can do this."));
  next();
}

export function userOf(req: Request): AuthUser {
  if (!req.user) throw new HttpError(401, "Please sign in.");
  return req.user;
}

// ---------- Brute-force protection (per IP + email, in memory) ----------

const attempts = new Map<string, { count: number; until: number }>();
function checkRate(key: string) {
  const a = attempts.get(key);
  if (a && a.until > Date.now() && a.count >= 8) throw new HttpError(429, "Too many attempts. Try again in a few minutes.");
}
function recordFailure(key: string) {
  const a = attempts.get(key);
  const fresh = !a || a.until < Date.now();
  attempts.set(key, { count: fresh ? 1 : a.count + 1, until: Date.now() + 10 * 60_000 });
}

// ---------- Routes ----------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function authRouter(): Router {
  const r = Router();
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

  r.get("/api/auth/me", (req, res) => {
    if (!req.user) throw new HttpError(401, "Not signed in.");
    res.json(req.user);
  });

  r.post("/api/auth/signup", wrap(async (req, res) => {
    const name = String(req.body?.name ?? "").trim().slice(0, 80);
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    if (!name) throw new HttpError(400, "Enter your name.");
    if (!EMAIL_RE.test(email) || email.length > 200) throw new HttpError(400, "Enter a valid email address.");
    if (password.length < 8) throw new HttpError(400, "Use a password with at least 8 characters.");
    if (password.length > 200) throw new HttpError(400, "That password is too long.");

    const user = await createUser({ name, email, passwordHash: await hashPassword(password) });
    await createSession(res, user._id);
    res.status(201).json(toAuthUser(user));
  }));

  r.post("/api/auth/login", wrap(async (req, res) => {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    const key = `${req.ip}|${email}`;
    checkRate(key);
    const user = await (await col.users()).findOne({ email });
    const ok = await verifyPassword(password, user?.passwordHash ?? (await dummyHash));
    if (user && !user.passwordHash) {
      recordFailure(key);
      throw new HttpError(401, "This account uses social sign-in. Use the button you signed up with (e.g. GitHub or Google).");
    }
    if (!user || !ok) {
      recordFailure(key);
      throw new HttpError(401, "Wrong email or password.");
    }
    attempts.delete(key);
    await createSession(res, user._id);
    res.json(toAuthUser(user));
  }));

  r.post("/api/auth/logout", wrap(async (req, res) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) await (await col.sessions()).deleteOne({ _id: sha256(token) });
    setSessionCookie(res, null);
    res.status(204).end();
  }));

  return r;
}
