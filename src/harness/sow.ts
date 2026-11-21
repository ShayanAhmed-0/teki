/**
 * Scope-of-work (SOW) analysis: the agent reads a SOW, checks requirements against code, and records a
 * structured status report while it works. Two modes:
 *  - "coverage": match the SOW against the attached repositories (what's implemented / partial / missing).
 *  - "reuse":    search across all of the user's repositories for features that already exist elsewhere.
 */
import { z } from "zod";
import { toolFactory, type RepoTool, type ToolEvent } from "./tools.js";

export type SowMode = "coverage" | "reuse";
export type RequirementStatus = "implemented" | "partial" | "missing" | "unclear";

export interface RequirementEvidence {
  repo: string;
  path: string;
  startLine?: number;
  endLine?: number;
  url?: string;
  note?: string;
}

export interface RequirementMatch {
  repo: string;
  /** 0-100: how closely the existing code matches the requirement. */
  similarity: number;
  summary: string;
  evidence: RequirementEvidence[];
}

export interface RequirementReport {
  id: string;
  title: string;
  description?: string;
  section?: string;
  status: RequirementStatus;
  confidence?: "high" | "medium" | "low";
  notes?: string;
  evidence: RequirementEvidence[];
  matches: RequirementMatch[];
  updatedAt: string;
}

export interface SowReport {
  sowId: string;
  sowTitle: string;
  mode: SowMode;
  repos: string[];
  summary: string;
  requirements: RequirementReport[];
  updatedAt: string;
}

/** What the harness needs to run SOW tools during one turn. `report` is mutated in place. */
export interface SowContext {
  id: string;
  title: string;
  text: string;
  mode: SowMode;
  report: SowReport;
}

export type ReportEvent = { type: "report"; report: SowReport };

export function emptyReport(sow: { id: string; title: string }, mode: SowMode, repos: string[]): SowReport {
  return { sowId: sow.id, sowTitle: sow.title, mode, repos, summary: "", requirements: [], updatedAt: new Date().toISOString() };
}

const MAX_REQUIREMENTS = 300;
const SOW_PAGE_LINES = 400;

const evidenceSchema = z.object({
  repo: z.string().describe('Repository as "owner/name"'),
  path: z.string().describe("File path relative to the repo root"),
  startLine: z.number().int().min(1).optional(),
  endLine: z.number().int().min(1).optional(),
  url: z.string().optional().describe("GitHub link to the lines, built from the link pattern in tool result headers"),
  note: z.string().max(300).optional().describe("What this code shows, in a few words"),
});

function cleanEvidence(e: z.infer<typeof evidenceSchema>): RequirementEvidence {
  const url = e.url && /^https:\/\/github\.com\//.test(e.url) ? e.url : undefined;
  return { ...e, url };
}

export function sowSystemPrompt(ctx: SowContext, attached: string[]): string {
  const common = `

## Scope of work (SOW)
The user attached the scope-of-work document "${ctx.title}" (${ctx.text.split("\n").length} lines). Read it with read_sow.

Recording results:
- Extract every concrete deliverable/requirement from the SOW (features, integrations, non-functional requirements, deliverables). Give each a stable short id (R1, R2, ... or the SOW's own numbering) and keep the SOW's section/milestone in "section".
- Call record_requirement once per requirement as soon as you've assessed it (you can batch several requirements in one call). Recording again with the same id updates it.
- Back statuses with evidence (repo, path, line range, GitHub url). Never mark something implemented without having seen the code.
- Finish with set_report_summary: a short overall status (percent complete, what's done, what's missing, main risks/next steps), then give the user a concise written answer that matches the report.
- On follow-up questions, update the report with record_requirement if your assessment changes.${
    ctx.report.requirements.length === 0
      ? `
- The report is currently EMPTY (a new or re-run analysis). In this turn, read the SOW, re-check the code with your tools, and record every requirement with record_requirement, then call set_report_summary, even if an earlier answer in this chat already covered the same SOW. A written answer alone leaves the report empty.`
      : ""
  }`;

  if (ctx.mode === "coverage") {
    return `${common}

Mode: PROJECT STATUS. Compare the SOW against the repositories attached to this chat${attached.length ? ` (${attached.join(", ")})` : " (none attached yet: ask the user to attach the project's repositories, or use list_repositories to find the likely ones)"}.
Statuses: "implemented" (the requirement is fully present in code), "partial" (started or incomplete: say what's missing in notes), "missing" (no trace in the code after searching), "unclear" (the SOW item can't be verified from code, e.g. documentation, training, hosting). Search with several synonyms before marking something missing.`;
  }
  return `${common}

Mode: REUSE SEARCH. Find which SOW features already exist in ANY of the user's repositories, so they can be reused.
- Use search_all_repositories (searches across every accessible repository) and list_repositories to find candidates, then confirm with read_file.
- For each requirement, put candidate implementations in "matches" with a similarity score 0-100 (100 = same feature, drop-in reusable; 70+ = same feature with different details; 40-69 = related building blocks; below 40 don't record) and a one-line summary.
- Statuses here mean: "implemented" = a strong reusable match exists (similarity >= 70), "partial" = only related/similar code exists, "missing" = nothing comparable found, "unclear" = not a code feature.`;
}

