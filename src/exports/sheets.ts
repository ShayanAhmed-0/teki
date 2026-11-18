/**
 * Spreadsheet output: Excel workbooks (exceljs) and CSV. Tables from answers or the agent, and scope-of-work reports.
 */
import ExcelJS from "exceljs";
import type { SowReport } from "../harness/sow.js";
import { BRAND, STATUS_COLORS } from "./brand.js";
import type { PlainTable } from "./markdown.js";
import { evidenceLabel, evidenceUrl, reportStats, reportTitle, statusLabel, STATUS_ORDER } from "./report.js";

const argb = (hex: string) => `FF${hex.replace("#", "").toUpperCase()}`;

/** Excel sheet names: max 31 chars, no []:*?/\ and unique within the workbook. */
function sheetName(wanted: string | undefined, index: number, used: Set<string>): string {
  let base = (wanted || `Table ${index + 1}`).replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || `Table ${index + 1}`;
  let name = base;
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
  used.add(name.toLowerCase());
  return name;
}

/** Numbers and percentages typed as text become real numbers so they sort and sum in Excel. */
function cellValue(raw: string): string | number {
  const s = raw.trim();
  if (/^-?\d{1,15}(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function styleHeader(ws: ExcelJS.Worksheet, columns: number) {
  const row = ws.getRow(1);
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(BRAND.deepBlue) } };
  row.alignment = { vertical: "middle", wrapText: true };
  row.height = 20;
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns } };
}

function autoWidths(ws: ExcelJS.Worksheet, min = 8, max = 60) {
  ws.columns.forEach((col) => {
    let longest = min;
    col.eachCell?.({ includeEmpty: false }, (cell) => {
      const text = String(cell.value ?? "");
      const widest = Math.max(...text.split("\n").map((l) => l.length));
      longest = Math.max(longest, Math.min(widest + 2, max));
    });
    col.width = longest;
  });
}

function newWorkbook(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = "TEKI";
  wb.created = new Date();
  return wb;
}

/** One sheet per table. */
export async function tablesToXlsx(tables: PlainTable[]): Promise<Buffer> {
  const wb = newWorkbook();
  const used = new Set<string>();
  tables.forEach((t, i) => {
    const ws = wb.addWorksheet(sheetName(t.name, i, used));
    const cols = Math.max(t.header.length, ...t.rows.map((r) => r.length), 1);
    ws.addRow(Array.from({ length: cols }, (_, c) => t.header[c] ?? ""));
    for (const r of t.rows) ws.addRow(Array.from({ length: cols }, (_, c) => cellValue(r[c] ?? "")));
    styleHeader(ws, cols);
    ws.eachRow((row, n) => n > 1 && (row.alignment = { vertical: "top", wrapText: true }));
    autoWidths(ws);
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** CSV with a UTF-8 BOM so Excel opens accented characters correctly. */
export function tableToCsv(t: PlainTable): Buffer {
  const esc = (v: string) => (/[",\r\n]/.test(v) || /^[=+\-@\t]/.test(v) ? `"${(/^[=+\-@\t]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"` : v);
  const lines = [t.header, ...t.rows].map((r) => r.map((c) => esc(c ?? "")).join(","));
  return Buffer.from(`﻿${lines.join("\r\n")}\r\n`, "utf8");
}

/** The scope-of-work report: a Summary sheet and a Requirements sheet (filterable, colour-coded statuses). */
export async function reportToXlsx(r: SowReport): Promise<Buffer> {
  const reuse = r.mode === "reuse";
  const { counts, percent, total } = reportStats(r);
  const wb = newWorkbook();

  const summary = wb.addWorksheet("Summary");
  summary.addRow([reportTitle(r)]).font = { bold: true, size: 14, color: { argb: argb(BRAND.ink) } };
  summary.addRow([]);
  const facts: [string, string | number][] = [
    ["Repositories", r.repos.join(", ") || "None"],
    ["Updated", r.updatedAt.replace("T", " ").slice(0, 16)],
    ["Requirements", total],
    ...(reuse ? [] : [["Complete (%)", percent] as [string, number]]),
    ...STATUS_ORDER.map((s): [string, number] => [statusLabel(s, reuse), counts[s]]),
  ];
  for (const [k, v] of facts) {
    const row = summary.addRow([k, v]);
    row.getCell(1).font = { bold: true };
  }
  if (r.summary) {
    summary.addRow([]);
    summary.addRow(["Summary"]).font = { bold: true };
    const row = summary.addRow([r.summary]);
    summary.mergeCells(row.number, 1, row.number, 2);
    row.alignment = { wrapText: true, vertical: "top" };
    row.height = Math.min(400, 15 * Math.ceil(r.summary.length / 90) + 15 * (r.summary.match(/\n/g)?.length ?? 0));
  }
  summary.getColumn(1).width = 22;
  summary.getColumn(2).width = 90;

  const ws = wb.addWorksheet("Requirements");
  const header = ["ID", "Section", "Requirement", "Description", "Status", "Confidence", "Notes", ...(reuse ? ["Best matches"] : []), "Evidence", "Updated"];
  ws.addRow(header);
  for (const q of r.requirements) {
    const row = ws.addRow([
      q.id,
      q.section ?? "",
      q.title,
      q.description ?? "",
      statusLabel(q.status, reuse),
      q.confidence ?? "",
      q.notes ?? "",
      ...(reuse ? [q.matches.map((m) => `${m.repo} (${m.similarity}%): ${m.summary}`).join("\n")] : []),
      q.evidence.map((e) => `${evidenceLabel(e)}  ${evidenceUrl(e)}`).join("\n"),
      q.updatedAt.replace("T", " ").slice(0, 16),
    ]);
    row.alignment = { vertical: "top", wrapText: true };
    const status = row.getCell(5);
    const [fg, bg] = STATUS_COLORS[q.status];
    status.font = { bold: true, color: { argb: argb(fg) } };
    status.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb(bg) } };
  }
  styleHeader(ws, header.length);
  autoWidths(ws, 8, 70);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
