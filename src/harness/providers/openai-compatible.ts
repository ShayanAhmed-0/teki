import OpenAI from "openai";
import type { ResolvedProvider } from "./presets.js";
import { toolJsonSchema } from "../tools.js";
import type { ProviderAdapter } from "../types.js";

type Msg = OpenAI.Chat.Completions.ChatCompletionMessageParam;

function makeClient(p: Pick<ResolvedProvider, "apiKey" | "baseURL">): OpenAI {
  // Local servers (Ollama, LM Studio) ignore the key, but the SDK requires a non-empty one.
  return new OpenAI({ apiKey: p.apiKey || "not-needed", baseURL: p.baseURL });
}

/**
 * Tool-use loop over the OpenAI-compatible Chat Completions API (OpenAI, Gemini, OpenRouter, Groq,
 * Mistral, DeepSeek, xAI, Together, Ollama, LM Studio, custom endpoints).
 */
export const runOpenAICompatibleTurn: ProviderAdapter = async (input) => {
  const { provider, emit } = input;
  const client = makeClient(provider);
  const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = input.tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: toolJsonSchema(t) },
  }));
  const byName = new Map(input.tools.map((t) => [t.name, t]));

  const history: Msg[] = input.nativeHistory
    ? (input.nativeHistory as Msg[])
    : input.transcript.map((t) => ({ role: t.role, content: t.text }));
  const messages: Msg[] = [...history, { role: "user", content: input.userText }];
  const usage = { input: 0, output: 0, cacheRead: 0 };
  let answer = "";
  let stopReason: string | null = null;

  for (let iteration = 0; iteration < input.maxIterations; iteration++) {
    let content = "";
    // Reasoning text, keyed by the field name the provider used, so it can be echoed back verbatim
    // (DeepSeek requires `reasoning_content` to be returned during a tool loop; OpenRouter accepts `reasoning`).
    let reasoningByField: Record<string, string> = {};
    type Call = { id: string; name: string; args: string; extra?: Record<string, unknown> };
    let calls: Call[] = [];

    // Small models (e.g. Gemini flash-lite) sometimes fall into a loop, repeating one syllable for hundreds
    // of tokens. Spot it while streaming, throw the garbage away (client included) and ask again, cooler.
    for (let attempt = 0; ; attempt++) {
      content = "";
      reasoningByField = {};
      calls = [];
      const callByIndex = new Map<number, Call>();
      stopReason = null;
      const local = new AbortController();
      const onAbort = () => local.abort();
      input.signal?.addEventListener("abort", onAbort);
      let looped = false;
      try {
        const stream = await client.chat.completions.create(
          {
            model: provider.model,
            messages: [{ role: "system", content: input.system }, ...messages],
            tools,
            ...(iteration === 0 && input.requireTool && tools.length ? { tool_choice: "required" as const } : {}),
            stream: true,
            ...(attempt > 0 ? { temperature: 0.3 } : {}),
            ...(provider.preset.maxTokens ? { max_tokens: provider.preset.maxTokens } : {}),
            ...(provider.preset.streamUsage ? { stream_options: { include_usage: true } } : {}),
          },
          { signal: local.signal },
        );
        for await (const chunk of stream) {
          if (chunk.usage) {
            usage.input += chunk.usage.prompt_tokens ?? 0;
            usage.output += chunk.usage.completion_tokens ?? 0;
            usage.cacheRead += chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
          }
          const choice = chunk.choices?.[0];
          if (!choice) continue;
          const delta = choice.delta as typeof choice.delta & Record<string, unknown>;
          for (const field of ["reasoning_content", "reasoning"] as const) {
            const r = delta[field];
            if (typeof r === "string" && r) {
              reasoningByField[field] = (reasoningByField[field] ?? "") + r;
              emit({ type: "thinking", delta: r });
            }
          }
          if (delta.content) {
            content += delta.content;
            emit({ type: "text", delta: delta.content });
            if (attempt < 2 && isLooping(content)) {
              looped = true;
              local.abort();
              break;
            }
          }
          for (const tc of delta.tool_calls ?? []) {
            const tcx = tc as typeof tc & { extra_content?: Record<string, unknown> };
            let entry = tc.index != null ? callByIndex.get(tc.index) : undefined;
            // Some providers repeat an index (or omit it) for distinct parallel calls: a new id means a new call.
            if (!entry || (tc.id && entry.id && tc.id !== entry.id)) {
              entry = { id: "", name: "", args: "" };
              calls.push(entry);
              if (tc.index != null) callByIndex.set(tc.index, entry);
            }
            if (tc.id) entry.id = tc.id;
            if (tc.function?.name) entry.name += tc.function.name;
            if (tc.function?.arguments) entry.args += tc.function.arguments;
            // Gemini attaches thought signatures here and requires them back on the next request.
            if (tcx.extra_content) entry.extra = { ...entry.extra, ...tcx.extra_content };
          }
          if (choice.finish_reason) stopReason = choice.finish_reason;
        }
      } catch (err) {
        if (!looped) throw err;
      } finally {
        input.signal?.removeEventListener("abort", onAbort);
      }
      if (!looped) break;
      console.warn(`[agent] ${provider.model} looped (${content.length} chars); retrying (attempt ${attempt + 2})`);
      emit({ type: "text_reset", answer: answer ? answer + "\n\n" : "" });
    }

    const toolCalls = calls.filter((c) => c.name).map((c) => ({ ...c, id: c.id || makeCallId() }));

    if (content) {
      answer += (answer ? "\n\n" : "") + content;
      emit({ type: "text", delta: "\n\n" });
    }
    messages.push({
      role: "assistant",
      content: content || (toolCalls.length ? null : "(empty response)"),
      ...reasoningByField,
      ...(toolCalls.length
        ? {
            tool_calls: toolCalls.map((c) => ({
              id: c.id,
              type: "function" as const,
              function: { name: c.name, arguments: c.args || "{}" },
              ...(c.extra ? { extra_content: c.extra } : {}),
            })),
          }
        : {}),
    } as Msg);

    if (toolCalls.length === 0) {
      if (stopReason === "length") emit({ type: "notice", message: "The answer hit the model's output limit and may be cut off." });
      break;
    }
    if (stopReason === "length") {
      // Tool arguments may be truncated; don't run them.
      messages.pop();
      emit({ type: "notice", message: "Response hit the output limit and was cut off." });
      break;
    }

    // Run this turn's tool calls in parallel; results go back in the model's order.
    const results = await Promise.all(
      toolCalls.map(async (c) => {
        const tool = byName.get(c.name);
        if (!tool) return `Error: unknown tool "${c.name}".`;
        let args: unknown;
        try {
          args = c.args.trim() ? JSON.parse(c.args) : {};
        } catch {
          return `Error: tool arguments were not valid JSON: ${c.args.slice(0, 200)}`;
        }
        return (await tool.execute(args)).output;
      }),
    );
    toolCalls.forEach((c, i) => messages.push({ role: "tool", tool_call_id: c.id, content: results[i]! }));

    if (iteration === input.maxIterations - 1) {
      emit({ type: "notice", message: `Stopped after ${input.maxIterations} tool rounds.` });
    }
  }

  // Never persist a trailing assistant tool-call turn without its results.
  const lastMsg = messages.at(-1);
  if (lastMsg?.role === "tool") messages.push({ role: "assistant", content: answer || "(stopped before finishing)" });

  return { answer, nativeHistory: messages, stopReason, usage };
};

/** 9 alphanumeric chars: the strictest tool-call id format among providers (Mistral). */
function makeCallId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let id = "";
  for (let i = 0; i < 9; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

export async function listOpenAICompatibleModels(p: Pick<ResolvedProvider, "apiKey" | "baseURL">): Promise<string[]> {
  const client = makeClient(p);
  const ids: string[] = [];
  for await (const m of client.models.list()) ids.push(m.id.replace(/^models\//, ""));
  return ids.sort();
}

/**
 * True when the tail of the text is one short unit (with letters) repeated over and over, e.g.
 * "ốngốngống…". Unit must contain a letter so markdown rules ("-----", "|---|---|") never trip it.
 */
export function isLooping(text: string): boolean {
  const WINDOW = 400;
  if (text.length < WINDOW) return false;
  const tail = text.slice(-WINDOW);
  for (let p = 1; p <= 40; p++) {
    let periodic = true;
    for (let i = p; i < WINDOW; i++) {
      if (tail.charCodeAt(i) !== tail.charCodeAt(i - p)) {
        periodic = false;
        break;
      }
    }
    if (periodic) return /\p{L}/u.test(tail.slice(0, p));
  }
  return false;
}
