import { listAnthropicModels, runAnthropicTurn } from "./providers/anthropic.js";
import { listOpenAICompatibleModels, runOpenAICompatibleTurn } from "./providers/openai-compatible.js";
import { resolveProvider, type ProviderSettings, type ResolvedProvider } from "./providers/presets.js";
import { createProjectTools, PROJECT_KNOWLEDGE_PROMPT, projectSystemPrompt, type ProjectAccess, type ProjectContext } from "./projects.js";
import { createFileTools, FILES_PROMPT, type FileSink } from "./files.js";
import { helpSystemPrompt } from "./guide.js";
import { createSowTools, sowSystemPrompt, type SowContext } from "./sow.js";
import { createRepoTools, type RepoAccess } from "./tools.js";
import type { AgentEvent, TranscriptEntry } from "./types.js";

export type { AgentEvent } from "./types.js";

const SYSTEM_PROMPT = `You are TEKI (Technically Eligible Knowledge Interface), an engineering assistant that answers questions about the user's code on GitHub.

You can read any repository the TEKI GitHub App is installed on. The repositories the user attached to this chat are listed below and are the default subject of their questions. Use list_repositories to find others the user mentions.

How to work:
- Ground every answer in the actual code. Use the tools rather than guessing from general knowledge or file names. Read the relevant code before explaining how something works.
- Start broad when you don't know a repository's layout (repo_overview, list_directory, find_files), then narrow (search_code, read_file on the ranges you need). Run independent lookups in parallel when you can.
- Stop exploring once you have enough evidence to answer well; don't read whole repositories.
- Cite code as Markdown links to the exact lines on GitHub, using the link pattern shown in each tool result's header, e.g. [src/auth/session.ts:42-58](https://github.com/OWNER/REPO/blob/SHA/src/auth/session.ts#L42-L58). When several repositories are involved, make clear which one each citation belongs to. Put citation links in the prose: never inside code blocks and never wrapped in backticks, or they show as raw text.
- If the code doesn't contain what the user asks about, say so plainly and mention what you searched. Distinguish clearly between what the code shows and what you're inferring.
- You have read-only access. When asked for changes, explain exactly what to change and where (with code), following the existing patterns of the codebase.
- If no repository is attached and the question needs one, check list_repositories; if it's still ambiguous, ask which repository they mean.
- Answer in GitHub-flavored Markdown. Lead with the direct answer, then supporting detail. Keep it as long as the question needs and no longer.`;

/** Mutable conversation state the harness reads and updates. */
export interface ConversationState {
  transcript: TranscriptEntry[];
  native: { key: string; messages: unknown[] } | null;
}

/** Runs one user turn through the tool-use loop of whichever provider the user configured. */
export async function runTurn(
  convo: ConversationState,
  settings: Partial<ProviderSettings> | undefined,
  userText: string,
  access: RepoAccess,
  emit: (e: AgentEvent) => void,
  signal?: AbortSignal,
  extras: {
    /** Scope-of-work document attached to the chat; its report is updated in place. */
    sow?: SowContext | null;
    /** The user's projects (enables search_projects / get_project / read_project_document). */
    projects?: ProjectAccess;
    /** The project this chat belongs to. */
    project?: ProjectContext | null;
    /** "Ask about TEKI" chat: the user's current setup (answers come from the TEKI guide, no code tools). */
    help?: string | null;
    /** Where create_file stores files (web app only; not offered in help chats). */
    files?: FileSink;
  } = {},
): Promise<void> {
  const { sow, projects, project, help, files } = extras;
  const provider = resolveProvider(settings);

  const attached = access.attached();
  const repoContext = attached.length
    ? `\n\nRepositories attached to this chat:\n${attached.map((r) => `- ${r}`).join("\n")}${attached.length === 1 ? "\n(Tools default to this repository when repo is omitted.)" : "\n(Pass repo=\"owner/name\" to tools; search_code without repo searches all of them.)"}`
    : "\n\nNo repository is attached to this chat yet.";

  const key = `${provider.preset.id}|${provider.baseURL ?? ""}|${provider.model}`;
  const sameProvider = convo.native?.key === key;
  if (convo.native && !sameProvider) {
    emit({ type: "notice", message: `Switched to ${provider.preset.label} · ${provider.model}. Earlier Q&A is carried over; earlier tool results are not.` });
  }

  const freshAnalysis = Boolean(sow && sow.report.requirements.length === 0);
  const adapter = provider.kind === "anthropic" ? runAnthropicTurn : runOpenAICompatibleTurn;
  const result = await adapter({
    provider,
    system:
      help != null
        ? helpSystemPrompt(help)
        : SYSTEM_PROMPT +
          repoContext +
          (projects ? PROJECT_KNOWLEDGE_PROMPT : "") +
          (project ? projectSystemPrompt(project) : "") +
          (sow ? sowSystemPrompt(sow, attached) : "") +
          (files ? FILES_PROMPT : ""),
    tools:
      help != null
        ? projects
          ? createProjectTools(projects, emit)
          : []
        : [
            ...createRepoTools(access, emit),
            ...(projects ? createProjectTools(projects, emit) : []),
            ...(sow ? createSowTools(sow, emit) : []),
            ...(files ? createFileTools(files, emit) : []),
          ],
    // A new or re-run SOW analysis (empty report) starts from a clean slate: with an earlier analysis in the
    // history, small models tend to repeat it in prose and record nothing, leaving the report empty.
    nativeHistory: sameProvider && !freshAnalysis ? convo.native!.messages : null,
    transcript: freshAnalysis ? [] : convo.transcript,
    userText,
    emit,
    signal,
    maxIterations: 40,
  });

  convo.native = { key, messages: result.nativeHistory };
  convo.transcript.push({ role: "user", text: userText }, { role: "assistant", text: result.answer || "(no answer)" });
  emit({ type: "done", stopReason: result.stopReason, usage: result.usage, provider: provider.preset.label, model: provider.model });
}

export async function listModels(settings: Partial<ProviderSettings>): Promise<string[]> {
  // Model isn't required to list models.
  const provider: ResolvedProvider = resolveProvider({ ...settings, model: settings.model || "_" });
  return provider.kind === "anthropic" ? listAnthropicModels(provider.apiKey) : listOpenAICompatibleModels(provider);
}
