"use client";

/**
 * Live chat store (outside React) so answers keep streaming while the user switches between chats,
 * and every view of a chat (message list, sidebar spinner) stays in sync.
 */
import { useSyncExternalStore } from "react";
import { ApiError, api, askStream } from "./api";
import type { AgentEvent, AssistantItem, Conversation, ConversationSummary, DisplayItem, ProviderSettings } from "./types";

export interface LiveChat {
  conversation: Conversation | null;
  items: DisplayItem[];
  busy: boolean;
  loading: boolean;
  error: string | null;
}

const EMPTY: LiveChat = { conversation: null, items: [], busy: false, loading: false, error: null };
const chats = new Map<string, LiveChat>();
const aborts = new Map<string, AbortController>();
let summaries: ConversationSummary[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
function set(id: string, patch: Partial<LiveChat> | ((c: LiveChat) => Partial<LiveChat>)) {
  const cur = chats.get(id) ?? EMPTY;
  chats.set(id, { ...cur, ...(typeof patch === "function" ? patch(cur) : patch) });
  emit();
}

export function useChat(id: string | null): LiveChat {
  return useSyncExternalStore(subscribe, () => (id ? (chats.get(id) ?? EMPTY) : EMPTY), () => EMPTY);
}

export function useSummaries(): ConversationSummary[] {
  return useSyncExternalStore(subscribe, () => summaries, () => summaries);
}

export function useBusyIds(): string[] {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => busyKey,
    () => "",
  );
  return snapshot ? snapshot.split(",") : [];
}
let busyKey = "";
function refreshBusyKey() {
  busyKey = [...chats.entries()].filter(([, c]) => c.busy).map(([id]) => id).join(",");
}
listeners.add(refreshBusyKey);

export async function refreshSummaries(): Promise<void> {
  try {
    summaries = await api.conversations();
    emit();
  } catch (err) {
    console.warn("Loading chat history failed:", err);
  }
}

export async function loadChat(id: string): Promise<void> {
  const cur = chats.get(id);
  if (cur?.busy) return; // live data is newer than the server copy
  set(id, { loading: !cur?.conversation, error: null });
  try {
    const c = await api.conversation(id);
    if (chats.get(id)?.busy) return;
    set(id, { conversation: c, items: c.display, loading: false });
  } catch (err) {
    set(id, { loading: false, error: (err as Error).message });
  }
}

/** Register a conversation the client just created. */
export function adoptChat(c: Conversation): void {
  set(c.id, { conversation: c, items: c.display, loading: false, error: null });
}

export function updateLocalConversation(c: Conversation): void {
  set(c.id, (cur) => ({ conversation: { ...c, display: cur.items } }));
  summaries = summaries.map((s) => (s.id === c.id ? { ...s, title: c.title, repos: c.repos, sow: c.sow, updatedAt: c.updatedAt } : s));
  emit();
}

export function removeChat(id: string): void {
  chats.delete(id);
  summaries = summaries.filter((s) => s.id !== id);
  emit();
}

export function stopChat(id: string): void {
  aborts.get(id)?.abort();
}

function applyEvent(t: AssistantItem, e: AgentEvent): AssistantItem {
  switch (e.type) {
    case "thinking": {
      const last = t.trace.at(-1);
      return last?.kind === "thinking"
        ? { ...t, trace: [...t.trace.slice(0, -1), { kind: "thinking", text: last.text + e.delta }] }
        : { ...t, trace: [...t.trace, { kind: "thinking", text: e.delta }] };
    }
    case "text":
      return { ...t, answer: t.answer + e.delta };
    case "text_reset":
      return { ...t, answer: e.answer };
    case "tool_call":
      return { ...t, trace: [...t.trace, { kind: "tool", tool: { id: e.id, name: e.name, input: e.input } }] };
    case "tool_result":
      return {
        ...t,
        trace: t.trace.map((x) =>
          x.kind === "tool" && x.tool.id === e.id ? { kind: "tool", tool: { ...x.tool, ok: e.ok, summary: e.summary } } : x,
        ),
      };
    case "notice":
      return { ...t, notices: [...t.notices, e.message] };
    case "report":
      return t; // handled on the conversation (see sendMessage)
    case "error":
      return { ...t, error: e.message };
    case "done":
      return { ...t, answer: t.answer.trimEnd(), done: { usage: e.usage, provider: e.provider, model: e.model } };
    default:
      return t;
  }
}

/** Send a question and stream the answer into the store. */
/** The question to re-ask when the chat's last answer failed with an error, else null. */
export function retryableText(items: DisplayItem[]): string | null {
  const [q, a] = items.slice(-2);
  return q?.role === "user" && a?.role === "assistant" && a.error && !a.pending ? q.text : null;
}

/** Re-asks the last question after its answer failed; the failed pair is replaced, not repeated. */
export function retryLastMessage(id: string, provider: ProviderSettings): Promise<void> {
  const text = retryableText(chats.get(id)?.items ?? []);
  return text == null ? Promise.resolve() : sendMessage(id, text, provider, true);
}

export async function sendMessage(id: string, text: string, provider: ProviderSettings, retry = false): Promise<void> {
  if (chats.get(id)?.busy) return;
  const at = new Date().toISOString();
  const assistantId = crypto.randomUUID();
  set(id, (c) => ({
    busy: true,
    error: null,
    items: [
      ...(retry && retryableText(c.items) === text ? c.items.slice(0, -2) : c.items),
      { role: "user", id: crypto.randomUUID(), text, at },
      { role: "assistant", id: assistantId, answer: "", trace: [], notices: [], at, pending: true },
    ],
  }));
  const update = (fn: (t: AssistantItem) => AssistantItem) =>
    set(id, (c) => ({ items: c.items.map((it) => (it.role === "assistant" && it.id === assistantId ? fn(it) : it)) }));

  const abort = new AbortController();
  aborts.set(id, abort);
  // Put this chat at the top of the history right away.
  const now = new Date().toISOString();
  summaries = summaries.map((s) => (s.id === id ? { ...s, updatedAt: now } : s)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  emit();

  try {
    for await (const e of askStream(id, text, provider, abort.signal, retry)) {
      if (e.type === "report") set(id, (c) => ({ conversation: c.conversation ? { ...c.conversation, report: e.report } : c.conversation }));
      else update((t) => applyEvent(t, e));
    }
  } catch (err) {
    if ((err as Error).name === "AbortError") update((t) => ({ ...t, notices: [...t.notices, "Stopped."] }));
    else if (err instanceof ApiError && err.status === 404) update((t) => ({ ...t, error: "This chat no longer exists on the server." }));
    else update((t) => ({ ...t, error: (err as Error).message }));
  } finally {
    update((t) => ({ ...t, pending: false }));
    aborts.delete(id);
    set(id, { busy: false });
    await refreshSummaries(); // picks up the auto-generated title
    const s = summaries.find((x) => x.id === id);
    if (s) set(id, (c) => ({ conversation: c.conversation ? { ...c.conversation, title: s.title } : c.conversation }));
  }
}
