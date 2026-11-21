import type { ResolvedProvider } from "./providers/presets.js";
import type { ReportEvent } from "./sow.js";
import type { RepoTool, ToolEvent } from "./tools.js";

export type Usage = { input: number; output: number; cacheRead: number };

export type AgentEvent =
  | { type: "thinking"; delta: string }
  | { type: "text"; delta: string }
  /** Replace the streamed answer so far (drops a looping reply before a retry). */
  | { type: "text_reset"; answer: string }
  | ToolEvent
  | ReportEvent
  | { type: "notice"; message: string }
  | { type: "done"; stopReason: string | null; usage: Usage; provider: string; model: string }
  | { type: "error"; message: string };

/** Provider-neutral record of the conversation (questions + final answers), used to carry context across provider switches. */
export interface TranscriptEntry {
  role: "user" | "assistant";
  text: string;
}

export interface TurnInput {
  provider: ResolvedProvider;
  system: string;
  tools: RepoTool[];
  /** Provider-native history from earlier turns with the same provider/model, or null to start from `transcript`. */
  nativeHistory: unknown[] | null;
  transcript: TranscriptEntry[];
  userText: string;
  emit: (e: AgentEvent) => void;
  signal?: AbortSignal;
  maxIterations: number;
  /** Make the first model step call a tool (where the provider supports forcing it). */
  requireTool?: boolean;
}

export interface TurnOutput {
  answer: string;
  nativeHistory: unknown[];
  stopReason: string | null;
  usage: Usage;
}

export type ProviderAdapter = (input: TurnInput) => Promise<TurnOutput>;
