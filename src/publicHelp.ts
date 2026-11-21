/**
 * Public "Ask about TEKI" for the landing page: visitors (not signed in) can ask how TEKI works. Answers come only
 * from the TEKI guide (no tools, no user data), using a server-side key that's separate from the provider keys
 * signed-in users bring:
 *
 *   TEKI_PUBLIC_HELP_PROVIDER   preset id (default "gemini")
 *   TEKI_PUBLIC_HELP_MODEL      e.g. gemini-3.5-flash-lite
 *   TEKI_PUBLIC_HELP_API_KEY    the key (the feature is off without it)
 *   TEKI_PUBLIC_HELP_DAILY_LIMIT  questions per day across all visitors (default 1000)
 *
 * Because anyone can call it, it's rate-limited per visitor and per day, and inputs are kept small.
 */
import { Router, type Request, type Response } from "express";
import { runTurn, type AgentEvent } from "./harness/agent.js";
import type { RepoAccess } from "./harness/tools.js";
import type { TranscriptEntry } from "./harness/types.js";

const MAX_QUESTION = 1000;
const MAX_HISTORY = 12;
const MAX_HISTORY_TEXT = 4000;
const PER_VISITOR_WINDOW_MS = 10 * 60_000;
const PER_VISITOR_PER_WINDOW = 15;
const PER_VISITOR_PER_DAY = 60;
const DAY_MS = 86_400_000;

function settings() {
  const apiKey = process.env.TEKI_PUBLIC_HELP_API_KEY?.trim();
  return {
    enabled: Boolean(apiKey),
    provider: { preset: process.env.TEKI_PUBLIC_HELP_PROVIDER?.trim() || "gemini", model: process.env.TEKI_PUBLIC_HELP_MODEL?.trim() || "gemini-3.5-flash-lite", apiKey },
    dailyLimit: Number(process.env.TEKI_PUBLIC_HELP_DAILY_LIMIT) > 0 ? Number(process.env.TEKI_PUBLIC_HELP_DAILY_LIMIT) : 1000,
  };
}

// ---------- Rate limiting (in memory; resets when the server restarts) ----------

const visitors = new Map<string, number[]>(); // ip -> timestamps of questions in the last day
let day = { start: Date.now(), count: 0 };

function checkLimits(ip: string, dailyLimit: number): string | null {
  const now = Date.now();
  if (now - day.start > DAY_MS) day = { start: now, count: 0 };
  if (day.count >= dailyLimit) return "The demo assistant has answered all the questions it can for today. Please try again tomorrow, or sign up to use TEKI with your own AI key.";
  const times = (visitors.get(ip) ?? []).filter((t) => now - t < DAY_MS);
  if (times.length >= PER_VISITOR_PER_DAY) return "You've reached today's limit for the demo assistant. Sign up to keep going with your own AI key.";
  if (times.filter((t) => now - t < PER_VISITOR_WINDOW_MS).length >= PER_VISITOR_PER_WINDOW) return "That's a lot of questions in a short time. Please wait a few minutes and try again.";
  times.push(now);
  visitors.set(ip, times);
  day.count++;
  if (visitors.size > 20_000) for (const [k, v] of visitors) if (!v.some((t) => now - t < DAY_MS)) visitors.delete(k);
  return null;
}

const VISITOR_CONTEXT = `- The person asking is a visitor on TEKI's public landing page and is NOT signed in. They may not have an account yet, so there is no workspace, role or GitHub connection to look at.
- Explain what TEKI does and how it works for them. When they'd need an account (connecting GitHub, inviting a team, creating projects), say they can create an account with the "Get started" button at the top of the page.
- Never state or guess prices, plans, trials, limits or whether TEKI is free: the guide doesn't cover pricing. If asked, say you don't have pricing details and suggest creating an account or contacting the TEKI team.
- You can't see anyone's code, projects or data here. If they ask about their own code, explain that TEKI answers those after they sign up and connect GitHub.
- Many visitors run software agencies, and some are salespeople. If they ask how sales can use TEKI with prospects or new clients: before a call, search past projects by meaning ("have we built X before?") to get the closest matches with screenshots and live links; on the call, ask technical questions in plain language and get answers from the actual code; when scoping, upload the prospect's requirements or a draft SOW and see which features already exist in your repositories; once signed, create the client's project so developers start with the same picture. Salespeople usually get the viewer role (ask and browse) or member (also create projects). Don't claim TEKI shares anything with prospects directly; the salesperson uses it and shows what they choose.
- Keep answers short and friendly (a few sentences or a short list).`;

/** Repo tools are never offered in help mode; this satisfies the interface. */
const NO_REPOS: RepoAccess = {
  attached: () => [],
  open: () => Promise.reject(new Error("No repositories on the public assistant.")),
  listAvailable: async () => "No repositories are available here.",
};

function cleanHistory(input: unknown): TranscriptEntry[] {
  if (!Array.isArray(input)) return [];
  return input
    .slice(-MAX_HISTORY)
    .filter((e): e is { role: string; text: string } => Boolean(e) && typeof e.text === "string" && (e.role === "user" || e.role === "assistant"))
    .map((e) => ({ role: e.role as TranscriptEntry["role"], text: e.text.slice(0, MAX_HISTORY_TEXT) }));
}

export function publicHelpRouter(): Router {
  const r = Router();

  r.get("/api/public/ask", (_req, res) => {
    res.json({ enabled: settings().enabled });
  });

  r.post("/api/public/ask", async (req: Request, res: Response) => {
    const s = settings();
    if (!s.enabled) return void res.status(503).json({ error: "The demo assistant isn't available right now." });
    const question = String(req.body?.question ?? "").trim();
    if (!question) return void res.status(400).json({ error: "Ask a question first." });
    if (question.length > MAX_QUESTION) return void res.status(400).json({ error: `Please keep questions under ${MAX_QUESTION} characters.` });
    const limited = checkLimits(req.ip ?? "unknown", s.dailyLimit);
    if (limited) return void res.status(429).json({ error: limited });

    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", Connection: "keep-alive" });
    res.flushHeaders();
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const open = () => !res.writableEnded && !res.destroyed;
    // Only the answer text goes to visitors (no thinking, tool traces or usage).
    const send = (e: AgentEvent) => {
      if (!open()) return;
      if (e.type === "text") res.write(`data: ${JSON.stringify({ type: "text", delta: e.delta })}\n\n`);
      else if (e.type === "text_reset") res.write(`data: ${JSON.stringify({ type: "text_reset", answer: e.answer })}\n\n`);
      else if (e.type === "error") res.write(`data: ${JSON.stringify({ type: "error", message: "Something went wrong. Please try again." })}\n\n`);
    };
    try {
      await runTurn({ transcript: cleanHistory(req.body?.history), native: null }, s.provider, question, NO_REPOS, send, abort.signal, { help: VISITOR_CONTEXT });
      if (open()) res.write(`data: ${JSON.stringify({ type: "done" })}\n\n`);
    } catch (err) {
      if (!abort.signal.aborted) {
        console.error("[public-help] failed:", (err as { status?: number }).status === 401 ? "provider rejected the key" : (err as Error).message);
        if (open()) res.write(`data: ${JSON.stringify({ type: "error", message: "The demo assistant couldn't answer just now. Please try again in a moment." })}\n\n`);
      }
    } finally {
      if (open()) res.end();
    }
  });

  return r;
}
