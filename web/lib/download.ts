/**
 * Downloads generated files (PDF, Word, Excel, CSV) from the backend and saves them in the browser.
 * Uses fetch (not a plain link) so errors can be shown in the app instead of a raw error page.
 */
import { ApiError } from "./api";

export type ExportFormat = "pdf" | "docx" | "xlsx" | "csv" | "md";

export const FORMAT_LABELS: Record<ExportFormat, string> = {
  pdf: "PDF",
  docx: "Word (.docx)",
  xlsx: "Excel (.xlsx)",
  csv: "CSV",
  md: "Markdown",
};

function fileNameFrom(res: Response, fallback: string): string {
  const cd = res.headers.get("Content-Disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  if (star) {
    try {
      return decodeURIComponent(star[1]!);
    } catch {
      // fall through
    }
  }
  return /filename="([^"]+)"/i.exec(cd)?.[1] ?? fallback;
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** GET or POST a file endpoint and save the result. Throws ApiError with the server's message on failure. */
export async function downloadFile(path: string, init?: { body?: unknown; fallbackName?: string }): Promise<void> {
  const res = await fetch(path, init?.body !== undefined ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) } : undefined);
  if (!res.ok) {
    const msg = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
    throw new ApiError(msg ?? `Download failed (${res.status}).`, res.status);
  }
  save(await res.blob(), fileNameFrom(res, init?.fallbackName ?? "TEKI export"));
}

/** Markdown and/or tables to a file (answers, tables in answers). */
export function exportDocument(format: ExportFormat, input: { title: string; markdown?: string; tables?: { name?: string; header: string[]; rows: string[][] }[] }) {
  return downloadFile("/api/export", { body: { format, ...input }, fallbackName: `${input.title}.${format}` });
}

/** Plain-text cells of an HTML table (header row + body rows), for spreadsheet exports. */
export function readTable(table: HTMLTableElement): { header: string[]; rows: string[][] } {
  const cells = (row: HTMLTableRowElement) => [...row.cells].map((c) => (c.textContent ?? "").replace(/\s+/g, " ").trim());
  const head = table.tHead?.rows[0];
  const body = [...(table.tBodies[0]?.rows ?? [])];
  return head ? { header: cells(head), rows: body.map(cells) } : { header: body[0] ? cells(body[0]) : [], rows: body.slice(1).map(cells) };
}

/** CSV made in the browser (no server round trip) for a table on screen. */
export function saveTableCsv(t: { header: string[]; rows: string[][] }, name: string) {
  const esc = (v: string) => (/[",\r\n]/.test(v) || /^[=+\-@\t]/.test(v) ? `"${(/^[=+\-@\t]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"` : v);
  const text = [t.header, ...t.rows].map((r) => r.map(esc).join(",")).join("\r\n");
  save(new Blob([`﻿${text}\r\n`], { type: "text/csv;charset=utf-8" }), `${name}.csv`);
}
