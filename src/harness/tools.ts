import { z } from "zod";
import type { Workspace } from "../workspace/workspace.js";

export type ToolEvent =
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; summary: string };

/** Provider-neutral tool: each provider adapter converts these into its own tool format. */
export interface RepoTool {
  name: string;
  description: string;
  schema: z.ZodObject;
  /** Validates the raw model input, runs the tool, emits UI events. Never throws: errors come back as text. */
  execute(rawInput: unknown): Promise<{ ok: boolean; output: string }>;
}

/** How tools reach repositories. The server backs this with GitHub snapshots; the CLI with a local folder. */
export interface RepoAccess {
  /** Repos the user attached to this chat ("owner/name"), in order. */
  attached(): string[];
  /** Open a repo by "owner/name" (any repo the GitHub App can access), or the only attached repo when omitted. */
  open(repo?: string): Promise<Workspace>;
  /** Human-readable list of accessible repositories, optionally filtered. */
  listAvailable(query?: string): Promise<string>;
  /** Names ("owner/name") of every accessible repository, optionally filtered. Enables cross-repo search. */
  listAllNames?(query?: string): Promise<string[]>;
}

let callCounter = 0;

const repoParam = z
  .string()
  .optional()
  .describe('Repository as "owner/name". Optional when exactly one repository is attached to the chat.');

/** Read-only repository tools over every repo the user can access. */
export function createRepoTools(access: RepoAccess, emit: (e: ToolEvent) => void): RepoTool[] {
  const define = toolFactory(emit);
  const withRepo = async (repo: string | undefined, fn: (ws: Workspace) => string) => {
    const ws = await access.open(repo);
    return `${ws.header()}\n${fn(ws)}`;
  };
  return repoTools(define, access, withRepo);
}

/** Wraps a tool body with input validation and UI events. Tool bodies never throw to the model: errors come back as text. */
export function toolFactory(emit: (e: ToolEvent) => void) {
  return <S extends z.ZodObject>(
    name: string,
    description: string,
    schema: S,
    fn: (input: z.infer<S>) => Promise<string>,
  ): RepoTool => ({
    name,
    description,
    schema,
    async execute(rawInput) {
      const id = `t${++callCounter}`;
      emit({ type: "tool_call", id, name, input: rawInput });
      const parsed = schema.safeParse(rawInput ?? {});
      if (!parsed.success) {
        const msg = `Error: invalid input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`;
        emit({ type: "tool_result", id, name, ok: false, summary: msg });
        return { ok: false, output: msg };
      }
      try {
        const output = await fn(parsed.data);
        const firstLine = output.split("\n").find((l) => l && !l.startsWith("[")) ?? output.split("\n")[0]!;
        emit({ type: "tool_result", id, name, ok: true, summary: firstLine.slice(0, 160) });
        return { ok: true, output };
      } catch (err) {
        const msg = `Error: ${(err as Error).message}`;
        emit({ type: "tool_result", id, name, ok: false, summary: msg });
        return { ok: false, output: msg };
      }
    },
  });
}

