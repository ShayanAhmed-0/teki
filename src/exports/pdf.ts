/**
 * PDF output (pdfmake): Markdown documents and scope-of-work reports, on TEKI-branded A4 pages.
 * Text is set in Roboto (bundled with pdfmake, wide Unicode coverage); code in Courier. No remote URLs are ever fetched.
 */
import { createRequire } from "node:module";
import type { Content, CustomTableLayout, TableCell } from "pdfmake";
import type { SowReport } from "../harness/sow.js";
import { BRAND, STATUS_COLORS, wordmarkSvg } from "./brand.js";
import { parseMarkdown, type Block, type Inline } from "./markdown.js";
import { evidenceLabel, evidenceUrl, groupBySection, reportStats, reportTitle, statusLabel, STATUS_ORDER } from "./report.js";

const require = createRequire(import.meta.url);
type PdfMake = typeof import("pdfmake");
type TDocumentDefinitions = Parameters<PdfMake["createPdf"]>[0];
let pdfmake: PdfMake | null = null;

const ROBOTO = require("pdfmake/fonts/Roboto") as { Roboto: Record<string, string> };
const FONT_DIR = ROBOTO.Roboto.normal!.replace(/[\\/][^\\/]+$/, "");

function engine(): PdfMake {
  if (pdfmake) return pdfmake;
  const pm = require("pdfmake") as PdfMake & { setLocalAccessPolicy?: (fn: (path: string) => boolean) => void };
  pm.addFonts(ROBOTO);
  pm.addFonts(require("pdfmake/standard-fonts/Courier"));
  // Content can come from the model: never let a document fetch a URL or read a file other than the bundled fonts.
  pm.setUrlAccessPolicy(() => false);
  // (The built-in Courier faces are requested by name, e.g. "Courier-Bold".)
  pm.setLocalAccessPolicy?.((p) => p.startsWith(FONT_DIR) || /^Courier(-Bold|-Oblique|-BoldOblique)?$/.test(p));
  pdfmake = pm;
  return pm;
}

// ---- Characters the fonts can't draw ----
// Roboto (as bundled) has no arrows, ticks or CJK; Courier only has the Windows-1252 set. Without this they print
// as empty boxes, so swap common symbols for plain equivalents and anything else for "?".
const SUBSTITUTES: Record<string, string> = {
  "→": "->", "←": "<-", "↔": "<->", "⇒": "=>", "⇐": "<=", "↑": "^", "↓": "v",
  "✓": "(yes)", "✔": "(yes)", "✅": "(yes)", "✗": "(no)", "✘": "(no)", "❌": "(no)",
  "⚠": "(!)", "⚠️": "(!)", "★": "*", "☆": "*", "≈": "~", "≠": "!=", "…": "...",
};
const fontkit = require("fontkit") as { openSync(path: string): { hasGlyphForCodePoint(cp: number): boolean } };
let roboto: { hasGlyphForCodePoint(cp: number): boolean } | null = null;
const CP1252_EXTRA = new Set([..."€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ"].map((c) => c.codePointAt(0)!));

function printable(text: string, mono: boolean): string {
  roboto ??= fontkit.openSync(ROBOTO.Roboto.normal!);
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0xfe0f || cp === 0x200d) continue; // emoji variation selectors / joiners
    const ok = mono ? cp < 0x80 || (cp >= 0xa0 && cp <= 0xff) || CP1252_EXTRA.has(cp) || ch === "\n" : ch === "\n" || roboto.hasGlyphForCodePoint(cp);
    out += ok ? ch : (SUBSTITUTES[ch] ?? "?");
  }
  return out;
}

const PAGE_WIDTH = 595.28 - 48 * 2; // A4 minus side margins

const thinLines: CustomTableLayout = {
  hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0.6 : 0.4),
  vLineWidth: () => 0,
  hLineColor: () => BRAND.line,
  paddingLeft: () => 6,
  paddingRight: () => 6,
  paddingTop: () => 4,
  paddingBottom: () => 4,
};

function runs(inline: Inline[]): Content[] {
  return inline.map((i) => ({
    text: printable(i.text, Boolean(i.code)),
    bold: i.bold,
    italics: i.italic,
    decoration: i.strike ? "lineThrough" : i.link ? "underline" : undefined,
    ...(i.code ? { font: "Courier", fontSize: 8.6, background: "#eef2f6", color: "#1e293b" } : {}),
    ...(i.link ? { link: i.link, color: BRAND.link } : {}),
  }));
}

