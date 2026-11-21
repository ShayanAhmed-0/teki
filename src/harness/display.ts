/** UI-facing record of a chat, built from the same events that are streamed to the browser. */
import type { AgentEvent, Usage } from "./types.js";

export interface ToolTrace {
  id: string;
  name: string;
  input: unknown;
  ok?: boolean;
  summary?: string;
}

export type TraceItem = { kind: "thinking"; text: string } | { kind: "tool"; tool: ToolTrace };

export interface UserItem {
  role: "user";
  id: string;
  text: string;
  at: string;
}

export interface AssistantItem {
  role: "assistant";
  id: string;
  answer: string;
  trace: TraceItem[];
  notices: string[];
  error?: string;
  done?: { usage: Usage; provider: string; model: string };
  at: string;
}

export type DisplayItem = UserItem | AssistantItem;

/** Pure reducer shared in spirit with the web client (web/lib/chat.ts). */
export function applyEvent(t: AssistantItem, e: AgentEvent): AssistantItem {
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
    case "error":
      return { ...t, error: e.message };
    case "done":
      return { ...t, answer: t.answer.trimEnd(), done: { usage: e.usage, provider: e.provider, model: e.model } };
    default:
      return t;
  }
}
