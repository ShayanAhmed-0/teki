import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { ProviderAdapter } from "../types.js";

type Msg = Anthropic.Beta.BetaMessageParam;

// Feature gates by model family: older Claude models reject adaptive thinking / effort / fallbacks.
const ADAPTIVE_THINKING = /claude-(opus-(4-[6-9]|[5-9])|sonnet-(4-6|[5-9])|haiku-[5-9]|fable|mythos)/;
const SERVER_FALLBACK = /claude-(opus-[5-9]|sonnet-5-5|fable|mythos)/;

export const runAnthropicTurn: ProviderAdapter = async (input) => {
  const { provider, emit } = input;
  const client = new Anthropic({ apiKey: provider.apiKey });
  const modern = ADAPTIVE_THINKING.test(provider.model);
  const fallback = SERVER_FALLBACK.test(provider.model);
  // xhigh arrived with Opus 4.7; the 4.6 models accept up to "max" but not "xhigh".
  let effort = provider.effort ?? "high";
  if (effort === "xhigh" && /-4-6/.test(provider.model)) effort = "high";

  const history: Msg[] = input.nativeHistory
    ? (input.nativeHistory as Msg[])
    : input.transcript.map((t) => ({ role: t.role, content: t.text }));

  const runner = client.beta.messages.toolRunner(
    {
      model: provider.model,
      max_tokens: modern ? 64000 : 8192,
      system: [{ type: "text", text: input.system, cache_control: { type: "ephemeral" } }],
      ...(modern
        ? { thinking: { type: "adaptive", display: "summarized" } as const, output_config: { effort } }
        : {}),
      // On a policy refusal, re-run the request on the model's default fallback model.
      ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      cache_control: { type: "ephemeral" },
      tools: input.tools.map((tool) =>
        betaZodTool({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.schema,
          eager_input_streaming: true,
          run: async (args) => (await tool.execute(args)).output,
        }),
      ),
      messages: [...history, { role: "user", content: input.userText }],
      max_iterations: input.maxIterations,
      thread: false,
      stream: true,
    },
    { signal: input.signal },
  );

  let last: Anthropic.Beta.BetaMessage | null = null;
  const usage = { input: 0, output: 0, cacheRead: 0 };
  let answer = "";

  for await (const stream of runner) {
    stream.on("thinking", (delta) => emit({ type: "thinking", delta }));
    stream.on("text", (delta) => emit({ type: "text", delta }));
    const message = await stream.finalMessage();
    last = message;
    usage.input += message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0);
    usage.output += message.usage.output_tokens;
    usage.cacheRead += message.usage.cache_read_input_tokens ?? 0;

    const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    if (text) {
      answer += (answer ? "\n\n" : "") + text;
      emit({ type: "text", delta: "\n\n" });
    }
    if (message.content.some((b) => b.type === "fallback")) {
      emit({ type: "notice", message: `Answered by fallback model ${message.model}.` });
    }
    if (message.stop_reason === "refusal") {
      emit({ type: "notice", message: "The model declined this request." });
      break;
    }
    if (message.stop_reason === "max_tokens") {
      emit({ type: "notice", message: "Response hit the output limit and was cut off." });
      break;
    }
  }

  const nativeHistory: Msg[] = [...runner.params.messages];
  if (last && nativeHistory.at(-1)?.role !== "assistant") nativeHistory.push({ role: "assistant", content: last.content });
  // A turn cut off mid tool-call can't be continued; drop the dangling tool_use turn.
  if (last && last.stop_reason !== "end_turn" && last.content.some((b) => b.type === "tool_use")) nativeHistory.pop();

  return { answer, nativeHistory, stopReason: last?.stop_reason ?? null, usage };
};

export async function listAnthropicModels(apiKey?: string): Promise<string[]> {
  const client = new Anthropic({ apiKey });
  const ids: string[] = [];
  for await (const m of client.models.list({ limit: 100 })) ids.push(m.id);
  return ids;
}