function blockToPdf(b: Block): Content {
  switch (b.kind) {
    case "heading":
      return { text: runs(b.inline), style: `h${Math.min(b.level, 3)}` };
    case "paragraph":
      return { text: runs(b.inline), style: "p" };
    case "list": {
      const items = b.items.map((item) => (item.length === 1 && item[0]!.kind === "paragraph" ? { text: runs(item[0]!.inline) } : { stack: item.map(blockToPdf) }));
      return b.ordered ? { ol: items, start: b.start, style: "list" } : { ul: items, style: "list" };
    }
    case "code":
      return {
        table: { widths: ["*"], body: [[{ text: printable(b.text.replace(/\t/g, "  "), true), font: "Courier", fontSize: 8.4, color: "#1e293b", preserveLeadingSpaces: true }]] },
        layout: { fillColor: () => BRAND.soft, hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 9, paddingRight: () => 9, paddingTop: () => 7, paddingBottom: () => 7 },
        margin: [0, 2, 0, 10],
      };
    case "table": {
      const cols = Math.max(b.header.length, ...b.rows.map((r) => r.length), 1);
      const pad = (cells: Inline[][]) => Array.from({ length: cols }, (_, i) => cells[i] ?? []);
      const body: TableCell[][] = [
        pad(b.header).map((c) => ({ text: runs(c), bold: true, fillColor: "#f1f5f9", color: BRAND.ink })),
        ...b.rows.map((r) => pad(r).map((c) => ({ text: runs(c) }))),
      ];
      return { table: { headerRows: 1, widths: Array(cols).fill("*"), body }, layout: thinLines, fontSize: 9, margin: [0, 2, 0, 12] };
    }
    case "quote":
      return {
        table: { widths: ["*"], body: [[{ stack: b.blocks.map(blockToPdf), color: BRAND.muted, italics: true }]] },
        layout: { hLineWidth: () => 0, vLineWidth: (i) => (i === 0 ? 2 : 0), vLineColor: () => BRAND.line, paddingLeft: () => 10, paddingTop: () => 0, paddingBottom: () => 0 },
        margin: [0, 0, 0, 10],
      };
    case "hr":
      return { canvas: [{ type: "line", x1: 0, y1: 0, x2: PAGE_WIDTH, y2: 0, lineWidth: 0.6, lineColor: BRAND.line }], margin: [0, 6, 0, 12] };
  }
}

export function markdownContent(markdown: string): Content[] {
  return parseMarkdown(markdown).map(blockToPdf);
}

/** A branded A4 document: TEKI header, title, the content, and page numbers. */
export async function buildPdf(opts: { title: string; subtitle?: string; content: Content[] }): Promise<Buffer> {
  const mark = wordmarkSvg(14);
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const doc: TDocumentDefinitions = {
    pageSize: "A4",
    pageMargins: [48, 64, 48, 56],
    info: { title: opts.title, creator: "TEKI", producer: "TEKI" },
    header: () => ({
      margin: [48, 24, 48, 0],
      columns: [
        { svg: mark.svg, width: mark.width },
        { text: printable(opts.title, false), alignment: "right", fontSize: 8, color: BRAND.muted, margin: [0, 3, 0, 0] },
      ],
    }),
    footer: (page, pages) => ({
      margin: [48, 16, 48, 0],
      columns: [
        { text: `Generated by TEKI · ${date}`, fontSize: 8, color: BRAND.muted },
        { text: `${page} / ${pages}`, alignment: "right", fontSize: 8, color: BRAND.muted },
      ],
    }),
    content: [
      { text: printable(opts.title, false), style: "title" },
      ...(opts.subtitle ? [{ text: printable(opts.subtitle, false), style: "subtitle" } as Content] : []),
      { canvas: [{ type: "line", x1: 0, y1: 0, x2: PAGE_WIDTH, y2: 0, lineWidth: 0.8, lineColor: BRAND.line }], margin: [0, 2, 0, 14] },
      ...opts.content,
    ],
    defaultStyle: { font: "Roboto", fontSize: 10, lineHeight: 1.3, color: BRAND.body },
    styles: {
      title: { fontSize: 20, bold: true, color: BRAND.ink, margin: [0, 0, 0, 4] },
      subtitle: { fontSize: 10, color: BRAND.muted, margin: [0, 0, 0, 8] },
      h1: { fontSize: 16, bold: true, color: BRAND.ink, margin: [0, 12, 0, 6] },
      h2: { fontSize: 13, bold: true, color: BRAND.ink, margin: [0, 10, 0, 5] },
      h3: { fontSize: 11, bold: true, color: BRAND.ink, margin: [0, 8, 0, 4] },
      p: { margin: [0, 0, 0, 8] },
      list: { margin: [0, 0, 0, 8] },
      label: { fontSize: 8, color: BRAND.muted, characterSpacing: 0.8 },
    },
  };
  return engine().createPdf(doc).getBuffer();
}

