/**
 * Local harness runner - ask TEKI about a directory on disk, no GitHub needed.
 *   npm run ask -- <dir> "How does authentication work?"
 * Provider via env: TEKI_PROVIDER (preset id, default "anthropic"), TEKI_MODEL, TEKI_BASE_URL (custom only),
 * TEKI_API_KEY (or the provider's own env var, e.g. ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY).
 *   npm run ask -- <dir> --tool search_code '{"query":"express"}'   (run one tool, no API call)
 */
import path from "node:path";
import { runTurn, type ConversationState } from "./harness/agent.js";
import type { RepoAccess } from "./harness/tools.js";
import { Workspace } from "./workspace/workspace.js";

const [dir, ...rest] = process.argv.slice(2);
if (!dir || rest.length === 0) {
  console.error('usage: npm run ask -- <dir> "<question>"\n       npm run ask -- <dir> --tool <name> \'<json input>\'');
  process.exit(1);
}

const ws = new Workspace(dir, { name: path.basename(path.resolve(dir)) });

if (rest[0] === "--tool") {
  const name = rest[1];
  const input = JSON.parse(rest[2] ?? "{}");
  const out =
    name === "repo_overview" ? ws.overview()
    : name === "list_directory" ? ws.listDir(input.path ?? ".", input.depth ?? 1)
    : name === "find_files" ? ws.findFiles(input.pattern, input.limit)
    : name === "search_code" ? ws.search(input)
    : name === "read_file" ? ws.readFile(input.path, input.startLine, input.endLine)
    : `unknown tool ${name}`;
  console.log(out);
} else {
  const convo: ConversationState = { transcript: [], native: null };
  const access: RepoAccess = {
    attached: () => [ws.info.name],
    open: async () => ws,
    listAvailable: async () => `1 repository: ${ws.info.name} (local folder)`,
  };
  const provider = {
    preset: process.env.TEKI_PROVIDER ?? "anthropic",
    model: process.env.TEKI_MODEL ?? "",
    baseURL: process.env.TEKI_BASE_URL,
    apiKey: process.env.TEKI_API_KEY,
    effort: process.env.TEKI_EFFORT as "high" | undefined,
  };
  await runTurn(convo, provider, rest.join(" "), access, (e) => {
    if (e.type === "text") process.stdout.write(e.delta);
    else if (e.type === "tool_call") process.stderr.write(`\x1b[2m→ ${e.name} ${JSON.stringify(e.input)}\x1b[0m\n`);
    else if (e.type === "tool_result" && !e.ok) process.stderr.write(`\x1b[31m  ${e.summary}\x1b[0m\n`);
    else if (e.type === "notice" || e.type === "error") process.stderr.write(`\n[${e.type}] ${e.message}\n`);
    else if (e.type === "done") process.stderr.write(`\n\x1b[2m[done: ${e.provider} ${e.model}, ${e.stopReason}, in=${e.usage.input} out=${e.usage.output} cached=${e.usage.cacheRead}]\x1b[0m\n`);
  });
}
