"use client";

import { memo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AssistantItem, UserItem } from "@/lib/types";
import { Icon } from "./ui";
import { TekiMark } from "@/components/brand/Logo";
import { downloadFile, exportDocument, readTable, saveTableCsv } from "@/lib/download";
import ExportMenu from "./ExportMenu";

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
      title="Copy"
    >
      <Icon name={copied ? "check" : "copy"} size={13} />
      {label && <span>{copied ? "Copied" : label}</span>}
    </button>
  );
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return "";
}

/** Files TEKI made in this chat (create_file) are linked as /api/conversations/<chat>/files/<file>[/<name>]. */
const GENERATED_FILE = /^\/api\/conversations\/[\w-]+\/files\/[\w-]+(\/[^/?#]+)?$/;

/** The real file name from the link (newer links carry it); the link text is only a fallback. */
function generatedFileName(href: string, text: string): string {
  const last = /\/files\/[\w-]+\/([^/?#]+)$/.exec(href)?.[1];
  if (last) {
    try {
      return decodeURIComponent(last);
    } catch {
      // fall back to the link text
    }
  }
  return text || "Download";
}

const EXT_STYLES: Record<string, string> = {
  pdf: "bg-red-500/15 text-red-300 ring-red-500/30",
  docx: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
  xlsx: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  csv: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
};

/** Download card for a file TEKI created. */
function FileCard({ href, name }: { href: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "file";
  return (
    <span className="my-1 inline-flex flex-col align-middle">
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await downloadFile(href, { fallbackName: name });
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex max-w-full items-center gap-2.5 rounded-xl border border-zinc-700/80 bg-zinc-900 px-3 py-2 text-left text-sm text-zinc-100 transition hover:border-brand-400/50 hover:bg-zinc-800/80 disabled:opacity-70"
      >
        <span className={`shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ring-1 ${EXT_STYLES[ext] ?? "bg-zinc-700/40 text-zinc-300 ring-zinc-600/40"}`}>{ext}</span>
        <span className="min-w-0 truncate font-medium">{name}</span>
        <Icon name={busy ? "refresh" : "download"} size={14} className={`shrink-0 text-brand-300 ${busy ? "animate-spin" : ""}`} />
      </button>
      {error && <span className="mt-1 text-xs text-red-300">{error}</span>}
    </span>
  );
}

/** A table in an answer, with an "Export table" menu (Excel / CSV). */
function TableBlock({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  return (
    <div className="group/table">
      <table ref={ref}>{children}</table>
      <div className="-mt-1 mb-2 flex justify-end opacity-0 transition group-hover/table:opacity-100 focus-within:opacity-100 touch:opacity-100">
        <ExportMenu
          label="Export table"
          title="Download this table"
          formats={["xlsx", "csv"]}
          onPick={async (f) => {
            if (!ref.current) return;
            const t = readTable(ref.current);
            if (f === "csv") saveTableCsv(t, "TEKI table");
            else await exportDocument("xlsx", { title: "TEKI table", tables: [t] });
          }}
        />
      </div>
    </div>
  );
}

const markdownComponents: Components = {
  table: ({ children }) => <TableBlock>{children}</TableBlock>,
  a: ({ href, children }) => {
    if (href && GENERATED_FILE.test(href)) return <FileCard href={href} name={generatedFileName(href, textOf(children))} />;
    const isGitHub = href?.startsWith("https://github.com/");
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={isGitHub ? "teki-cite" : undefined}>
        {isGitHub && <Icon name="github" size={12} className="mr-1 inline-block align-[-1px]" />}
        {children}
      </a>
    );
  },
  // Project screenshots from TEKI's own file store render inline; any other image becomes a plain link
  // (so an answer can never load third-party images/trackers).
  img: ({ src, alt }) => {
    const url = typeof src === "string" ? src : "";
    if (!/^\/api\/projects\/[\w-]+\/files\/[\w-]+\/raw$/.test(url)) {
      return url ? (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {alt || url}
        </a>
      ) : null;
    }
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="teki-shot" title={alt || "Screenshot"}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={alt ?? ""} loading="lazy" />
        {alt && <span>{alt}</span>}
      </a>
    );
  },
  pre: ({ children }) => {
    const code = textOf(children).replace(/\n$/, "");
    const lang = /language-(\w+)/.exec(
      (children as { props?: { className?: string } } | undefined)?.props?.className ?? "",
    )?.[1];
    return (
      <div className="group/code relative my-3 overflow-hidden rounded-xl border border-zinc-800 bg-[#0b0b0d]">
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-3 py-1 text-[11px] text-zinc-500">
          <span>{lang ?? "code"}</span>
          <CopyButton text={code} label="Copy" />
        </div>
        <pre className="teki-scroll m-0 overflow-x-auto border-0 bg-transparent p-3">{children}</pre>
      </div>
    );
  },
};

/**
 * Tidies model-written Markdown before rendering: models sometimes repeat a citation link as the first line
 * of a code block, wrap links in backticks, or leave brackets in GitHub URLs (Next.js [id] routes), all of
 * which show up as raw "[file:1-2](https://…)" text. Keep in sync with tidyMarkdown in src/exports/markdown.ts.
 */
function tidyMarkdown(markdown: string): string {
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

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-teki">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {tidyMarkdown(text)}
      </ReactMarkdown>
    </div>
  );
});

export function UserMessage({ item }: { item: UserItem }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-zinc-800/70 px-4 py-2.5 text-[0.95rem] leading-relaxed whitespace-pre-wrap text-zinc-100 ring-1 ring-white/10">
        {item.text}
      </div>
    </div>
  );
}

const TOOL_LABELS: Record<string, string> = {
  list_repositories: "Listed repositories",
  repo_overview: "Read overview",
  list_directory: "Listed",
  find_files: "Found files",
  search_code: "Searched",
  read_file: "Read",
  read_sow: "Read SOW",
  record_requirement: "Recorded",
  set_report_summary: "Wrote status summary",
  search_all_repositories: "Searched all repos for",
  search_projects: "Searched projects for",
  get_project: "Opened project",
  read_project_document: "Read document",
  create_file: "Created file",
};

function describeTool(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const repo = typeof i.repo === "string" ? i.repo.split("/")[1] : undefined;
  const where = repo ? ` in ${repo}` : "";
  switch (name) {
    case "search_code":
      return `“${String(i.query ?? "")}”${i.pathGlob ? ` in ${String(i.pathGlob)}` : ""}${where}`;
    case "read_file":
      return `${String(i.path ?? "")}${i.startLine ? `:${String(i.startLine)}${i.endLine ? `-${String(i.endLine)}` : ""}` : ""}${where}`;
    case "list_directory":
      return `${String(i.path ?? ".")}${where}`;
    case "find_files":
      return `${String(i.pattern ?? "")}${where}`;
    case "repo_overview":
      return repo ?? "";
    case "search_all_repositories":
      return `“${String(i.query ?? "")}”${i.repoFilter ? ` (repos matching ${String(i.repoFilter)})` : ""}`;
    case "read_sow":
      return i.startLine ? `lines ${String(i.startLine)}${i.endLine ? `-${String(i.endLine)}` : "+"}` : "";
    case "record_requirement": {
      const reqs = Array.isArray(i.requirements) ? (i.requirements as { id?: string }[]) : [];
      return reqs.map((r) => r.id).filter(Boolean).join(", ");
    }
    case "list_repositories":
      return i.query ? `“${String(i.query)}”` : "";
    case "search_projects":
      return i.query ? `“${String(i.query)}”` : "(all)";
    case "get_project":
      return String(i.project ?? "");
    case "read_project_document":
      return i.startLine ? `lines ${String(i.startLine)}${i.endLine ? `-${String(i.endLine)}` : "+"}` : "";
    case "create_file":
      return `${String(i.fileName || i.title || "file")}.${String(i.format ?? "")}`;
    default:
      return "";
  }
}

export function AssistantMessage({
  item,
  showThinking,
  expandTrace,
  exportTitle = "TEKI answer",
  onRetry,
}: {
  item: AssistantItem;
  showThinking: boolean;
  expandTrace: boolean;
  /** Title used when the answer is exported (usually the chat's title). */
  exportTitle?: string;
  /** Given when this failed answer can be retried (the chat's last answer). */
  onRetry?: () => void;
}) {
  const trace = showThinking ? item.trace : item.trace.filter((t) => t.kind === "tool");
  const tools = item.trace.filter((t) => t.kind === "tool").length;
  const [open, setOpen] = useState<boolean | null>(null);
  const isOpen = open ?? (item.pending || expandTrace);
  const current = item.pending ? [...item.trace].reverse().find((t) => t.kind === "tool") : undefined;

  return (
    <div className="group/msg flex gap-3">
      {/* Phones: no avatar, so answers (code, tables) get the full width. */}
      <TekiMark size={28} decorative className="mt-0.5 hidden shrink-0 sm:block" />
      <div className="min-w-0 flex-1">
        {trace.length > 0 && (
          <div className="mb-2 rounded-xl border border-zinc-800/80 bg-zinc-900/40 text-xs">
            <button
              type="button"
              onClick={() => setOpen(!isOpen)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-zinc-400 hover:text-zinc-200"
            >
              <Icon name={isOpen ? "chevronDown" : "chevronRight"} size={14} />
              {item.pending ? (
                <span className="flex min-w-0 items-center gap-2">
                  <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-brand-400" />
                  <span className="truncate">
                    {current && current.kind === "tool"
                      ? `${TOOL_LABELS[current.tool.name] ?? current.tool.name} ${describeTool(current.tool.name, current.tool.input)}`
                      : "Thinking…"}
                  </span>
                </span>
              ) : (
                <span>
                  Worked through {tools} step{tools === 1 ? "" : "s"}
                </span>
              )}
            </button>
            {isOpen && (
              <div className="teki-scroll flex max-h-80 flex-col gap-1.5 overflow-y-auto border-t border-zinc-800/80 px-3 py-2.5">
                {trace.map((x, i) =>
                  x.kind === "thinking" ? (
                    <p key={i} className="border-l-2 border-zinc-700 pl-2.5 leading-relaxed whitespace-pre-wrap text-zinc-500 italic">
                      {x.text.trim()}
                    </p>
                  ) : (
                    <div key={x.tool.id} className="flex min-w-0 items-start gap-2">
                      <span
                        className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                          x.tool.ok === false ? "bg-red-400" : x.tool.ok ? "bg-emerald-500" : "animate-pulse bg-brand-400"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="truncate text-zinc-300">
                          <span className="font-medium">{TOOL_LABELS[x.tool.name] ?? x.tool.name}</span>{" "}
                          <span className="font-mono text-zinc-400">{describeTool(x.tool.name, x.tool.input)}</span>
                        </div>
                        {x.tool.summary && (
                          <div className={`truncate ${x.tool.ok === false ? "text-red-400" : "text-zinc-500"}`}>{x.tool.summary}</div>
                        )}
                      </div>
                    </div>
                  ),
                )}
              </div>
            )}
          </div>
        )}

        {item.answer.trim() ? (
          <Markdown text={item.answer} />
        ) : (
          item.pending &&
          trace.length === 0 && (
            <div className="flex items-center gap-1.5 py-2">
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-zinc-500" style={{ animationDelay: `${i * 120}ms` }} />
              ))}
            </div>
          )
        )}

        {item.notices.map((n, i) => (
          <p key={i} className="mt-2 text-xs text-amber-400/90">
            {n}
          </p>
        ))}
        {item.error && (
          <div className="mt-2 flex items-start gap-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">
            <p className="min-w-0 flex-1 break-words">{item.error}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="flex shrink-0 items-center gap-1.5 rounded-md border border-red-400/30 px-2.5 py-1 text-xs font-medium text-red-200 transition hover:bg-red-500/15"
              >
                <Icon name="refresh" size={12} /> Retry
              </button>
            )}
          </div>
        )}

        {!item.pending && (item.answer || item.done) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 opacity-0 transition group-hover/msg:opacity-100 focus-within:opacity-100 touch:opacity-100">
            {item.answer && <CopyButton text={item.answer} label="Copy" />}
            {item.answer && (
              <ExportMenu
                align="left"
                title="Download this answer"
                formats={["pdf", "docx", "md"]}
                onPick={(f) => exportDocument(f, { title: exportTitle, markdown: item.answer })}
              />
            )}
            {item.done && (
              <span className="text-[11px] text-zinc-600">
                {item.done.model} · {(item.done.usage.input + item.done.usage.cacheRead).toLocaleString()} in
                {item.done.usage.cacheRead ? ` (${item.done.usage.cacheRead.toLocaleString()} cached)` : ""} ·{" "}
                {item.done.usage.output.toLocaleString()} out
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