export function markdownToPdf(opts: { title: string; subtitle?: string; markdown: string }): Promise<Buffer> {
  return buildPdf({ title: opts.title, subtitle: opts.subtitle, content: markdownContent(opts.markdown) });
}

/** The scope-of-work report: headline numbers, summary, then every requirement by section with evidence. */
export function reportToPdf(report: SowReport): Promise<Buffer> {
  // Report text goes straight into the PDF (not through Markdown), so make it printable here.
  const p = (s: string | undefined) => (s == null ? s : printable(s, false));
  const r: SowReport = {
    ...report,
    sowTitle: p(report.sowTitle)!,
    requirements: report.requirements.map((q) => ({
      ...q,
      title: p(q.title)!,
      description: p(q.description),
      notes: p(q.notes),
      section: p(q.section),
      matches: q.matches.map((m) => ({ ...m, summary: p(m.summary)! })),
    })),
  };
  const reuse = r.mode === "reuse";
  const { counts, percent, total } = reportStats(r);
  const updated = new Date(r.updatedAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

  const tiles: Content[] = [
    ...(reuse ? [] : [{ stack: [{ text: `${percent}%`, fontSize: 18, bold: true, color: BRAND.ink }, { text: "COMPLETE", style: "label" }] } as Content]),
    ...STATUS_ORDER.map(
      (s): Content => ({
        stack: [
          { text: String(counts[s]), fontSize: 18, bold: true, color: STATUS_COLORS[s][0] },
          { text: statusLabel(s, reuse).toUpperCase(), style: "label" },
        ],
      }),
    ),
  ];

  const sections: Content[] = groupBySection(r).flatMap(([section, reqs]): Content[] => [
    { text: section, style: "h2" },
    {
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: [36, "*", 62, "*"],
        body: [
          ["ID", "Requirement", "Status", reuse ? "Matches & notes" : "Notes & evidence"].map((h) => ({ text: h, bold: true, fillColor: "#f1f5f9", color: BRAND.ink })),
          ...reqs.map((q): TableCell[] => {
            const [fg, bg] = STATUS_COLORS[q.status];
            const details: Content[] = [];
            if (q.notes) details.push({ text: q.notes, margin: [0, 0, 0, 3] });
            for (const m of q.matches) {
              details.push({ text: [{ text: `${m.repo} · ${m.similarity}% `, bold: true }, { text: m.summary }], margin: [0, 0, 0, 2] });
            }
            for (const e of q.evidence) {
              details.push({ text: printable(evidenceLabel(e), true), link: evidenceUrl(e), color: BRAND.link, font: "Courier", fontSize: 7.6 });
            }
            return [
              { text: q.id, color: BRAND.muted },
              { stack: [{ text: q.title, bold: true, color: BRAND.ink }, ...(q.description ? [{ text: q.description, color: BRAND.muted, fontSize: 8.5 } as Content] : [])] },
              { text: statusLabel(q.status, reuse) + (q.confidence ? `\n${q.confidence} confidence` : ""), color: fg, fillColor: bg, bold: true, fontSize: 8.5 },
              details.length ? { stack: details } : { text: "" },
            ];
          }),
        ],
      },
      layout: thinLines,
      fontSize: 8.8,
      margin: [0, 0, 0, 12],
    },
  ]);

  return buildPdf({
    title: reportTitle(r),
    subtitle: [r.repos.length ? `Repositories: ${r.repos.join(", ")}` : "", `${total} requirements · updated ${updated}`].filter(Boolean).join("\n"),
    content: [
      { columns: tiles, columnGap: 12, margin: [0, 0, 0, 14] },
      ...(r.summary ? [{ text: "Summary", style: "h2" } as Content, ...markdownContent(r.summary)] : []),
      ...sections,
    ],
  });
}
