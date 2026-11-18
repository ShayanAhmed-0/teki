/**
 * Scope-of-work report helpers for exports. Mirrors web/lib/sows.ts (labels, % complete) so files match the app.
 */
import type { RequirementEvidence, RequirementReport, RequirementStatus, SowReport } from "../harness/sow.js";

export const STATUS_ORDER: RequirementStatus[] = ["implemented", "partial", "missing", "unclear"];

export function statusLabel(status: RequirementStatus, reuse: boolean): string {
  const labels: Record<RequirementStatus, [string, string]> = {
    implemented: ["Implemented", "Exists"],
    partial: ["Partial", "Similar"],
    missing: ["Missing", "Not found"],
    unclear: ["Not verifiable", "N/A"],
  };
  return labels[status][reuse ? 1 : 0];
}

export function reportStats(r: SowReport) {
  const counts: Record<RequirementStatus, number> = { implemented: 0, partial: 0, missing: 0, unclear: 0 };
  for (const q of r.requirements) counts[q.status]++;
  const scored = counts.implemented + counts.partial + counts.missing;
  const percent = scored ? Math.round(((counts.implemented + counts.partial * 0.5) / scored) * 100) : 0;
  return { counts, total: r.requirements.length, scored, percent };
}

export function evidenceUrl(e: RequirementEvidence): string {
  if (e.url) return e.url;
  const lines = e.startLine ? `#L${e.startLine}${e.endLine && e.endLine !== e.startLine ? `-L${e.endLine}` : ""}` : "";
  return `https://github.com/${e.repo}/blob/HEAD/${e.path.split("/").map(encodeURIComponent).join("/")}${lines}`;
}

export function evidenceLabel(e: RequirementEvidence): string {
  const lines = e.startLine ? `:${e.startLine}${e.endLine && e.endLine !== e.startLine ? `-${e.endLine}` : ""}` : "";
  return `${e.repo.split("/")[1] ?? e.repo}/${e.path}${lines}`;
}

/** Requirements grouped by SOW section, in report order. */
export function groupBySection(r: SowReport): [string, RequirementReport[]][] {
  const groups = new Map<string, RequirementReport[]>();
  for (const q of r.requirements) {
    const k = q.section || "Requirements";
    groups.set(k, [...(groups.get(k) ?? []), q]);
  }
  return [...groups.entries()];
}

export const reportTitle = (r: SowReport) => `${r.mode === "reuse" ? "Reuse search" : "Project status"}: ${r.sowTitle}`;

/** A safe file name stem from a title. */
export function fileStem(title: string): string {
  return (
    title
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "TEKI export"
  );
}
