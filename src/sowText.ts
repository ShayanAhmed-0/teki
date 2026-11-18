/** Extracts plain text from an uploaded scope-of-work document (PDF, Word, Markdown, plain text, HTML, RTF). */
import path from "node:path";

export const MAX_SOW_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_SOW_CHARS = 1_500_000;

export class SowFormatError extends Error {
  status = 400;
}

export async function extractSowText(fileName: string, data: Buffer): Promise<string> {
  const ext = path.extname(fileName).toLowerCase();
  let text: string;
  if (ext === ".pdf" || data.subarray(0, 5).toString("latin1") === "%PDF-") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    try {
      const pdf = await getDocumentProxy(new Uint8Array(data));
      const { text: pages } = await extractText(pdf, { mergePages: false });
      text = (pages as string[]).map((p, i) => `--- Page ${i + 1} ---\n${p.trim()}`).join("\n\n");
    } catch (err) {
      throw new SowFormatError(`Could not read the PDF: ${(err as Error).message}`);
    }
    if (text.replace(/--- Page \d+ ---/g, "").trim().length < 20) {
      throw new SowFormatError("This PDF has no selectable text (it's probably a scan). Export it with text, or paste the text instead.");
    }
  } else if (ext === ".docx") {
    const mammoth = await import("mammoth");
    try {
      text = (await mammoth.extractRawText({ buffer: data })).value;
    } catch (err) {
      throw new SowFormatError(`Could not read the Word document: ${(err as Error).message}`);
    }
  } else if (ext === ".doc") {
    throw new SowFormatError("Old .doc files aren't supported. Save it as .docx or PDF and upload again.");
  } else if ([".txt", ".md", ".markdown", ".text", ".csv", ".json", ".yaml", ".yml", ".html", ".htm", ".rtf", ""].includes(ext)) {
    text = data.toString("utf8");
    if (text.includes("\u0000")) throw new SowFormatError("That file looks binary. Upload a PDF, .docx, .md or .txt file.");
    if (ext === ".html" || ext === ".htm") text = htmlToText(text);
    if (ext === ".rtf") text = rtfToText(text);
  } else {
    throw new SowFormatError(`Unsupported file type "${ext}". Upload a PDF, .docx, .md or .txt file.`);
  }
  return normalize(text);
}

export function normalize(text: string): string {
  const out = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
  if (!out) throw new SowFormatError("The document is empty.");
  if (out.length > MAX_SOW_CHARS) throw new SowFormatError(`The document is too long (${out.length.toLocaleString()} characters; the limit is ${MAX_SOW_CHARS.toLocaleString()}).`);
  return out;
}

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function rtfToText(rtf: string): string {
  return rtf
    .replace(/\\par[d]?/g, "\n")
    .replace(/\{\\\*[^{}]*\}/g, "")
    .replace(/\\'[0-9a-f]{2}/gi, "")
    .replace(/\\[a-z]+-?\d* ?/gi, "")
    .replace(/[{}]/g, "");
}

/** A readable title from a file name, e.g. "acme_portal-SOW_v3.pdf" -> "acme portal SOW v3". */
export function titleFromFileName(fileName: string): string {
  return path.basename(fileName, path.extname(fileName)).replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Scope of work";
}