function repoTools(
  define: ReturnType<typeof toolFactory>,
  access: RepoAccess,
  withRepo: (repo: string | undefined, fn: (ws: Workspace) => string) => Promise<string>,
): RepoTool[] {
  return [
    define(
      "list_repositories",
      "List the GitHub repositories TEKI can access (across all connected accounts and organizations), marking the ones attached to this chat. Use it to find a repository when the user refers to one by name or topic.",
      z.object({ query: z.string().optional().describe("Filter by name, owner, language or description") }),
      async (i) => access.listAvailable(i.query),
    ),
    define(
      "repo_overview",
      "Summary of a repository: ref and commit, file counts by type, manifests and config files, top-level layout, and the start of the README. Call this first for a repository whose structure you don't know yet.",
      z.object({ repo: repoParam }),
      (i) => withRepo(i.repo, (ws) => ws.overview()),
    ),
    define(
      "list_directory",
      "List files and subdirectories of a directory in a repository (vendored/build directories are hidden). Use depth > 1 to see nested structure.",
      z.object({
        repo: repoParam,
        path: z.string().describe('Directory path relative to the repo root, e.g. "." or "src/api"'),
        depth: z.number().int().min(1).max(4).optional().describe("How many levels to expand (default 1)"),
      }),
      (i) => withRepo(i.repo, (ws) => ws.listDir(i.path, i.depth ?? 1)),
    ),
    define(
      "find_files",
      'Find files by glob pattern over repository paths, e.g. "**/*.controller.ts", "src/**/auth*", "Dockerfile". A pattern without "/" also matches file basenames anywhere.',
      z.object({
        repo: repoParam,
        pattern: z.string().describe("Glob pattern"),
        limit: z.number().int().min(1).max(1000).optional().describe("Maximum paths to return (default 200)"),
      }),
      (i) => withRepo(i.repo, (ws) => ws.findFiles(i.pattern, i.limit ?? 200)),
    ),
    define(
      "search_code",
      "Search file contents (like grep), returning matching lines with line numbers and context. Searches the given repository, or every repository attached to the chat when repo is omitted. Use for symbols, function names, config keys, error messages, routes, etc. Prefer specific queries; narrow with pathGlob.",
      z.object({
        query: z.string().min(1).describe("Text to search for (or a JavaScript regex if isRegex is true)"),
        repo: z.string().optional().describe('Repository as "owner/name"; omit to search all attached repositories'),
        isRegex: z.boolean().optional().describe("Treat query as a regular expression"),
        caseSensitive: z.boolean().optional().describe("Match case (default false)"),
        pathGlob: z.string().optional().describe('Only search files matching this glob, e.g. "**/*.py" or "src/**"'),
        contextLines: z.number().int().min(0).max(10).optional().describe("Lines of context around each match (default 2)"),
        maxResults: z.number().int().min(1).max(200).optional().describe("Maximum matches to return (default 50)"),
      }),
      async ({ repo, ...opts }) => {
        const targets = repo ? [repo] : access.attached();
        if (targets.length === 0) {
          throw new Error('No repository attached to this chat. Pass repo="owner/name" (see list_repositories).');
        }
        const perRepo = Math.max(10, Math.floor((opts.maxResults ?? 50) / targets.length));
        const parts: string[] = [];
        for (const r of targets) {
          parts.push(await withRepo(r, (ws) => ws.search({ ...opts, maxResults: targets.length > 1 ? perRepo : opts.maxResults })));
        }
        return parts.join("\n\n");
      },
    ),
    define(
      "read_file",
      "Read a file from a repository with line numbers. Long files are returned in pages of up to 600 lines; pass startLine/endLine to read a specific range (e.g. around a search hit).",
      z.object({
        repo: repoParam,
        path: z.string().describe("File path relative to the repo root"),
        startLine: z.number().int().min(1).optional().describe("First line to read (1-based)"),
        endLine: z.number().int().min(1).optional().describe("Last line to read (inclusive)"),
      }),
      (i) => withRepo(i.repo, (ws) => ws.readFile(i.path, i.startLine ?? 1, i.endLine)),
    ),
    ...(access.listAllNames ? [searchAllRepositories(define, access, access.listAllNames)] : []),
  ];
}

/** Search across every accessible repository (not only the attached ones), e.g. to find where a feature already exists. */
function searchAllRepositories(define: ReturnType<typeof toolFactory>, access: RepoAccess, listAll: (q?: string) => Promise<string[]>): RepoTool {
  return define(
    "search_all_repositories",
    "Search file contents across ALL repositories the user can access (not only the attached ones), to find where a feature already exists. Returns the best matches grouped by repository. Use distinctive terms (domain words, API names, library names); narrow with pathGlob or repoFilter.",
    z.object({
      query: z.string().min(1).describe("Text to search for (or a JavaScript regex if isRegex is true)"),
      isRegex: z.boolean().optional(),
      caseSensitive: z.boolean().optional(),
      pathGlob: z.string().optional().describe('Only search files matching this glob, e.g. "**/*.ts"'),
      repoFilter: z.string().optional().describe("Only repositories whose name/description contains this text"),
      maxRepos: z.number().int().min(1).max(60).optional().describe("Maximum repositories to search (default 30)"),
      maxResultsPerRepo: z.number().int().min(1).max(20).optional().describe("Matches per repository (default 5)"),
    }),
    async ({ repoFilter, maxRepos = 30, maxResultsPerRepo = 5, ...opts }) => {
      const names = (await listAll(repoFilter)).slice(0, maxRepos);
      if (names.length === 0) return repoFilter ? `No accessible repositories match "${repoFilter}".` : "No repositories are accessible.";
      const results = await mapLimit(names, 4, async (name) => {
        try {
          const ws = await access.open(name);
          const out = ws.search({ ...opts, contextLines: 1, maxResults: maxResultsPerRepo });
          return /^No matches/m.test(out) ? null : `${ws.header()}\n${out}`;
        } catch (err) {
          return `[${name}] skipped: ${(err as Error).message}`;
        }
      });
      const hits = results.filter((r): r is string => Boolean(r));
      const head = `Searched ${names.length} repositor${names.length === 1 ? "y" : "ies"}; ${hits.filter((h) => !h.includes("] skipped:")).length} with matches.`;
      return hits.length ? `${head}\n\n${hits.join("\n\n")}` : `${head} No matches for "${opts.query}".`;
    },
  );
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/** Plain JSON Schema for a tool's input (no $schema / additionalProperties, for broad provider compatibility). */
export function toolJsonSchema(tool: RepoTool): Record<string, unknown> {
  const schema = z.toJSONSchema(tool.schema) as Record<string, unknown>;
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        if (k === "$schema" || k === "additionalProperties") continue;
        out[k] = strip(v);
      }
      return out;
    }
    return node;
  };
  const cleaned = strip(schema) as Record<string, unknown>;
  cleaned.type = "object";
  cleaned.properties ??= {};
  return cleaned;
}