/** SOW tools: read the document and record requirement statuses (cross-repo search lives in tools.ts). */
export function createSowTools(ctx: SowContext, emit: (e: ToolEvent | ReportEvent) => void): RepoTool[] {
  const define = toolFactory(emit);
  const changed = () => {
    ctx.report.updatedAt = new Date().toISOString();
    emit({ type: "report", report: structuredClone(ctx.report) });
  };
  const lines = ctx.text.split("\n");

  const tools: RepoTool[] = [
    define(
      "read_sow",
      `Read the attached scope-of-work document "${ctx.title}" with line numbers, in pages of up to ${SOW_PAGE_LINES} lines.`,
      z.object({
        startLine: z.number().int().min(1).optional().describe("First line to read (default 1)"),
        endLine: z.number().int().min(1).optional().describe("Last line to read (inclusive)"),
      }),
      async ({ startLine = 1, endLine }) => {
        const from = Math.min(startLine, lines.length);
        const to = Math.min(endLine ?? from + SOW_PAGE_LINES - 1, from + SOW_PAGE_LINES - 1, lines.length);
        const width = String(to).length;
        const body = lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(width)}  ${l}`).join("\n");
        const more = to < lines.length ? `\n[lines ${to + 1}-${lines.length} not shown: call read_sow with startLine=${to + 1}]` : "";
        return `SOW "${ctx.title}" lines ${from}-${to} of ${lines.length}\n${body}${more}`;
      },
    ),
    define(
      "record_requirement",
      "Record (or update) the status of one or more SOW requirements in the project status report shown to the user.",
      z.object({
        requirements: z
          .array(
            z.object({
              id: z.string().min(1).max(40).describe('Stable id, e.g. "R3" or the SOW numbering "4.2"'),
              title: z.string().min(1).max(200).describe("Short name of the requirement"),
              description: z.string().max(1000).optional().describe("What the SOW asks for, briefly"),
              section: z.string().max(120).optional().describe("SOW section / milestone / phase"),
              status: z.enum(["implemented", "partial", "missing", "unclear"]),
              confidence: z.enum(["high", "medium", "low"]).optional(),
              notes: z.string().max(1500).optional().describe("What's done, what's missing, caveats"),
              evidence: z.array(evidenceSchema).max(12).optional(),
              matches: z
                .array(
                  z.object({
                    repo: z.string(),
                    similarity: z.number().min(0).max(100),
                    summary: z.string().max(400),
                    evidence: z.array(evidenceSchema).max(6).optional(),
                  }),
                )
                .max(8)
                .optional()
                .describe("Reuse mode: existing implementations in other repositories"),
            }),
          )
          .min(1)
          .max(40),
      }),
      async ({ requirements }) => {
        const now = new Date().toISOString();
        for (const r of requirements) {
          const next: RequirementReport = {
            id: r.id.trim(),
            title: r.title.trim(),
            description: r.description,
            section: r.section,
            status: r.status,
            confidence: r.confidence,
            notes: r.notes,
            evidence: (r.evidence ?? []).map(cleanEvidence),
            matches: (r.matches ?? [])
              .map((m) => ({ repo: m.repo, similarity: Math.round(m.similarity), summary: m.summary, evidence: (m.evidence ?? []).map(cleanEvidence) }))
              .sort((a, b) => b.similarity - a.similarity),
            updatedAt: now,
          };
          const i = ctx.report.requirements.findIndex((x) => x.id.toLowerCase() === next.id.toLowerCase());
          if (i >= 0) ctx.report.requirements[i] = next;
          else if (ctx.report.requirements.length < MAX_REQUIREMENTS) ctx.report.requirements.push(next);
          else throw new Error(`The report is limited to ${MAX_REQUIREMENTS} requirements; group smaller items together.`);
        }
        changed();
        const s = statusCounts(ctx.report);
        return `Recorded ${requirements.length} requirement(s). Report now has ${ctx.report.requirements.length}: ${s.implemented} implemented, ${s.partial} partial, ${s.missing} missing, ${s.unclear} unclear.`;
      },
    ),
    define(
      "set_report_summary",
      "Set the overall project-status summary at the top of the report (Markdown, a few sentences or bullets).",
      z.object({ summary: z.string().min(1).max(4000) }),
      async ({ summary }) => {
        ctx.report.summary = summary.trim();
        changed();
        return "Summary saved.";
      },
    ),
  ];

  return tools;
}

export function statusCounts(report: SowReport): Record<RequirementStatus, number> {
  const c = { implemented: 0, partial: 0, missing: 0, unclear: 0 };
  for (const r of report.requirements) c[r.status]++;
  return c;
}
