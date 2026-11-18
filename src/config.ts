import "dotenv/config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const ROOT_DIR = process.cwd();
export const ENV_FILE = path.resolve(ROOT_DIR, ".env");

/**
 * TEKI's own data (settings, chat history, GitHub App key, repo snapshots). Lives in the user's home directory,
 * outside the project, so folder-sync tools like OneDrive never upload keys, chats or code.
 */
export const TEKI_HOME = path.resolve(process.env.TEKI_HOME || path.join(os.homedir(), ".teki"));
export const CACHE_DIR = path.resolve(process.env.TEKI_CACHE_DIR || path.join(TEKI_HOME, "repos"));
export const CONVERSATIONS_DIR = path.join(TEKI_HOME, "conversations");
export const SETTINGS_FILE = path.join(TEKI_HOME, "settings.json");
export const DEFAULT_PEM_PATH = path.join(TEKI_HOME, "github-app.pem");

for (const dir of [TEKI_HOME, CACHE_DIR, CONVERSATIONS_DIR]) fs.mkdirSync(dir, { recursive: true });

export const config = {
  port: Number(process.env.PORT ?? 3000),
  /** Interface to listen on. Localhost by default: the server can read every repo the GitHub App is installed on. */
  host: process.env.HOST || "127.0.0.1",
  publicUrl: (process.env.PUBLIC_URL ?? "http://localhost:3000").replace(/\/$/, ""),
};

export interface GitHubAppConfig {
  appId: string;
  slug: string;
  privateKey: string;
  webhookSecret: string;
}

/** Reads GitHub App credentials fresh from process.env (they can be written at runtime by /setup). */
export function getGitHubAppConfig(): GitHubAppConfig | null {
  const appId = process.env.GITHUB_APP_ID;
  const keyPath = process.env.GITHUB_APP_PRIVATE_KEY_PATH;
  let privateKey = process.env.GITHUB_APP_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!privateKey && keyPath && fs.existsSync(path.resolve(ROOT_DIR, keyPath))) {
    privateKey = fs.readFileSync(path.resolve(ROOT_DIR, keyPath), "utf8");
  }
  if (!appId || !privateKey) return null;
  return {
    appId,
    slug: process.env.GITHUB_APP_SLUG ?? "",
    privateKey,
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET ?? "",
  };
}

/** Upserts keys in .env and process.env. */
export function writeEnv(values: Record<string, string>): void {
  let text = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, "utf8") : "";
  for (const [key, value] of Object.entries(values)) {
    process.env[key] = value;
    const line = `${key}=${value}`;
    const re = new RegExp(`^${key}=.*$`, "m");
    text = re.test(text) ? text.replace(re, () => line) : `${text.trimEnd()}\n${line}\n`;
  }
  fs.writeFileSync(ENV_FILE, text);
}

/** One-time migration: earlier versions kept the GitHub App key in ./data (inside the project / OneDrive). */
export function migrateLegacyPrivateKey(): void {
  const legacy = path.resolve(ROOT_DIR, "data", "github-app.pem");
  const configured = process.env.GITHUB_APP_PRIVATE_KEY_PATH;
  const pointsAtLegacy = configured && path.resolve(ROOT_DIR, configured) === legacy;
  if (!pointsAtLegacy || !fs.existsSync(legacy)) return;
  if (!fs.existsSync(DEFAULT_PEM_PATH)) fs.copyFileSync(legacy, DEFAULT_PEM_PATH);
  writeEnv({ GITHUB_APP_PRIVATE_KEY_PATH: DEFAULT_PEM_PATH.replace(/\\/g, "/") });
  fs.rmSync(legacy);
  console.log(`[config] moved GitHub App private key to ${DEFAULT_PEM_PATH}`);
}
