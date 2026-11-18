/**
 * create_file: lets the agent hand the user a real file (PDF, Word, Excel, CSV) built from Markdown it writes.
 * The server provides where files go (FileSink); the CLI doesn't, so the tool only exists in the web app.
 */
import { z } from "zod";
import { fileStem, renderDocument } from "../exports/index.js";
import { toolFactory, type RepoTool, type ToolEvent } from "./tools.js";

export interface FileSink {
  /** Store the bytes; returns the link the user downloads it from. */
  save(name: string, mimeType: string, data: Buffer): Promise<{ url: string }>;
}

export const FILES_PROMPT = `

## Making files
When the user asks for a downloadable file (a PDF, a Word document, an Excel spreadsheet or a CSV), first gather the content with your other tools, then call create_file once with the complete content:
- PDF / Word: a well-structured Markdown document (the title is added for you; use ## headings, short paragraphs, lists, tables, code blocks and GitHub links to code).
- Excel / CSV: put the data in Markdown tables. Each table becomes a sheet, and a heading just above a table names its sheet. CSV uses the first table only.
After it succeeds, link the file in your answer exactly as the tool result shows, and summarise what's in it. Only create files the user asked for.`;

export function createFileTools(sink: FileSink, emit: (e: ToolEvent) => void): RepoTool[] {
  const define = toolFactory(emit);
  return [
    define(
      "create_file",
      "Create a downloadable file for the user: PDF, Word (.docx), Excel (.xlsx) or CSV, from Markdown you write. Use only when the user asks for a file.",
      z.object({
        format: z.enum(["pdf", "docx", "xlsx", "csv"]).describe("pdf, docx (Word), xlsx (Excel) or csv"),
        title: z.string().min(1).max(160).describe("Document title (shown at the top of PDF/Word files)"),
        fileName: z.string().max(80).optional().describe("File name without extension; defaults to the title"),
        content: z
          .string()
          .min(1)
          .max(200_000)
          .describe("PDF/Word: the whole document in GitHub-flavored Markdown. Excel/CSV: one or more Markdown tables (a heading above a table names its sheet)."),
      }),
      async ({ format, title, fileName, content }) => {
        const file = await renderDocument(format, { title, markdown: content });
        const name = `${fileStem(fileName || title)}.${file.ext}`;
        const { url } = await sink.save(name, file.mimeType, file.buffer);
        const size = file.buffer.length < 1024 * 1024 ? `${Math.max(1, Math.round(file.buffer.length / 1024))} KB` : `${(file.buffer.length / 1048576).toFixed(1)} MB`;
        return `Created ${name} (${size}). Link it in your answer exactly like this: [${name}](${url})`;
      },
    ),
  ];
}
