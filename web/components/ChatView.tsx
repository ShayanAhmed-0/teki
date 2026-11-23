"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { adoptChat, loadChat, refreshSummaries, retryableText, retryLastMessage, sendMessage, stopChat, updateLocalConversation, useChat } from "@/lib/chats";
import { activeProvider, updateSettings, useSettings } from "@/lib/settings";
import type { RepoRef, SowRef } from "@/lib/types";
import { useProjectName } from "@/lib/projects";
import { analysisPrompt } from "@/lib/sows";
import { useCan, useOrgs } from "@/lib/orgs";
import { useStickToBottom } from "@/lib/useStickToBottom";
import Composer, { loadRepos } from "./Composer";
import { AssistantMessage, UserMessage } from "./Messages";
import ProjectStatus from "./ProjectStatus";
import ExportMenu from "./ExportMenu";
import { downloadFile } from "@/lib/download";
import { Icon, SidebarButton } from "./ui";
import { TekiMark } from "@/components/brand/Logo";

const SUGGESTIONS = [
  { title: "Explain the architecture", prompt: "Give me an overview of this codebase's architecture: main modules, how they connect, and the request/data flow." },
  { title: "How does auth work?", prompt: "How does authentication and authorization work? Walk me through the flow with file references." },
  { title: "Find the API routes", prompt: "List the API routes/endpoints, what each does, and where they're defined." },
  { title: "Onboard me", prompt: "I'm new to this project. How do I run it locally, and what are the most important files to read first?" },
];

/** How a fresh chat view starts: pre-attached project / SOW / repos, and optionally a prompt to send right away. */
export interface ChatStart {
  sow: SowRef | null;
  repos: RepoRef[];
  projectId: string | null;
  prompt?: string;
  /** An "Ask about TEKI" help chat. */
  help?: boolean;
}

const HELP_SUGGESTIONS = [
  { title: "How do organizations work?", prompt: "How do workspaces and organizations work in TEKI, and what should I do next in mine?" },
  { title: "Invite my team", prompt: "How do I invite my team, and what role should each person get?" },
  { title: "Why can't I see repositories?", prompt: "Why can't I see my GitHub repositories here, and how do I fix it?" },
  { title: "Move my work to the team", prompt: "How do I move my projects and SOWs from my personal workspace into a team organization?" },
];

