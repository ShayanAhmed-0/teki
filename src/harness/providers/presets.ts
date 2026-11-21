/**
 * Supported LLM providers. "anthropic" uses the native Anthropic SDK; every other preset speaks the
 * OpenAI-compatible Chat Completions API (tools + streaming) through the OpenAI SDK with a base URL.
 * Model lists are fetched live from each provider's /models endpoint, so no model names are hardcoded
 * except TEKI's default for Anthropic.
 */
export type ProviderKind = "anthropic" | "openai-compatible";

export interface ProviderPreset {
  id: string;
  label: string;
  kind: ProviderKind;
  baseURL?: string;
  /** Whether the user must supply an API key (local servers don't need one). */
  needsKey: boolean;
  /** Request token usage in the stream (`stream_options.include_usage`); off where unsupported/unknown. */
  streamUsage?: boolean;
  /** Output token cap to request. Gemini otherwise stops at ~8k tokens (reasoning included) and reports a normal "stop", cutting long answers off. */
  maxTokens?: number;
  defaultModel?: string;
  keyUrl?: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  { id: "anthropic", label: "Anthropic (Claude)", kind: "anthropic", needsKey: true, defaultModel: "claude-opus-5-5", keyUrl: "https://console.anthropic.com/settings/keys" },
  { id: "openai", label: "OpenAI", kind: "openai-compatible", baseURL: "https://api.openai.com/v1", needsKey: true, streamUsage: true, keyUrl: "https://platform.openai.com/api-keys" },
  { id: "gemini", label: "Google Gemini", kind: "openai-compatible", baseURL: "https://generativelanguage.googleapis.com/v1beta/openai/", needsKey: true, streamUsage: true, maxTokens: 32768, keyUrl: "https://aistudio.google.com/apikey" },
  { id: "openrouter", label: "OpenRouter", kind: "openai-compatible", baseURL: "https://openrouter.ai/api/v1", needsKey: true, streamUsage: true, keyUrl: "https://openrouter.ai/keys" },
  { id: "groq", label: "Groq", kind: "openai-compatible", baseURL: "https://api.groq.com/openai/v1", needsKey: true, streamUsage: true, keyUrl: "https://console.groq.com/keys" },
  { id: "mistral", label: "Mistral", kind: "openai-compatible", baseURL: "https://api.mistral.ai/v1", needsKey: true, keyUrl: "https://console.mistral.ai/api-keys" },
  { id: "deepseek", label: "DeepSeek", kind: "openai-compatible", baseURL: "https://api.deepseek.com/v1", needsKey: true, streamUsage: true, keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "xai", label: "xAI (Grok)", kind: "openai-compatible", baseURL: "https://api.x.ai/v1", needsKey: true, streamUsage: true, keyUrl: "https://console.x.ai" },
  { id: "together", label: "Together AI", kind: "openai-compatible", baseURL: "https://api.together.xyz/v1", needsKey: true, streamUsage: true, keyUrl: "https://api.together.ai/settings/api-keys" },
  { id: "ollama", label: "Ollama (local)", kind: "openai-compatible", baseURL: "http://localhost:11434/v1", needsKey: false, streamUsage: true },
  { id: "lmstudio", label: "LM Studio (local)", kind: "openai-compatible", baseURL: "http://localhost:1234/v1", needsKey: false },
  { id: "custom", label: "Custom OpenAI-compatible endpoint", kind: "openai-compatible", needsKey: false },
];

/** What the client sends with each request. The key is used for that request only and never stored server-side. */
export interface ProviderSettings {
  preset: string;
  apiKey?: string;
  model: string;
  /** Only honoured for the "custom" preset. */
  baseURL?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface ResolvedProvider {
  preset: ProviderPreset;
  kind: ProviderKind;
  apiKey?: string;
  model: string;
  baseURL?: string;
  effort?: ProviderSettings["effort"];
}

export class ProviderConfigError extends Error {
  status = 400;
}

export function resolveProvider(settings: Partial<ProviderSettings> | undefined): ResolvedProvider {
  const preset = PROVIDER_PRESETS.find((p) => p.id === settings?.preset);
  if (!preset) throw new ProviderConfigError(`Unknown provider "${settings?.preset ?? ""}". Choose one in Settings.`);

  let baseURL = preset.baseURL;
  if (preset.id === "custom") {
    if (process.env.TEKI_ALLOW_CUSTOM_ENDPOINTS === "false") throw new ProviderConfigError("Custom endpoints are disabled on this server.");
    baseURL = settings?.baseURL?.trim();
    if (!baseURL || !/^https?:\/\/[^\s]+$/i.test(baseURL)) throw new ProviderConfigError("Custom provider needs a valid http(s) base URL.");
  }

  const model = (settings?.model ?? "").trim() || preset.defaultModel || "";
  if (!model) throw new ProviderConfigError(`Choose a model for ${preset.label}.`);

  // Key: from the user, else a server-side env default (handy for local dev / the CLI).
  const envKey =
    preset.kind === "anthropic" ? process.env.ANTHROPIC_API_KEY
    : preset.id === "openai" ? process.env.OPENAI_API_KEY
    : process.env[`${preset.id.toUpperCase()}_API_KEY`];
  const apiKey = settings?.apiKey?.trim() || envKey || undefined;
  if (preset.needsKey && !apiKey) throw new ProviderConfigError(`Enter your ${preset.label} API key in Settings.`);

  return { preset, kind: preset.kind, apiKey, model, baseURL, effort: settings?.effort };
}
