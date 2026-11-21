"use client";

/**
 * Live "Ask about TEKI" console on the landing page. Visitors chat with TEKI's help assistant without signing in
 * (POST /api/public/ask streams the answer; rate-limited server-side). History is kept in the page only.
 */
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Icon } from "@/components/ui";
import { TekiMark } from "@/components/brand/Logo";

interface Msg {
  role: "user" | "assistant";
  text: string;
  error?: boolean;
}

const SUGGESTIONS = [
  "What can TEKI do for my team?",
  "How does it read my GitHub code safely?",
  "How do organizations and roles work?",
  "Can it check a scope of work against our code?",
  "How can my sales team use TEKI with new clients?",
  "Which AI models can I use?",
];

/** Other parts of the page can focus the console (e.g. the floating "Ask TEKI" button). */
export const ASK_FOCUS_EVENT = "teki:ask-focus";

export default function AskTeki() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/public/ask")
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((j: { enabled?: boolean }) => alive && setEnabled(Boolean(j.enabled)))
      .catch(() => alive && setEnabled(false));
    const focus = () => input.current?.focus({ preventScroll: true });
    window.addEventListener(ASK_FOCUS_EVENT, focus);
    return () => {
      alive = false;
      window.removeEventListener(ASK_FOCUS_EVENT, focus);
      abort.current?.abort();
    };
  }, []);

  useEffect(() => {
    const el = scroller.current;
    // Follow the conversation, but leave the welcome screen at its top.
    if (el && messages.length) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function ask(q: string) {
    const question = q.trim();
    if (!question || busy) return;
    const history = messages.filter((m) => !m.error).map(({ role, text }) => ({ role, text }));
    setMessages((m) => [...m, { role: "user", text: question }, { role: "assistant", text: "" }]);
    setText("");
    setBusy(true);
    const ctrl = new AbortController();
    abort.current = ctrl;
    const setLast = (fn: (m: Msg) => Msg) => setMessages((all) => [...all.slice(0, -1), fn(all[all.length - 1]!)]);
    try {
      const res = await fetch("/api/public/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "TEKI couldn't answer just now. Please try again.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf("\n\n")) >= 0) {
          const line = buffer.slice(0, idx).split("\n").find((l) => l.startsWith("data: "));
          buffer = buffer.slice(idx + 2);
          if (!line) continue;
          const e = JSON.parse(line.slice(6)) as { type: string; delta?: string; answer?: string; message?: string };
          if (e.type === "text" && e.delta) setLast((m) => ({ ...m, text: m.text + e.delta }));
          if (e.type === "text_reset") setLast((m) => ({ ...m, text: e.answer ?? "" }));
          if (e.type === "error") throw new Error(e.message);
        }
      }
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setLast((m) => ({ ...m, text: m.text || (err as Error).message, error: !m.text }));
    } finally {
      setBusy(false);
      abort.current = null;
    }
  }

  const empty = messages.length === 0;

  return (
    <div className="teki-glow-border w-full">
      <div className="teki-glow-inner teki-scan flex h-[30rem] flex-col overflow-clip">
        {/* Title bar */}
        <div className="flex items-center gap-2 border-b border-l-line px-4 py-3">
          <span className="relative flex h-2.5 w-2.5">
            <span className={`absolute inline-flex h-full w-full rounded-full ${enabled === false ? "" : "animate-ping"} bg-emerald-400/60`} />
            <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${enabled === false ? "bg-zinc-600" : "bg-emerald-400"}`} />
          </span>
          <span className="font-mono text-[11px] tracking-[0.2em] text-l-muted uppercase">Ask TEKI · live</span>
          <span className="flex-1" />
          {!empty && (
            <button
              type="button"
              onClick={() => {
                abort.current?.abort();
                setMessages([]);
                setBusy(false);
              }}
              className="rounded-md px-2 py-0.5 font-mono text-[10px] tracking-wider text-l-faint uppercase hover:bg-l-surface hover:text-l-fg"
            >
              Reset
            </button>
          )}
        </div>

        {/* Conversation */}
        <div ref={scroller} className="teki-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
          {empty && (
            // min-h-full (not h-full): centred when it fits, scrollable from the top when it doesn't (narrow phones).
            <div className="flex min-h-full flex-col justify-center">
              <div className="flex items-start gap-3">
                <TekiAvatar />
                <div className="text-sm leading-relaxed text-l-text">
                  Hi, I&apos;m TEKI. Ask me anything about how I work: connecting GitHub, teams and roles, projects, scope-of-work checks, or which AI models you can use.
                  <span className="teki-caret" aria-hidden />
                </div>
              </div>
              <div className="mt-5 flex flex-wrap gap-2 pl-10">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={!enabled}
                    onClick={() => void ask(s)}
                    className="rounded-full border border-brand-400/20 bg-brand-500/5 px-3 py-1.5 text-xs text-l-text transition hover:border-brand-300/50 hover:bg-brand-500/15 disabled:opacity-40"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-l-surface px-3.5 py-2 text-sm text-l-fg ring-1 ring-l-line-strong">
                {m.text}
              </div>
            ) : (
              <div key={i} className="flex items-start gap-3">
                <TekiAvatar />
                <div className={`min-w-0 flex-1 ${m.error ? "text-sm text-amber-500" : "prose-teki text-sm"}`}>
                  {m.text ? (
                    m.error ? (
                      m.text
                    ) : (
                      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ href, children }) => <a href={href} target={href?.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer">{children}</a> }}>
                        {m.text}
                      </ReactMarkdown>
                    )
                  ) : (
                    <span className="flex items-center gap-1.5 pt-1 text-l-faint">
                      <Dot delay="0ms" />
                      <Dot delay="150ms" />
                      <Dot delay="300ms" />
                    </span>
                  )}
                </div>
              </div>
            ),
          )}
        </div>

        {/* Input */}
        <form
          className="border-t border-l-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(text);
          }}
        >
          {enabled === false ? (
            <p className="px-1 py-2 text-xs text-l-faint">The live assistant is offline right now. Sign up to try TEKI with your own repositories.</p>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-l-line-strong bg-l-panel px-3 py-1.5 focus-within:border-brand-400/50 focus-within:shadow-[0_0_0_3px_rgb(2_119_189_/_0.07)]">
              <span className="font-mono text-xs text-l-accent">›</span>
              <input
                ref={input}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={1000}
                placeholder="Ask how TEKI works…"
                aria-label="Ask TEKI a question"
                className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-l-fg placeholder:text-l-dim outline-none"
              />
              <button
                type="submit"
                disabled={!text.trim() || busy || !enabled}
                aria-label="Send"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-600 text-white transition hover:bg-brand-500 disabled:opacity-40"
              >
                <Icon name="arrowUp" size={15} />
              </button>
            </div>
          )}
          <p className="mt-2 px-1 text-[10px] text-l-dim">Answers are about TEKI itself. Don&apos;t share passwords or secrets here.</p>
        </form>
      </div>
    </div>
  );
}

function TekiAvatar() {
  return <TekiMark size={28} decorative className="mt-0.5" />;
}

function Dot({ delay }: { delay: string }) {
  return <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand-400" style={{ animationDelay: delay }} />;
}
