/**
 * Project knowledge tools: let any chat look up the user's projects (past and current work) with their live links,
 * screenshots, SOWs and materials - e.g. "did we build something similar before?" - and read their documents.
 */
import { z } from "zod";
import type { ProjectFileView, ProjectSearchHit, ProjectView } from "../projects.js";
import { toolFactory, type RepoTool, type ToolEvent } from "./tools.js";

/** How the tools reach the signed-in user's projects (the server binds these to the user). */
export interface ProjectAccess {
  search(query: string, limit: number): Promise<{ hits: ProjectSearchHit[]; total: number; librarySows: { id: string; title: string; snippets: string[] }[]; semantic?: boolean }>;
  get(idOrName: string): Promise<{ project: ProjectView; files: ProjectFileView[]; sows: { id: string; title: string }[] } | null>;
  readDocument(id: string): Promise<{ kind: string; title: string; projectId: string | null; text: string | null } | null>;
}

/** The project a chat belongs to, summarised for the system prompt. */
export interface ProjectContext {
  project: ProjectView;
  files: ProjectFileView[];
  sows: { id: string; title: string }[];
}

const DOC_PAGE_LINES = 400;

export const PROJECT_KNOWLEDGE_PROMPT = `

## Project knowledge
The user keeps projects in TEKI (client work, products, prototypes). Each project can have repositories, scope-of-work documents (SOWs), live links, screenshots and other materials.
- When the user asks whether they've built something similar before, for past examples, references, a portfolio, or "which project had X", look in BOTH places, without being asked and in the same turn:
  1. TEKI projects: search_projects with the key features/domain words (several focused searches beat one long one). Use get_project for full details and read_project_document to read a document or SOW.
  2. GitHub: many past jobs exist only as repositories, never saved as a TEKI project. Call list_repositories with domain words (e.g. "shop", "store", "commerce", "cart") to match repository names and descriptions, and search_all_repositories for distinctive feature terms (e.g. "checkout", "stripe", "add to cart"). Then read a repository's README or key files (repo_overview, read_file) to confirm what it is and its stack.
- Never stop at "no matching projects", and never ask the user whether to search GitHub: do it. Only say nothing was found after both searches come up empty.
- Make clear which results are saved TEKI projects and which are repositories only; for repository-only matches, suggest saving them as projects so their screenshots and live links show up next time.
- To confirm a feature in code, search that project's repositories (search_code with repo="owner/name", or search_all_repositories).
- Show relevant screenshots inline with Markdown image syntax using the exact url from the tool result, e.g. ![Checkout page](/api/projects/<id>/files/<id>/raw). Only use screenshot urls returned by the tools. Include the project's live links as Markdown links.
- Name the project each example comes from, and say plainly when no project matches.`;

function linksBlock(p: ProjectView): string {
  if (!p.links.length) return "Live links: none recorded";
  return `Live links:\n${p.links.map((l) => `- [${l.label}](${l.url}) (${l.kind})${l.note ? ` - ${l.note}` : ""}`).join("\n")}`;
}

function screenshotLine(f: ProjectFileView): string {
  const alt = (f.caption || f.title).replace(/[[\]\n]/g, " ").slice(0, 120);
  return `- ![${alt}](${f.url})${f.caption && f.caption !== alt ? ` - ${f.caption.slice(0, 200)}` : ""}`;
}

function projectHeader(p: ProjectView): string {
  return [
    `### ${p.name} (project id: ${p.id})`,
    [p.client && `Client: ${p.client}`, p.tags.length && `Tags: ${p.tags.join(", ")}`, `Updated ${p.updatedAt.slice(0, 10)}`].filter(Boolean).join(" · "),
    p.description ? `Description: ${p.description.length > 1200 ? `${p.description.slice(0, 1200)}...` : p.description}` : "",
    `Repositories: ${p.repos.length ? p.repos.map((r) => r.fullName + (r.ref ? `@${r.ref}` : "")).join(", ") : "none"}`,
    linksBlock(p),
  ]
    .filter(Boolean)
    .join("\n");
}

/** System-prompt section for a chat that belongs to a project. */
export function projectSystemPrompt(ctx: ProjectContext): string {
  const shots = ctx.files.filter((f) => f.kind === "screenshot");
  const docs = ctx.files.filter((f) => f.kind === "document");
  return `

## Current project
This chat belongs to the project "${ctx.project.name}". Questions are about this project unless the user says otherwise.
${projectHeader(ctx.project)}
Scope-of-work documents: ${ctx.sows.length ? ctx.sows.map((s) => `"${s.title}" (id ${s.id})`).join(", ") : "none"}
Documents & materials: ${docs.length ? docs.slice(0, 40).map((d) => `"${d.title}" (id ${d.id}${d.chars ? "" : ", not readable as text"})`).join(", ") : "none"}
Screenshots (${shots.length}):${shots.length ? `\n${shots.slice(0, 20).map(screenshotLine).join("\n")}` : " none"}
Read SOWs and documents with read_project_document when they're relevant.`;
}

