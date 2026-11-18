/**
 * Word (.docx) output: Markdown documents and scope-of-work reports, with a TEKI header and page numbers.
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  LevelFormat,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from "docx";
import type { SowReport } from "../harness/sow.js";
import { BRAND, STATUS_COLORS } from "./brand.js";
import { parseMarkdown, type Block, type Inline } from "./markdown.js";
import { evidenceLabel, evidenceUrl, groupBySection, reportStats, reportTitle, statusLabel, STATUS_ORDER } from "./report.js";

const hex = (c: string) => c.replace("#", "").toUpperCase();
const FONT = "Calibri";
const MONO = "Consolas";

function runs(inline: Inline[], base: { size?: number; color?: string; bold?: boolean } = {}): ParagraphChild[] {
  const out: ParagraphChild[] = [];
  for (const i of inline) {
    const parts = i.text.split("\n");
    const textRuns = parts.map(
      (p, k) =>
        new TextRun({
          text: p,
          break: k > 0 ? 1 : undefined,
          bold: i.bold || base.bold,
          italics: i.italic,
          strike: i.strike,
          font: i.code ? MONO : undefined,
          size: i.code ? 19 : base.size,
          color: i.link ? hex(BRAND.link) : base.color,
          underline: i.link ? {} : undefined,
          shading: i.code ? { type: ShadingType.CLEAR, color: "auto", fill: "EEF2F6" } : undefined,
        }),
    );
    if (i.link) out.push(new ExternalHyperlink({ link: i.link, children: textRuns }));
    else out.push(...textRuns);
  }
  return out;
}

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
const cellBorders = {
  top: { style: BorderStyle.SINGLE, size: 4, color: hex(BRAND.line) },
  bottom: { style: BorderStyle.SINGLE, size: 4, color: hex(BRAND.line) },
  left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
  right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
};

function table(header: ParagraphChild[][], rows: (ParagraphChild[] | Paragraph[])[][], widths?: number[]): Table {
  const cols = Math.max(header.length, ...rows.map((r) => r.length), 1);
  const cell = (content: ParagraphChild[] | Paragraph[] | undefined, head: boolean, fill?: string) =>
    new TableCell({
      borders: cellBorders,
      shading: head ? { type: ShadingType.CLEAR, color: "auto", fill: "F1F5F9" } : fill ? { type: ShadingType.CLEAR, color: "auto", fill } : undefined,
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      children:
        content && content.length && content[0] instanceof Paragraph
          ? (content as Paragraph[])
          : [new Paragraph({ children: (content as ParagraphChild[] | undefined) ?? [] })],
    });
  const pad = <T,>(list: T[]) => Array.from({ length: cols }, (_, i) => list[i]);
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, children: pad(header).map((c) => cell(c, true)) }),
      ...rows.map((r) => new TableRow({ cantSplit: true, children: pad(r).map((c) => cell(c, false)) })),
    ],
  });
}

function blockToDocx(b: Block, level = 0): (Paragraph | Table)[] {
  switch (b.kind) {
    case "heading":
      return [new Paragraph({ heading: HEADINGS[Math.min(b.level, 4) - 1], children: runs(b.inline) })];
    case "paragraph":
      return [new Paragraph({ children: runs(b.inline), spacing: { after: 120 } })];
    case "list":
      return b.items.flatMap((item) =>
        item.flatMap((inner, k) =>
          inner.kind === "paragraph"
            ? [
                new Paragraph({
                  children: runs(inner.inline),
                  ...(k === 0
                    ? b.ordered
                      ? { numbering: { reference: "ordered", level: Math.min(level, 2) } }
                      : { bullet: { level: Math.min(level, 2) } }
                    : { indent: { left: 720 * (level + 1) } }),
                  spacing: { after: 60 },
                }),
              ]
            : blockToDocx(inner, level + 1),
        ),
      );
    case "code":
      return b.text.split("\n").map(
        (line, i, all) =>
          new Paragraph({
            children: [new TextRun({ text: line || " ", font: MONO, size: 18, color: "1E293B" })],
            shading: { type: ShadingType.CLEAR, color: "auto", fill: hex(BRAND.soft) },
            spacing: { before: i === 0 ? 80 : 0, after: i === all.length - 1 ? 160 : 0 },
          }),
      );
    case "table":
      return [table(b.header.map((c) => runs(c, { bold: true })), b.rows.map((r) => r.map((c) => runs(c)))), new Paragraph({ children: [] })];
    case "quote":
      // Quoted paragraphs: indented, muted, with a rule on the left.
      return b.blocks.flatMap((inner) =>
        inner.kind === "paragraph"
          ? [
              new Paragraph({
                children: runs(inner.inline, { color: hex(BRAND.muted) }),
                indent: { left: 360 },
                border: { left: { style: BorderStyle.SINGLE, size: 12, color: hex(BRAND.line), space: 8 } },
                spacing: { after: 120 },
              }),
            ]
          : blockToDocx(inner, level),
      );
    case "hr":
      return [new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: hex(BRAND.line), space: 4 } }, spacing: { after: 160 } })];
  }
}

function document(title: string, subtitle: string | undefined, body: (Paragraph | Table)[]): Document {
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return new Document({
    creator: "TEKI",
    title,
    styles: {
      default: { document: { run: { font: FONT, size: 21, color: hex(BRAND.body) } } },
      paragraphStyles: [
        { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", run: { size: 32, bold: true, color: hex(BRAND.ink) }, paragraph: { spacing: { before: 240, after: 120 } } },
        { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", run: { size: 26, bold: true, color: hex(BRAND.ink) }, paragraph: { spacing: { before: 200, after: 100 } } },
        { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", run: { size: 22, bold: true, color: hex(BRAND.ink) }, paragraph: { spacing: { before: 160, after: 80 } } },
        { id: "Heading4", name: "Heading 4", basedOn: "Normal", next: "Normal", run: { size: 21, bold: true, color: hex(BRAND.ink) } },
      ],
    },
    numbering: {
      config: [
        {
          reference: "ordered",
          levels: [0, 1, 2].map((l) => ({ level: l, format: LevelFormat.DECIMAL, text: `%${l + 1}.`, alignment: AlignmentType.START, style: { paragraph: { indent: { left: 720 * (l + 1), hanging: 360 } } } })),
        },
      ],
    },
    sections: [
      {
        properties: { page: { margin: { top: 1300, bottom: 1100, left: 1100, right: 1100 } } },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                children: [
                  new TextRun({ text: "T", bold: true, color: hex(BRAND.deepOcean), size: 24 }),
                  new TextRun({ text: "EKI", bold: true, color: hex(BRAND.ink), size: 24 }),
                  new TextRun({ text: `\t${title}`, color: hex(BRAND.muted), size: 16 }),
                ],
                tabStops: [{ type: "right", position: 9600 }],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                tabStops: [{ type: "right", position: 9600 }],
                children: [
                  new TextRun({ text: `Generated by TEKI · ${date}`, color: hex(BRAND.muted), size: 16 }),
                  new TextRun({ children: ["\t", PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES], color: hex(BRAND.muted), size: 16 }),
                ],
              }),
            ],
          }),
        },
        children: [
          new Paragraph({ children: [new TextRun({ text: title, bold: true, size: 40, color: hex(BRAND.ink) })], spacing: { after: 80 } }),
          ...(subtitle ? subtitle.split("\n").map((line) => new Paragraph({ children: [new TextRun({ text: line, color: hex(BRAND.muted), size: 20 })] })) : []),
          new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: hex(BRAND.line), space: 4 } }, spacing: { after: 200 } }),
          ...body,
        ],
      },
    ],
  });
}

export async function markdownToDocx(opts: { title: string; subtitle?: string; markdown: string }): Promise<Buffer> {
  const body = parseMarkdown(opts.markdown).flatMap((b) => blockToDocx(b));
  return Packer.toBuffer(document(opts.title, opts.subtitle, body));
}

export async function reportToDocx(r: SowReport): Promise<Buffer> {
  const reuse = r.mode === "reuse";
  const { counts, percent, total } = reportStats(r);
  const headline = [
    ...(reuse ? [] : [new TextRun({ text: `${percent}% complete`, bold: true, size: 26, color: hex(BRAND.ink) }), new TextRun({ text: "   " })]),
    ...STATUS_ORDER.flatMap((s) => [new TextRun({ text: `${counts[s]} ${statusLabel(s, reuse).toLowerCase()}`, bold: true, color: hex(STATUS_COLORS[s][0]) }), new TextRun({ text: "   " })]),
  ];
  const body: (Paragraph | Table)[] = [new Paragraph({ children: headline, spacing: { after: 200 } })];
  if (r.summary) body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("Summary")] }), ...parseMarkdown(r.summary).flatMap((b) => blockToDocx(b)));
  for (const [section, reqs] of groupBySection(r)) {
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(section)] }));
    body.push(
      table(
        ["ID", "Requirement", "Status", reuse ? "Matches & notes" : "Notes & evidence"].map((h) => [new TextRun({ text: h, bold: true })]),
        reqs.map((q) => {
          const details: Paragraph[] = [];
          if (q.notes) details.push(new Paragraph({ children: [new TextRun(q.notes)] }));
          for (const m of q.matches) details.push(new Paragraph({ children: [new TextRun({ text: `${m.repo} · ${m.similarity}% `, bold: true }), new TextRun(m.summary)] }));
          for (const e of q.evidence) {
            details.push(new Paragraph({ children: [new ExternalHyperlink({ link: evidenceUrl(e), children: [new TextRun({ text: evidenceLabel(e), font: MONO, size: 16, color: hex(BRAND.link), underline: {} })] })] }));
          }
          return [
            [new TextRun({ text: q.id, color: hex(BRAND.muted) })],
            [
              new Paragraph({ children: [new TextRun({ text: q.title, bold: true })] }),
              ...(q.description ? [new Paragraph({ children: [new TextRun({ text: q.description, color: hex(BRAND.muted), size: 18 })] })] : []),
            ],
            [new TextRun({ text: statusLabel(q.status, reuse), bold: true, color: hex(STATUS_COLORS[q.status][0]) }), ...(q.confidence ? [new TextRun({ text: `${q.confidence} confidence`, break: 1, size: 16, color: hex(BRAND.muted) })] : [])],
            details.length ? details : [new TextRun("")],
          ];
        }),
        [700, 3400, 1300, 4200],
      ),
      new Paragraph({ children: [] }),
    );
  }
  const updated = new Date(r.updatedAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const subtitle = [r.repos.length ? `Repositories: ${r.repos.join(", ")}` : "", `${total} requirements · updated ${updated}`].filter(Boolean).join("\n");
  return Packer.toBuffer(document(reportTitle(r), subtitle, body));
}
