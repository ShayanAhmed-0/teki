"use client";

import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { Effort, ProviderPreset, ProviderSettings, ProvidersResponse, RepoRef } from "./types";

/**
 * User settings. Non-secret settings are saved on the TEKI server (~/.teki/settings.json) so they survive
 * reloads and browsers; API keys stay in this browser only (localStorage, or sessionStorage if not remembered).
 */
export interface PresetPrefs {
  model: string;
  baseURL: string;
  effort: Effort;
}

export interface AppSettings {
  provider: { preset: string; perPreset: Record<string, Partial<PresetPrefs>> };
  prefs: {
    /** Show the model's reasoning in the step trace. */
    showThinking: boolean;
    /** Keep the step trace expanded after an answer finishes. */
    expandTrace: boolean;
    /** Enter sends, Shift+Enter adds a newline (otherwise Ctrl/Cmd+Enter sends). */
    enterToSend: boolean;
  };
  /** Repos pre-attached to new chats (last used). */
  lastRepos: RepoRef[];
}

const DEFAULTS: AppSettings = {
  provider: { preset: "anthropic", perPreset: {} },
  prefs: { showThinking: true, expandTrace: false, enterToSend: true },
  lastRepos: [],
};

let state: AppSettings = DEFAULTS;
let providers: ProvidersResponse | null = null;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function emit() {
  for (const l of listeners) l();
}

function merge(raw: Record<string, unknown>): AppSettings {
  const r = raw as Partial<AppSettings>;
  return {
    provider: {
      preset: r.provider?.preset ?? DEFAULTS.provider.preset,
      perPreset: { ...r.provider?.perPreset },
    },
    prefs: { ...DEFAULTS.prefs, ...r.prefs },
    lastRepos: Array.isArray(r.lastRepos) ? r.lastRepos : [],
  };
}

/** Earlier versions kept provider prefs in localStorage; import them once. */
function legacyLocalSettings(): Partial<AppSettings> | null {
  try {
    const raw = localStorage.getItem("teki.settings");
    if (!raw) return null;
    const old = JSON.parse(raw) as { preset?: string; perPreset?: Record<string, Partial<PresetPrefs>> };
    localStorage.removeItem("teki.settings");
    return { provider: { preset: old.preset ?? DEFAULTS.provider.preset, perPreset: old.perPreset ?? {} } };
  } catch {
    return null;
  }
}

export async function initSettings(p: ProvidersResponse): Promise<void> {
  providers = p;
  const server = await api.getSettings().catch(() => ({}));
  const legacy = Object.keys(server).length === 0 ? legacyLocalSettings() : null;
  state = merge({ ...server, ...legacy });
  if (!p.presets.some((x) => x.id === state.provider.preset)) state.provider.preset = p.presets[0]!.id;
  if (legacy) scheduleSave();
  emit();
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api.putSettings(state as unknown as Record<string, unknown>).catch((err) => console.warn("Saving settings failed:", err));
  }, 400);
}

/** Save pending changes now (e.g. before a full page reload). */
export async function flushSettings(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  await api.putSettings(state as unknown as Record<string, unknown>).catch((err) => console.warn("Saving settings failed:", err));
}

export function updateSettings(fn: (s: AppSettings) => AppSettings): void {
  state = fn(state);
  emit();
  scheduleSave();
}

export function getSettings(): AppSettings {
  return state;
}

export function useSettings(): AppSettings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => DEFAULTS,
  );
}

export function getProviders(): ProvidersResponse {
  if (!providers) throw new Error("settings not initialised");
  return providers;
}

export function visiblePresets(): ProviderPreset[] {
  const p = getProviders();
  return p.presets.filter((x) => x.id !== "custom" || p.allowCustomEndpoints);
}

// ---------- API keys (browser only) ----------

/** Keys are namespaced per TEKI user so people sharing a browser never see each other's keys. */
let keyOwner = "anon";
export function setKeyOwner(userId: string): void {
  keyOwner = userId;
  // Adopt keys saved before accounts existed (un-namespaced) for the first user who signs in on this browser.
  for (const store of [localStorage, sessionStorage]) {
    for (const k of Object.keys(store)) {
      const m = /^teki\.key\.([a-z0-9-]+)$/.exec(k);
      if (m && store.getItem(`teki.key.${userId}.${m[1]}`) === null) store.setItem(`teki.key.${userId}.${m[1]}`, store.getItem(k)!);
      if (m) store.removeItem(k);
    }
  }
}
const keyName = (presetId: string) => `teki.key.${keyOwner}.${presetId}`;

export function loadKey(presetId: string): { key: string; remembered: boolean } {
  const remembered = localStorage.getItem(keyName(presetId));
  if (remembered !== null) return { key: remembered, remembered: true };
  const session = sessionStorage.getItem(keyName(presetId));
  // New keys are remembered by default; an existing session-only key keeps its choice.
  return { key: session ?? "", remembered: session === null };
}

export function saveKey(presetId: string, key: string, remember: boolean): void {
  localStorage.removeItem(keyName(presetId));
  sessionStorage.removeItem(keyName(presetId));
  if (key) (remember ? localStorage : sessionStorage).setItem(keyName(presetId), key);
  emit(); // key presence affects readiness
}

// ---------- Derived ----------

export function presetPrefs(s: AppSettings, preset: ProviderPreset): PresetPrefs {
  const p = s.provider.perPreset[preset.id] ?? {};
  return { model: p.model || preset.defaultModel || "", baseURL: p.baseURL ?? "", effort: p.effort ?? "high" };
}

/** The provider settings sent with each request, plus what's missing (if anything). */
export function activeProvider(s: AppSettings): { settings: ProviderSettings; preset: ProviderPreset; problem: string | null } {
  const presets = visiblePresets();
  const preset = presets.find((x) => x.id === s.provider.preset) ?? presets[0]!;
  const prefs = presetPrefs(s, preset);
  const { key } = loadKey(preset.id);
  const settings: ProviderSettings = {
    preset: preset.id,
    apiKey: key || undefined,
    model: prefs.model,
    baseURL: preset.id === "custom" ? prefs.baseURL : undefined,
    effort: preset.kind === "anthropic" ? prefs.effort : undefined,
  };
  let problem: string | null = null;
  if (preset.id === "custom" && !prefs.baseURL) problem = "Set the base URL for your custom endpoint in Settings.";
  else if (preset.needsKey && !key && !getProviders().serverKeys.includes(preset.id)) problem = `Add your ${preset.label} API key in Settings.`;
  else if (!prefs.model) problem = "Choose a model in Settings.";
  return { settings, preset, problem };
}
