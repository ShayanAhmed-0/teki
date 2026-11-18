/**
 * One entry point for every downloadable file TEKI makes: answers/chats/agent documents (Markdown in, PDF/Word/Excel/
 * CSV out) and scope-of-work reports.
 */
import type { SowReport } from "../harness/sow.js";
import { extractTables, parseMarkdown, type PlainTable } from "./markdown.js";
import { markdownToPdf, reportToPdf } from "./pdf.js";
import { evidenceLabel, evidenceUrl, fileStem, reportStats, reportTitle, statusLabel } from "./report.js";
import { reportToXlsx, tablesToXlsx, tableToCsv } from "./sheets.js";
import { markdownToDocx, reportToDocx } from "./word.js";

export { fileStem } from "./report.js";
export type { PlainTable } from "./markdown.js";

export const DOC_FORMATS = ["pdf", "docx", "xlsx", "csv", "md"] as const;
export type DocFormat = (typeof DOC_FORMATS)[number];

export const MIME: Record<DocFormat, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv; charset=utf-8",
  md: "text/markdown; charset=utf-8",
};

export interface RenderedFile {
  buffer: Buffer;
  mimeType: string;
  ext: DocFormat;
}

/** Bad input for an export (shown to the user / the model as is). */
export class ExportError extends Error {}

export const MAX_MARKDOWN = 400_000;
const MAX_ROWS = 50_000;
const MAX_TABLES = 50;

function cleanTables(input: unknown): PlainTable[] {
  if (!Array.isArray(input)) throw new ExportError("tables must be a list.");
  if (input.length > MAX_TABLES) throw new ExportError(`At most ${MAX_TABLES} tables per file.`);
  return input.map((t: Partial<PlainTable>) => {
    const header = Array.isArray(t?.header) ? t.header.map((c) => String(c ?? "")) : [];
    const rows = Array.isArray(t?.rows) ? t.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")) : [])) : [];
    if (rows.length > MAX_ROWS) throw new ExportError(`A table can have at most ${MAX_ROWS.toLocaleString()} rows.`);
    return { name: t?.name ? String(t.name).slice(0, 80) : undefined, header, rows };
  });
}

function tablesToMarkdown(tables: PlainTable[]): string {
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  return tables
    .map((t) => [t.name ? `## ${t.name}\n` : "", `| ${t.header.map(cell).join(" | ")} |`, `| ${t.header.map(() => "---").join(" | ")} |`, ...t.rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n"))
    .join("\n\n");
}

/**
 * Render a document. PDF/Word/Markdown use `markdown` (or tables turned into Markdown); Excel/CSV use `tables`, or the
 * tables found in `markdown`.
 */
export async function renderDocument(format: DocFormat, input: { title: string; subtitle?: string; markdown?: string; tables?: unknown }): Promise<RenderedFile> {
  const title = input.title.trim().slice(0, 160) || "TEKI export";
  const markdown = typeof input.markdown === "string" ? input.markdown : undefined;
  if (markdown && markdown.length > MAX_MARKDOWN) throw new ExportError("That document is too long to export.");
  const tables = input.tables !== undefined ? cleanTables(input.tables) : undefined;

  if (format === "xlsx" || format === "csv") {
    const found = tables ?? (markdown ? extractTables(parseMarkdown(markdown)) : []);
    if (!found.length) throw new ExportError("There's no table to put in a spreadsheet. Spreadsheets are made from tables.");
    if (format === "csv") return { buffer: tableToCsv(found[0]!), mimeType: MIME.csv, ext: "csv" };
    return { buffer: await tablesToXlsx(found), mimeType: MIME.xlsx, ext: "xlsx" };
  }

  const body = markdown ?? (tables ? tablesToMarkdown(tables) : "");
  if (!body.trim()) throw new ExportError("There's nothing to export yet.");
  if (format === "md") return { buffer: Buffer.from(`# ${title}\n\n${body}\n`, "utf8"), mimeType: MIME.md, ext: "md" };
  if (format === "docx") return { buffer: await markdownToDocx({ title, subtitle: input.subtitle, markdown: body }), mimeType: MIME.docx, ext: "docx" };
  return { buffer: await markdownToPdf({ title, subtitle: input.subtitle, markdown: body }), mimeType: MIME.pdf, ext: "pdf" };
}

/** The scope-of-work report as PDF, Word, Excel or CSV. */
export async function renderReport(format: DocFormat, r: SowReport): Promise<RenderedFile> {
  if (!r.requirements.length) throw new ExportError("The report is empty. Run the analysis first.");
  switch (format) {
    case "pdf":
      return { buffer: await reportToPdf(r), mimeType: MIME.pdf, ext: "pdf" };
    case "docx":
      return { buffer: await reportToDocx(r), mimeType: MIME.docx, ext: "docx" };
    case "xlsx":
      return { buffer: await reportToXlsx(r), mimeType: MIME.xlsx, ext: "xlsx" };
    case "csv": {
      const reuse = r.mode === "reuse";
      return {
        buffer: tableToCsv({
          header: ["ID", "Section", "Requirement", "Status", "Confidence", "Notes", "Evidence"],
          rows: r.requirements.map((q) => [
            q.id,
            q.section ?? "",
            q.title,
            statusLabel(q.status, reuse),
            q.confidence ?? "",
            q.notes ?? "",
            q.evidence.map((e) => `${evidenceLabel(e)} ${evidenceUrl(e)}`).join("; "),
          ]),
        }),
        mimeType: MIME.csv,
        ext: "csv",
      };
    }
    case "md": {
      const { percent, total } = reportStats(r);
      const lines = [`# ${reportTitle(r)}`, "", `${percent}% complete · ${total} requirements`, "", r.summary, ""];
      for (const q of r.requirements) lines.push(`- **${q.id} ${q.title}**: ${statusLabel(q.status, r.mode === "reuse")}${q.notes ? `. ${q.notes}` : ""}`);
      return { buffer: Buffer.from(lines.join("\n"), "utf8"), mimeType: MIME.md, ext: "md" };
    }
  }
}

/** `Content-Disposition` value for a download. */
export function attachment(stem: string, ext: string): string {
  const name = `${fileStem(stem)}.${ext}`;
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