export default function ChatView({
  chatId,
  onChatCreated,
  githubConfigured,
  sidebarHidden,
  onShowSidebar,
  onOpenSettings,
  onOpenSowLibrary,
  onOpenProject,
  onOpenOrgSetup,
  start,
}: {
  /** Opens the current workspace's settings (setup checklist). */
  onOpenOrgSetup: () => void;
  onOpenSowLibrary: () => void;
  onOpenProject: (id: string) => void;
  /** Start a new chat with this project / SOW / repos attached; runs the SOW analysis (or the prompt) right away. */
  start?: ChatStart | null;
  chatId: string | null;
  onChatCreated: (id: string) => void;
  githubConfigured: boolean;
  sidebarHidden: boolean;
  onShowSidebar: () => void;
  onOpenSettings: (tab?: "model" | "github" | "preferences") => void;
}) {
  const settings = useSettings();
  const provider = activeProvider(settings);
  const chat = useChat(chatId);
  const [draftRepos, setDraftRepos] = useState<RepoRef[]>(() => start?.repos ?? settings.lastRepos);
  const [draftSow, setDraftSow] = useState<SowRef | null>(() => start?.sow ?? null);
  const draftProjectId = start?.projectId ?? null;
  const [syncing, setSyncing] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const { scrollRef, contentRef, atBottom, scrollToBottom } = useStickToBottom<HTMLDivElement, HTMLDivElement>();

  useEffect(() => {
    if (chatId) void loadChat(chatId);
  }, [chatId]);

  // Jump to the latest message when switching chats.
  useEffect(() => {
    scrollToBottom("instant");
  }, [chatId, chat.loading, scrollToBottom]);

  const repos = chatId ? (chat.conversation?.repos ?? []) : draftRepos;

  const sow = chatId ? (chat.conversation?.sow ?? null) : draftSow;
  const projectId = chatId ? (chat.conversation?.projectId ?? null) : draftProjectId;
  const projectName = useProjectName(projectId);
  const help = chatId ? chat.conversation?.kind === "help" : Boolean(start?.help);
  // An empty workspace (no GitHub connected) explains itself instead of offering code questions.
  const [repoCount, setRepoCount] = useState<number | null>(null);
  useEffect(() => {
    if (help || !githubConfigured) return;
    let alive = true;
    loadRepos().then(
      (r) => alive && setRepoCount(r.length),
      () => alive && setRepoCount(null),
    );
    return () => {
      alive = false;
    };
  }, [help, githubConfigured]);
  const { current: org } = useOrgs();
  const canAdmin = useCan("admin");

  async function changeSow(next: SowRef | null) {
    setRepoError(null);
    if (!chatId) return setDraftSow(next);
    try {
      updateLocalConversation(await api.updateConversation(chatId, { sow: next ? { id: next.id, mode: next.mode } : null }));
    } catch (err) {
      setRepoError((err as Error).message);
    }
  }

  async function changeRepos(next: RepoRef[]) {
    setRepoError(null);
    if (!projectId) updateSettings((s) => ({ ...s, lastRepos: next })); // project chats default to the project's repos instead
    if (!chatId) {
      setDraftRepos(next);
      return;
    }
    const prev = chat.conversation;
    if (prev) updateLocalConversation({ ...prev, repos: next });
    setSyncing(true);
    try {
      updateLocalConversation(await api.updateConversation(chatId, { repos: next }));
    } catch (err) {
      if (prev) updateLocalConversation(prev);
      setRepoError((err as Error).message);
    } finally {
      setSyncing(false);
    }
  }

  async function send(text: string) {
    if (provider.problem) {
      onOpenSettings("model");
      return;
    }
    setRepoError(null);
    let id = chatId;
    if (!id) {
      setSyncing(draftRepos.length > 0);
      try {
        const c = help
          ? await api.createConversation([], null, null, "help")
          : await api.createConversation(draftRepos, draftSow ? { id: draftSow.id, mode: draftSow.mode } : null, draftProjectId);
        adoptChat(c);
        id = c.id;
        onChatCreated(c.id);
        void refreshSummaries();
      } catch (err) {
        setRepoError((err as Error).message);
        return;
      } finally {
        setSyncing(false);
      }
    }
    scrollToBottom();
    void sendMessage(id, text, provider.settings);
  }

  async function runAnalysis(rerun: boolean) {
    if (!sow || chat.busy) return;
    if (rerun && chatId) {
      try {
        updateLocalConversation(await api.updateConversation(chatId, { clearReport: true }));
      } catch (err) {
        setRepoError((err as Error).message);
        return;
      }
    }
    void send(analysisPrompt(sow.mode, sow.title, repos.length));
  }

  // Auto-run once when the view was opened from the SOW library or a project's quick actions.
  const started = useRef(false);
  useEffect(() => {
    if (!start || started.current || chatId) return;
    if (!start.prompt && !start.sow) return;
    started.current = true;
    const prompt = start.prompt;
    queueMicrotask(() => void (prompt ? send(prompt) : runAnalysis(false)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A failed last answer can be re-asked in place.
  const canRetry = Boolean(chatId) && !chat.busy && retryableText(chat.items) != null;
  function retry() {
    if (!chatId) return;
    if (provider.problem) return onOpenSettings("model");
    scrollToBottom();
    void retryLastMessage(chatId, provider.settings);
  }

  const title = chatId ? (chat.conversation?.title ?? "") : help ? "Ask about TEKI" : "New chat";
  const empty = chat.items.length === 0;

  return (
    <main className="relative flex h-full min-w-0 flex-1 flex-col bg-[radial-gradient(ellipse_at_top,rgba(2,119,189,0.04),transparent_60%)]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-zinc-800/60 px-3 sm:px-4">
        <SidebarButton sidebarHidden={sidebarHidden} onClick={onShowSidebar} />
        {help && (
          <span className="flex shrink-0 items-center gap-1.5 rounded-lg bg-brand-500/10 px-2 py-1 text-xs text-brand-200 ring-1 ring-brand-500/25">
            <Icon name="help" size={12} /> <span className="hidden sm:inline">TEKI help</span>
          </span>
        )}
        {projectId && (
          <button
            type="button"
            onClick={() => onOpenProject(projectId)}
            title="Open project"
            className="flex max-w-[35%] min-w-0 shrink-0 items-center gap-1.5 rounded-lg bg-brand-500/10 px-2 py-1 text-xs text-brand-200 ring-1 ring-brand-500/25 hover:bg-brand-500/20"
          >
            <Icon name="folder" size={12} />
            <span className="truncate">{projectName ?? "Project"}</span>
          </button>
        )}
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-200">{title}</h1>
        {chatId && !empty && (
          <ExportMenu
            compact
            label="Export chat"
            title="Download this whole chat"
            formats={["pdf", "docx", "md"]}
            onPick={(f) => downloadFile(`/api/conversations/${chatId}/export?format=${f}`, { fallbackName: `${title}.${f}` })}
          />
        )}
        <button
          type="button"
          onClick={() => onOpenSettings("model")}
          className={`flex shrink-0 items-center gap-1.5 rounded-lg border p-1.5 text-xs transition sm:max-w-[45%] sm:shrink sm:px-2.5 sm:py-1 ${
            provider.problem ? "border-amber-500/40 text-amber-300 hover:bg-amber-500/10" : "border-zinc-800 text-zinc-300 hover:bg-zinc-800"
          }`}
          title="Model settings"
        >
          <Icon name="sparkle" size={13} />
          <span className="hidden truncate sm:inline">{provider.problem ? "Set up model" : `${provider.preset.label.replace(/ \(.*\)$/, "")} · ${provider.settings.model}`}</span>
          <Icon name="chevronDown" size={12} className="hidden sm:block" />
        </button>
      </header>

      <div ref={scrollRef} className="teki-scroll min-h-0 flex-1 overflow-y-auto scroll-smooth">
        <div ref={contentRef} className="mx-auto flex w-full max-w-3xl flex-col gap-7 px-3 pt-6 pb-6 sm:px-4 sm:pt-8">
          {chat.loading && <div className="py-20 text-center text-sm text-zinc-500">Loading chat…</div>}
          {chat.error && <div className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{chat.error}</div>}

          {sow && !chat.loading && (
            <ProjectStatus sow={sow} report={chat.conversation?.report ?? null} busy={chat.busy} conversationId={chatId} onRun={(rerun) => void runAnalysis(rerun)} />
          )}

          {!chat.loading && empty && help && (
            <div className="flex flex-col items-center pt-[4vh] text-center sm:pt-[8vh]">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-white">
                <Icon name="help" size={24} />
              </div>
              <h2 className="text-xl font-semibold text-balance text-zinc-100 sm:text-2xl">Ask about TEKI</h2>
              <p className="mt-2 max-w-md text-sm text-zinc-500">
                Questions about using TEKI itself: organizations and roles, inviting people, connecting GitHub, projects, SOWs, settings. TEKI knows your current setup
                {org ? ` in “${org.name}”` : ""}.
              </p>
              <div className="mt-6 grid w-full gap-2 sm:mt-8 sm:grid-cols-2">
                {HELP_SUGGESTIONS.map((s) => (
                  <button
                    key={s.title}
                    type="button"
                    onClick={() => send(s.prompt)}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-left transition hover:border-zinc-700 hover:bg-zinc-900"
                  >
                    <div className="text-sm font-medium text-zinc-200">{s.title}</div>
                    <div className="mt-0.5 line-clamp-2 text-xs text-zinc-500">{s.prompt}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {!chat.loading && empty && !sow && !help && githubConfigured && repoCount === 0 && (
            <div className="flex flex-col items-center pt-[4vh] text-center sm:pt-[8vh]">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-800 text-zinc-300">
                <Icon name="github" size={22} />
              </div>
              <h2 className="text-xl font-semibold text-zinc-100">{org?.name ?? "This workspace"} has no repositories yet</h2>
              <p className="mt-2 max-w-md text-sm text-zinc-500">
                Each workspace has its own GitHub connections. {org?.personal ? "Connect your GitHub account" : canAdmin ? "Connect your company's GitHub account(s)" : "An admin needs to connect your company's GitHub account(s)"} to this
                workspace before TEKI can read code here.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={onOpenOrgSetup} className="flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-500">
                  <Icon name="check" /> Open setup checklist
                </button>
                <button type="button" onClick={() => onOpenSettings("github")} className="flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm text-zinc-200 hover:bg-zinc-800">
                  <Icon name="github" /> GitHub settings
                </button>
              </div>
            </div>
          )}

          {!chat.loading && empty && !sow && !help && !(githubConfigured && repoCount === 0) && (
            <div className="flex flex-col items-center pt-[4vh] text-center sm:pt-[8vh]">
              <TekiMark size={48} decorative className="mb-4" />
              <h2 className="text-xl font-semibold text-balance text-zinc-100 sm:text-2xl">
                {projectName ? `Ask about ${projectName}` : "What do you want to know about your code?"}
              </h2>
              <p className="mt-2 max-w-md text-sm text-zinc-500">
                {!githubConfigured
                  ? "Connect GitHub first, then attach repositories below. TEKI answers from the actual source."
                  : repos.length
                    ? "Ask anything. TEKI searches and reads the attached repositories and cites the exact lines."
                    : "Attach one or more repositories below, or just ask: TEKI can find the right repository on its own."}
              </p>
              {!githubConfigured ? (
                <button type="button" onClick={() => onOpenSettings("github")} className="mt-5 flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-500">
                  <Icon name="github" /> Connect GitHub
                </button>
              ) : (
                <div className="mt-6 grid w-full gap-2 sm:mt-8 sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s.title}
                      type="button"
                      onClick={() => send(s.prompt)}
                      className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-left transition hover:border-zinc-700 hover:bg-zinc-900"
                    >
                      <div className="text-sm font-medium text-zinc-200">{s.title}</div>
                      <div className="mt-0.5 line-clamp-2 text-xs text-zinc-500">{s.prompt}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {chat.items.map((it, i) =>
            it.role === "user" ? (
              <UserMessage key={it.id} item={it} />
            ) : (
              <AssistantMessage
                key={it.id}
                item={it}
                showThinking={settings.prefs.showThinking}
                expandTrace={settings.prefs.expandTrace}
                exportTitle={title || "TEKI answer"}
                onRetry={canRetry && i === chat.items.length - 1 ? retry : undefined}
              />
            ),
          )}
        </div>
      </div>

      {!atBottom && !empty && (
        <button
          type="button"
          onClick={() => scrollToBottom()}
          className="absolute bottom-36 left-1/2 sm:bottom-40 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/95 px-3 py-1.5 text-xs text-zinc-200 shadow-lg backdrop-blur hover:bg-zinc-800"
        >
          <Icon name="arrowDown" size={13} /> {chat.busy ? "Follow answer" : "Jump to latest"}
        </button>
      )}

      {repoError && (
        <div className="mx-auto w-full max-w-3xl px-3 sm:px-4">
          <p className="mb-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{repoError}</p>
        </div>
      )}

      <Composer
        key={chatId ?? "draft"}
        repos={repos}
        onReposChange={changeRepos}
        syncing={syncing}
        busy={chat.busy}
        disabledReason={provider.problem}
        enterToSend={settings.prefs.enterToSend}
        githubConfigured={githubConfigured}
        onSend={send}
        onStop={() => chatId && stopChat(chatId)}
        onConnectGitHub={() => onOpenSettings("github")}
        sow={sow}
        onSowChange={changeSow}
        onOpenSowLibrary={onOpenSowLibrary}
        help={help}
      />
    </main>
  );
}