export function createProjectTools(access: ProjectAccess, emit: (e: ToolEvent) => void): RepoTool[] {
  const define = toolFactory(emit);
  return [
    define(
      "search_projects",
      "Search the user's projects (past and current work) by features, domain, technology, client or name. Matches by meaning (a description of what was built finds projects worded differently) and by keywords, across project names, descriptions, tags, live links, SOWs, documents and screenshot captions. Returns matching projects with their repositories, live links, screenshot urls and document snippets. Use an empty query to list all projects.",
      z.object({
        query: z.string().describe('Key words for what to find, e.g. "booking calendar stripe payments" or "admin dashboard charts"'),
        limit: z.number().int().min(1).max(15).optional().describe("Maximum projects to return (default 6)"),
      }),
      async ({ query, limit = 6 }) => {
        const { hits, total, librarySows, semantic } = await access.search(query, limit);
        if (total === 0) return "The user has no projects yet. (They can create them from the sidebar → Projects.)";
        const out: string[] = [];
        out.push(
          hits.length
            ? `${hits.length} of ${total} project${total === 1 ? "" : "s"} match${query.trim() ? ` "${query}"` : ""} (best first${semantic ? ", matched by meaning and keywords" : ""}):`
            : `No project matches "${query}" (${total} project${total === 1 ? "" : "s"} searched). Try other words or synonyms.`,
        );
        for (const h of hits) {
          const shots = [...h.screenshots].sort((a, b) => Number(h.matchedScreenshotIds.includes(b.id)) - Number(h.matchedScreenshotIds.includes(a.id)));
          out.push(
            [
              "",
              projectHeader(h.project),
              `Relevance: ${h.score}`,
              h.documents.length
                ? `Matching documents:\n${h.documents
                    .map((d) => `- ${d.kind === "sow" ? "SOW" : "Document"} "${d.title}" (id ${d.id})${d.snippets.length ? `\n${d.snippets.map((s) => `    > ${s}`).join("\n")}` : ""}`)
                    .join("\n")}`
                : "",
              h.sows.length ? `SOWs: ${h.sows.map((s) => `"${s.title}" (id ${s.id})`).join(", ")}` : "",
              h.otherDocuments.length ? `Other documents: ${h.otherDocuments.slice(0, 10).map((d) => `"${d.title}" (id ${d.id})`).join(", ")}` : "",
              shots.length
                ? `Screenshots (${shots.length}${shots.length > 6 ? ", showing 6" : ""}${h.matchedScreenshotIds.length ? `; ${h.matchedScreenshotIds.length} matched the query` : ""}):\n${shots.slice(0, 6).map(screenshotLine).join("\n")}`
                : "Screenshots: none",
            ]
              .filter(Boolean)
              .join("\n"),
          );
        }
        if (librarySows.length) {
          out.push(
            "",
            "SOW documents not linked to any project that also match:",
            ...librarySows.map((s) => `- "${s.title}" (id ${s.id})${s.snippets.length ? `\n${s.snippets.map((x) => `    > ${x}`).join("\n")}` : ""}`),
          );
        }
        return out.join("\n");
      },
    ),
    define(
      "get_project",
      "Full details of one project: description, repositories, live links, every screenshot (with urls), SOWs and documents.",
      z.object({ project: z.string().min(1).describe("Project id or name") }),
      async ({ project }) => {
        const r = await access.get(project);
        if (!r) return `No project named or with id "${project}". Use search_projects to find it.`;
        const shots = r.files.filter((f) => f.kind === "screenshot");
        const docs = r.files.filter((f) => f.kind === "document");
        return [
          projectHeader(r.project),
          `SOWs: ${r.sows.length ? r.sows.map((s) => `"${s.title}" (id ${s.id})`).join(", ") : "none"}`,
          docs.length
            ? `Documents & materials:\n${docs.map((d) => `- "${d.title}" (id ${d.id}, ${d.name}${d.chars ? `, ${d.chars.toLocaleString()} chars of text` : ", no readable text"})${d.caption ? ` - ${d.caption}` : ""} download: ${d.url}`).join("\n")}`
            : "Documents & materials: none",
          shots.length ? `Screenshots (${shots.length}):\n${shots.slice(0, 40).map(screenshotLine).join("\n")}` : "Screenshots: none",
        ].join("\n");
      },
    ),
    define(
      "read_project_document",
      `Read the text of a project document or SOW (by the id shown in search_projects / get_project) with line numbers, in pages of up to ${DOC_PAGE_LINES} lines.`,
      z.object({
        id: z.string().min(1).describe("Document or SOW id"),
        startLine: z.number().int().min(1).optional(),
        endLine: z.number().int().min(1).optional(),
      }),
      async ({ id, startLine = 1, endLine }) => {
        const doc = await access.readDocument(id.trim());
        if (!doc) return `No document or SOW with id "${id}".`;
        if (!doc.text) return `"${doc.title}" has no readable text (it's a binary file such as an image or archive).`;
        const lines = doc.text.split("\n");
        const from = Math.min(startLine, lines.length);
        const to = Math.min(endLine ?? from + DOC_PAGE_LINES - 1, from + DOC_PAGE_LINES - 1, lines.length);
        const width = String(to).length;
        const body = lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(width)}  ${l}`).join("\n");
        const more = to < lines.length ? `\n[lines ${to + 1}-${lines.length} not shown: call read_project_document with startLine=${to + 1}]` : "";
        return `${doc.kind === "sow" ? "SOW" : "Document"} "${doc.title}" lines ${from}-${to} of ${lines.length}\n${body}${more}`;
      },
    ),
  ];
}
