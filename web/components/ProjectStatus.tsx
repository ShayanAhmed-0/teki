"use client";

import { useMemo, useState } from "react";
import { MODE_LABELS, STATUS_META, STATUS_ORDER, evidenceUrl, reportMarkdown, reportStats } from "@/lib/sows";
import type { RequirementReport, RequirementStatus, SowReport, SowRef } from "@/lib/types";
import { downloadFile } from "@/lib/download";
import ExportMenu from "./ExportMenu";
import { Markdown } from "./Messages";
import { Icon } from "./ui";

/** Project-status (or reuse-search) report for the SOW attached to a chat, updated live while TEKI works. */
export default function ProjectStatus({
  sow,
  report,
  busy,
  conversationId,
  onRun,
}: {
  sow: SowRef;
  report: SowReport | null;
  busy: boolean;
  /** The chat the report belongs to (needed to export it). */
  conversationId?: string | null;
  onRun: (rerun: boolean) => void;
}) {
  const [open, setOpen] = useState(true);
  const [filter, setFilter] = useState<RequirementStatus | "all">("all");
  const [copied, setCopied] = useState(false);
  const reuse = sow.mode === "reuse";
  const label = (s: RequirementStatus) => (reuse ? STATUS_META[s].reuseLabel : STATUS_META[s].label);
  const usable = report && report.sowId === sow.id && report.mode === sow.mode ? report : null;
  const stats = usable ? reportStats(usable) : null;

  const groups = useMemo(() => {
    if (!usable) return [];
    const bySection = new Map<string, RequirementReport[]>();
    for (const r of usable.requirements) {
      if (filter !== "all" && r.status !== filter) continue;
      const k = r.section || "Requirements";
      bySection.set(k, [...(bySection.get(k) ?? []), r]);
    }
    return [...bySection.entries()];
  }, [usable, filter]);

  return (
    <section className="rounded-2xl border border-brand-500/25 bg-brand-500/[0.04]">
      <header className="flex items-center gap-2 px-4 py-3">
        <button type="button" onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <Icon name={open ? "chevronDown" : "chevronRight"} size={14} className="shrink-0 text-zinc-500" />
          <Icon name={reuse ? "layers" : "chart"} size={15} className="shrink-0 text-brand-300" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-zinc-100">
              {MODE_LABELS[sow.mode].short}: {sow.title}
            </span>
            {stats && (
              <span className="block truncate text-[11px] text-zinc-500">
                {reuse
                  ? `${stats.total} requirements · ${stats.counts.implemented} already exist · ${stats.counts.partial} similar`
                  : `${stats.percent}% complete · ${stats.total} requirements`}
                {busy && " · updating…"}
              </span>
            )}
          </span>
        </button>
        {usable && usable.requirements.length > 0 && conversationId && !busy && (
          <ExportMenu
            title="Download the report"
            formats={["pdf", "xlsx", "docx", "csv"]}
            onPick={(f) => downloadFile(`/api/conversations/${conversationId}/report/export?format=${f}`, { fallbackName: `${sow.title}.${f}` })}
          />
        )}
        {usable && usable.requirements.length > 0 && (
          <button
            type="button"
            title="Copy report as Markdown"
            onClick={async () => {
              await navigator.clipboard.writeText(reportMarkdown(usable));
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
            className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <Icon name={copied ? "check" : "copy"} size={13} /> {copied ? "Copied" : "Copy"}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => onRun(Boolean(usable?.requirements.length))}
          className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50"
        >
          <Icon name={usable?.requirements.length ? "refresh" : "sparkle"} size={13} className={busy ? "animate-spin" : ""} />
          {busy ? "Analyzing…" : usable?.requirements.length ? "Re-run" : "Run analysis"}
        </button>
      </header>

      {open && (
        <div className="border-t border-brand-500/15 px-4 pt-3 pb-4">
          {!stats || stats.total === 0 ? (
            <p className="text-sm text-zinc-500">
              {busy ? "TEKI is reading the SOW and checking the code… requirements appear here as they're assessed." : MODE_LABELS[sow.mode].hint}
            </p>
          ) : (
            <>
              {!reuse && (
                <div className="mb-3">
                  <div className="mb-1 flex items-baseline justify-between">
                    <span className="text-2xl font-semibold text-zinc-100">{stats.percent}%</span>
                    <span className="text-[11px] text-zinc-500">implemented = 1 · partial = ½ · not verifiable excluded</span>
                  </div>
                </div>
              )}
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                {STATUS_ORDER.map((s) =>
                  stats.counts[s] ? (
                    <div key={s} className={STATUS_META[s].bar} style={{ width: `${(stats.counts[s] / stats.total) * 100}%` }} title={`${label(s)}: ${stats.counts[s]}`} />
                  ) : null,
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <FilterChip active={filter === "all"} onClick={() => setFilter("all")}>
                  All {stats.total}
                </FilterChip>
                {STATUS_ORDER.map((s) =>
                  stats.counts[s] ? (
                    <FilterChip key={s} active={filter === s} onClick={() => setFilter(filter === s ? "all" : s)}>
                      <span className={`h-2 w-2 rounded-full ${STATUS_META[s].dot}`} /> {label(s)} {stats.counts[s]}
                    </FilterChip>
                  ) : null,
                )}
              </div>

              {usable!.summary && (
                <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm">
                  <Markdown text={usable!.summary} />
                </div>
              )}

              <div className="teki-scroll mt-3 flex max-h-[28rem] flex-col gap-3 overflow-y-auto pr-1">
                {groups.map(([section, items]) => (
                  <div key={section}>
                    <div className="mb-1 text-[11px] font-medium tracking-wide text-zinc-500 uppercase">{section}</div>
                    <ul className="flex flex-col gap-1">
                      {items.map((r) => (
                        <RequirementRow key={r.id} r={r} label={label(r.status)} />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] ring-1 ${
        active ? "bg-zinc-100 text-zinc-900 ring-zinc-100" : "text-zinc-300 ring-zinc-700 hover:bg-zinc-800"
      }`}
    >
      {children}
    </button>
  );
}

function RequirementRow({ r, label }: { r: RequirementReport; label: string }) {
  const [open, setOpen] = useState(false);
  const meta = STATUS_META[r.status];
  const hasDetail = Boolean(r.description || r.notes || r.evidence.length || r.matches.length);
  const best = r.matches[0];
  return (
    <li className="rounded-lg border border-zinc-800/80 bg-zinc-950/30">
      <button type="button" onClick={() => hasDetail && setOpen(!open)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left">
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ${meta.badge}`}>{label}</span>
        <span className="shrink-0 font-mono text-[11px] text-zinc-500">{r.id}</span>
        <span className="min-w-0 flex-1 truncate text-sm text-zinc-200">{r.title}</span>
        {best && <span className="shrink-0 text-[11px] text-zinc-400">{best.similarity}% · {best.repo.split("/")[1]}</span>}
        {r.confidence && r.confidence !== "high" && <span className="shrink-0 text-[10px] text-zinc-500">{r.confidence} confidence</span>}
        {hasDetail && <Icon name={open ? "chevronDown" : "chevronRight"} size={13} className="shrink-0 text-zinc-500" />}
      </button>
      {open && (
        <div className="flex flex-col gap-2 border-t border-zinc-800/80 px-3 py-2 text-xs">
          {r.description && <p className="text-zinc-400">{r.description}</p>}
          {r.notes && <p className="whitespace-pre-wrap text-zinc-300">{r.notes}</p>}
          {r.evidence.length > 0 && (
            <ul className="flex flex-col gap-1">
              {r.evidence.map((e, i) => (
                <li key={i} className="flex min-w-0 items-center gap-1.5">
                  <Icon name="github" size={12} className="shrink-0 text-zinc-500" />
                  <a href={evidenceUrl(e)} target="_blank" rel="noopener noreferrer" className="truncate font-mono text-brand-300 hover:underline">
                    {e.repo.split("/")[1]}/{e.path}
                    {e.startLine ? `:${e.startLine}${e.endLine && e.endLine !== e.startLine ? `-${e.endLine}` : ""}` : ""}
                  </a>
                  {e.note && <span className="truncate text-zinc-500">{e.note}</span>}
                </li>
              ))}
            </ul>
          )}
          {r.matches.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <div className="text-[11px] font-medium text-zinc-500">Existing implementations</div>
              {r.matches.map((m, i) => (
                <div key={i} className="rounded-md bg-zinc-900/60 px-2 py-1.5">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className={m.similarity >= 70 ? "h-full bg-emerald-500" : m.similarity >= 40 ? "h-full bg-amber-400" : "h-full bg-zinc-500"}
                        style={{ width: `${m.similarity}%` }}
                      />
                    </div>
                    <span className="shrink-0 font-medium text-zinc-200">{m.similarity}%</span>
                    <a href={`https://github.com/${m.repo}`} target="_blank" rel="noopener noreferrer" className="truncate text-brand-300 hover:underline">
                      {m.repo}
                    </a>
                  </div>
                  <p className="mt-1 text-zinc-400">{m.summary}</p>
                  {m.evidence.map((e, j) => (
                    <a key={j} href={evidenceUrl(e)} target="_blank" rel="noopener noreferrer" className="mt-0.5 block truncate font-mono text-[11px] text-brand-300/80 hover:underline">
                      {e.path}
                      {e.startLine ? `:${e.startLine}` : ""}
                    </a>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </li>
  );
}
