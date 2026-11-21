/**
 * Turns GitHub-flavoured Markdown (TEKI's answers, reports, files the agent writes) into a small block model that the
 * PDF, Word and spreadsheet writers share. Raw HTML is dropped; images become their alt text (files never fetch URLs).
 */
import { Lexer, type Token, type Tokens } from "marked";

export interface Inline {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Only http(s) and mailto links are kept. */
  link?: string;
}

export type Block =
  | { kind: "heading"; level: number; inline: Inline[] }
  | { kind: "paragraph"; inline: Inline[] }
  | { kind: "list"; ordered: boolean; start: number; items: Block[][] }
  | { kind: "code"; lang?: string; text: string }
  | { kind: "table"; header: Inline[][]; rows: Inline[][][] }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "hr" };

/** A table as plain text cells (spreadsheets, CSV). */
export interface PlainTable {
  name?: string;
  header: string[];
  rows: string[][];
}

const safeLink = (href: string | undefined): string | undefined => (href && /^(https?:|mailto:)/i.test(href) ? href : undefined);

function decode(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function inlines(tokens: Token[] | undefined, style: Omit<Inline, "text"> = {}): Inline[] {
  const out: Inline[] = [];
  for (const t of tokens ?? []) {
    switch (t.type) {
      case "strong":
        out.push(...inlines((t as Tokens.Strong).tokens, { ...style, bold: true }));
        break;
      case "em":
        out.push(...inlines((t as Tokens.Em).tokens, { ...style, italic: true }));
        break;
      case "del":
        out.push(...inlines((t as Tokens.Del).tokens, { ...style, strike: true }));
        break;
      case "codespan":
        out.push({ ...style, text: decode((t as Tokens.Codespan).text), code: true });
        break;
      case "link": {
        const l = t as Tokens.Link;
        out.push(...inlines(l.tokens, { ...style, link: safeLink(l.href) ?? style.link }));
        break;
      }
      case "image":
        out.push({ ...style, text: (t as Tokens.Image).text || "" });
        break;
      case "br":
        out.push({ ...style, text: "\n" });
        break;
      case "html":
        break; // never render raw HTML
      case "text": {
        const tt = t as Tokens.Text;
        if (tt.tokens?.length) out.push(...inlines(tt.tokens, style));
        else out.push({ ...style, text: decode(tt.text) });
        break;
      }
      case "escape":
        out.push({ ...style, text: decode((t as Tokens.Escape).text) });
        break;
      default:
        if ("text" in t && typeof t.text === "string") out.push({ ...style, text: decode(t.text) });
    }
  }
  return out;
}

function blocks(tokens: Token[]): Block[] {
  const out: Block[] = [];
  for (const t of tokens) {
    switch (t.type) {
      case "heading": {
        const h = t as Tokens.Heading;
        out.push({ kind: "heading", level: h.depth, inline: inlines(h.tokens) });
        break;
      }
      case "paragraph":
        out.push({ kind: "paragraph", inline: inlines((t as Tokens.Paragraph).tokens) });
        break;
      case "text": {
        // Loose text inside list items.
        const tt = t as Tokens.Text;
        out.push({ kind: "paragraph", inline: tt.tokens?.length ? inlines(tt.tokens) : [{ text: decode(tt.text) }] });
        break;
      }
      case "list": {
        const l = t as Tokens.List;
        out.push({
          kind: "list",
          ordered: l.ordered,
          start: typeof l.start === "number" ? l.start : 1,
          items: l.items.map((item) => {
            const inner = blocks(item.tokens);
            if (item.task) {
              const box = item.checked ? "[x] " : "[ ] ";
              const first = inner[0];
              if (first && first.kind === "paragraph") first.inline.unshift({ text: box });
              else inner.unshift({ kind: "paragraph", inline: [{ text: box }] });
            }
            return inner;
          }),
        });
        break;
      }
      case "code": {
        const c = t as Tokens.Code;
        out.push({ kind: "code", lang: c.lang || undefined, text: c.text });
        break;
      }
      case "table": {
        const tb = t as Tokens.Table;
        out.push({ kind: "table", header: tb.header.map((c) => inlines(c.tokens)), rows: tb.rows.map((r) => r.map((c) => inlines(c.tokens))) });
        break;
      }
      case "blockquote":
        out.push({ kind: "quote", blocks: blocks((t as Tokens.Blockquote).tokens) });
        break;
      case "hr":
        out.push({ kind: "hr" });
        break;
      case "space":
      case "html":
      case "def":
        break;
      default:
        if ("text" in t && typeof t.text === "string" && t.text.trim()) out.push({ kind: "paragraph", inline: [{ text: decode(t.text) }] });
    }
  }
  return out;
}

export function parseMarkdown(markdown: string): Block[] {
  return blocks(new Lexer({ gfm: true }).lex(tidyMarkdown(markdown)));
}

/**
 * Tidies model-written Markdown before rendering: models sometimes repeat a citation link as the first line
 * of a code block, wrap links in backticks, or leave brackets in GitHub URLs (Next.js [id] routes), all of
 * which show up as raw "[file:1-2](https://…)" text. Keep in sync with tidyMarkdown in web/components/Messages.tsx.
 */
export function tidyMarkdown(markdown: string): string {
  // A Markdown link whose text may itself contain brackets (Next.js routes like [id] or [[...slug]]).
  const LINK = String.raw`\[((?:[^\[\]\n]|\[(?:[^\[\]\n]|\[[^\[\]\n]*\])*\])+)\]\((https?:\/\/[^\s)]+)\)`;
  return (
    markdown
      // 1. A code block whose first line only repeats a citation link: drop that line.
      .replace(/^([ \t]*(?:```|~~~)[^\n]*\n)[ \t]*(?:\/\/|#|--)?[ \t]*\[[^\n]+\]\(https?:\/\/[^)\s]+\)[ \t]*\n/gm, "$1")
      // 2. A link wrapped in backticks renders as raw code: unwrap it.
      .replace(new RegExp("`(" + LINK + ")`", "g"), "$1")
      // 3. Brackets inside a link's URL can stop it parsing as a link: percent-encode them.
      .replace(new RegExp(LINK, "g"), (_m, text: string, url: string) => `[${text}](${url.replace(/\[/g, "%5B").replace(/\]/g, "%5D")})`)
  );
}

export const plain = (inline: Inline[]): string => inline.map((i) => i.text).join("").trim();

/** Every table in the document as plain text, in order. Headings just before a table name it. */
export function extractTables(doc: Block[]): PlainTable[] {
  const out: PlainTable[] = [];
  let lastHeading: string | undefined;
  const walk = (list: Block[]) => {
    for (const b of list) {
      if (b.kind === "heading") lastHeading = plain(b.inline);
      else if (b.kind === "table") {
        out.push({ name: lastHeading, header: b.header.map(plain), rows: b.rows.map((r) => r.map(plain)) });
        lastHeading = undefined;
      } else if (b.kind === "quote") walk(b.blocks);
      else if (b.kind === "list") b.items.forEach(walk);
    }
  };
  walk(doc);
  return out;
}
