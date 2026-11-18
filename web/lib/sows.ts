"use client";

/** Scope-of-work documents shared by the library, the composer picker and the status panel. */
import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { RequirementStatus, SowMode, SowReport, SowSummary } from "./types";

let list: SowSummary[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function useSows(): SowSummary[] | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      if (!list) void refreshSows();
      return () => listeners.delete(l);
    },
    () => list,
    () => null,
  );
}

export function refreshSows(): Promise<void> {
  loading ??= api
    .sows()
    .then((s) => {
      list = s;
      emit();
    })
    .catch((err) => console.warn("Loading SOW documents failed:", err))
    .finally(() => {
      loading = null;
    });
  return loading;
}

export function upsertSowLocal(s: SowSummary): void {
  list = [s, ...(list ?? []).filter((x) => x.id !== s.id)];
  emit();
}

export function removeSowLocal(id: string): void {
  list = (list ?? []).filter((x) => x.id !== id);
  emit();
}

export const MODE_LABELS: Record<SowMode, { short: string; long: string; hint: string }> = {
  coverage: {
    short: "Project status",
    long: "Check SOW against code",
    hint: "Match the SOW against the attached repositories: what's implemented, partial or missing.",
  },
  reuse: {
    short: "Reuse search",
    long: "Find in my GitHub",
    hint: "Search all your repositories for features from this SOW that already exist in another app.",
  },
};

export function analysisPrompt(mode: SowMode, title: string, repoCount: number): string {
  if (mode === "coverage") {
    return `Analyze the scope of work "${title}" against ${repoCount === 1 ? "the attached repository" : repoCount > 1 ? "the attached repositories" : "this project's code"}. Extract every requirement and deliverable, check the code for each one, and record its status (implemented / partial / missing / unclear) with evidence. Then give me the overall project status: percent complete, what's done, what's missing, and the main risks and next steps.`;
  }
  return `Analyze the scope of work "${title}" and search across all of my GitHub repositories for features that are already implemented in another app. For each requirement, record the best existing matches with a similarity score and where the code lives. Then summarize what can be reused, from which repositories, and what has to be built from scratch.`;
}

export const STATUS_META: Record<RequirementStatus, { label: string; reuseLabel: string; dot: string; badge: string; bar: string }> = {
  implemented: { label: "Implemented", reuseLabel: "Exists", dot: "bg-emerald-500", badge: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30", bar: "bg-emerald-500" },
  partial: { label: "Partial", reuseLabel: "Similar", dot: "bg-amber-400", badge: "bg-amber-400/15 text-amber-300 ring-amber-400/30", bar: "bg-amber-400" },
  missing: { label: "Missing", reuseLabel: "Not found", dot: "bg-red-500", badge: "bg-red-500/15 text-red-300 ring-red-500/30", bar: "bg-red-500" },
  unclear: { label: "Not verifiable", reuseLabel: "N/A", dot: "bg-zinc-500", badge: "bg-zinc-500/15 text-zinc-300 ring-zinc-500/30", bar: "bg-zinc-600" },
};

export const STATUS_ORDER: RequirementStatus[] = ["implemented", "partial", "missing", "unclear"];

export function reportStats(r: SowReport) {
  const counts: Record<RequirementStatus, number> = { implemented: 0, partial: 0, missing: 0, unclear: 0 };
  for (const q of r.requirements) counts[q.status]++;
  const scored = counts.implemented + counts.partial + counts.missing;
  const percent = scored ? Math.round(((counts.implemented + counts.partial * 0.5) / scored) * 100) : 0;
  return { counts, total: r.requirements.length, scored, percent };
}

export function evidenceUrl(e: { repo: string; path: string; startLine?: number; endLine?: number; url?: string }): string {
  if (e.url) return e.url;
  const lines = e.startLine ? `#L${e.startLine}${e.endLine && e.endLine !== e.startLine ? `-L${e.endLine}` : ""}` : "";
  return `https://github.com/${e.repo}/blob/HEAD/${e.path.split("/").map(encodeURIComponent).join("/")}${lines}`;
}

/** The report as Markdown, for copying into tickets, emails or status updates. */
export function reportMarkdown(r: SowReport): string {
  const { counts, percent, total } = reportStats(r);
  const reuse = r.mode === "reuse";
  const label = (s: RequirementStatus) => (reuse ? STATUS_META[s].reuseLabel : STATUS_META[s].label);
  const out: string[] = [
    `# ${reuse ? "Reuse search" : "Project status"}: ${r.sowTitle}`,
    "",
    reuse
      ? `${total} requirements · ${counts.implemented} already exist · ${counts.partial} similar · ${counts.missing} not found`
      : `**${percent}% complete** · ${total} requirements · ${counts.implemented} implemented · ${counts.partial} partial · ${counts.missing} missing · ${counts.unclear} not verifiable`,
    r.repos.length ? `Repositories: ${r.repos.join(", ")}` : "",
    "",
  ];
  if (r.summary) out.push(r.summary, "");
  for (const s of STATUS_ORDER) {
    const items = r.requirements.filter((q) => q.status === s);
    if (!items.length) continue;
    out.push(`## ${label(s)} (${items.length})`, "");
    for (const q of items) {
      out.push(`- **${q.id} ${q.title}**${q.section ? ` _(${q.section})_` : ""}${q.notes ? `: ${q.notes}` : ""}`);
      for (const e of q.evidence) out.push(`  - [${e.repo} ${e.path}${e.startLine ? `:${e.startLine}` : ""}](${evidenceUrl(e)})${e.note ? ` ${e.note}` : ""}`);
      for (const m of q.matches) out.push(`  - ${m.similarity}% match in **${m.repo}**: ${m.summary}`);
    }
    out.push("");
  }
  return out.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n").trim() + "\n";
}
