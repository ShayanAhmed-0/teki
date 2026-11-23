"use client";

import { use, useEffect, useState } from "react";
import { browser } from "react-dom";
import { ApiError, api, auth } from "@/lib/api";
import { refreshSummaries } from "@/lib/chats";
import { initOrgs } from "@/lib/orgs";
import { activeProvider, initSettings, setKeyOwner, useSettings } from "@/lib/settings";
import type { Status, User } from "@/lib/types";
import ChatView, { type ChatStart } from "./ChatView";
import OrgModal, { CreateOrgModal, InviteAcceptModal, type OrgTab } from "./OrgModal";
import ProjectView from "./ProjectView";
import SettingsModal, { type SettingsTab } from "./SettingsModal";
import Sidebar from "./Sidebar";
import SowLibrary from "./SowLibrary";

type Boot = { ok: true; status: Status; user: User } | { ok: false; error: string } | { ok: "signed-out" };

// Fetched once per page load in the browser.
let bootPromise: Promise<Boot> | null = null;
function boot(): Promise<Boot> {
  bootPromise ??= (async (): Promise<Boot> => {
    try {
      let user: User;
      try {
        user = await auth.me();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return { ok: "signed-out" };
        throw err;
      }
      setKeyOwner(user.id);
      // Pick the organization first: every later request is scoped to it.
      await initOrgs(user.id);
      const [status, providers] = await Promise.all([api.status(), api.providers()]);
      await Promise.all([initSettings(providers), refreshSummaries()]);
      return { ok: true, status, user };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  })();
  return bootPromise;
}

export default function TekiApp() {
  // Reads browser storage and the URL, so it renders only in the browser (fallback: the Suspense boundary in page.tsx).
  use(browser("TEKI reads settings and API keys from browser storage."));
  const result = use(boot());
  if (result.ok === "signed-out") return <GoToLogin />;
  if (!result.ok) return <BackendDown error={result.error} />;
  return <Shell status={result.status} user={result.user} />;
}

function GoToLogin() {
  useEffect(() => {
    const here = window.location.pathname + window.location.search;
    window.location.replace(here === "/app" ? "/login" : `/login?next=${encodeURIComponent(here)}`);
  }, []);
  return <div className="flex h-full items-center justify-center text-sm text-zinc-500">Redirecting to sign in…</div>;
}

function readUrl(): { chat: string | null; project: string | null; installed: string | null; settings: string | null; authError: string | null; invite: string | null; org: string | null } {
  const q = new URLSearchParams(window.location.search);
  return { chat: q.get("c"), project: q.get("p"), installed: q.get("installed"), settings: q.get("settings"), authError: q.get("auth_error"), invite: q.get("invite"), org: q.get("org") };
}

function Shell({ status, user }: { status: Status; user: User }) {
  const settings = useSettings();
  const provider = activeProvider(settings);
  const [initial] = useState(readUrl);
  const [chatId, setChatId] = useState<string | null>(initial.chat);
  /** Project page being shown instead of a chat. */
  const [projectId, setProjectId] = useState<string | null>(initial.chat ? null : initial.project);
  /** Bumped for "New chat" so the view starts fresh (draft repos, scroll, composer). */
  const [viewKey, setViewKey] = useState(0);
  /** Desktop: sidebar collapsed. Phones always start with it closed (it opens as a drawer, see navOpen). */
  const [sidebarHidden, setSidebarHidden] = useState(false);
  /** Phones/narrow windows: the sidebar drawer is open. */
  const [navOpen, setNavOpen] = useState(false);
  const [sowLibraryOpen, setSowLibraryOpen] = useState(false);
  // A just-created organization opens on its setup checklist (/app?org=setup).
  const [orgModalOpen, setOrgModalOpen] = useState(initial.org === "setup");
  const [orgTab, setOrgTab] = useState<OrgTab>("overview");
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [invite, setInvite] = useState<string | null>(initial.invite);
  const [start, setStart] = useState<ChatStart | null>(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(
    initial.authError
      ? "account"
      : (["account", "model", "github", "preferences"] as const).find((t) => t === initial.settings) ??
          (initial.installed || !status.githubConfigured ? "github" : "model"),
  );
  // Open settings right away after installing the GitHub App, or when the model isn't configured yet.
  const [settingsOpen, setSettingsOpen] = useState(
    () => Boolean(initial.installed || initial.settings || initial.authError) || Boolean(provider.problem),
  );

  // Keep ?c=<id> / ?p=<id> in the URL so reloads and links reopen the same chat or project.
  useEffect(() => {
    const url = projectId ? `/app?p=${projectId}` : chatId ? `/app?c=${chatId}` : "/app";
    if (window.location.pathname + window.location.search !== url) window.history.replaceState(null, "", url);
  }, [chatId, projectId]);

  // Keyboard: Ctrl/Cmd+Shift+O new chat, Ctrl/Cmd+, settings, Escape closes the phone drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === "Escape" && navOpen) {
        setNavOpen(false);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        newChat();
      } else if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function newChat() {
    startChat(null);
  }

  /** Open a fresh chat view, optionally pre-attached to a project / SOW / repos (and auto-sending a prompt). */
  function startChat(s: ChatStart | null) {
    setNavOpen(false);
    setProjectId(null);
    setChatId(null);
    setStart(s);
    setViewKey((k) => k + 1);
  }

  function openChat(id: string) {
    setNavOpen(false);
    setProjectId(null);
    setStart(null);
    setChatId(id);
  }

  function openProject(id: string) {
    setNavOpen(false);
    setChatId(null);
    setStart(null);
    setProjectId(id);
  }

  /** "Ask about TEKI": a help chat, optionally sending a first question right away. */
  function askTeki(prompt?: string) {
    setOrgModalOpen(false);
    startChat({ help: true, prompt, repos: [], sow: null, projectId: null });
  }

  function openOrg(tab: OrgTab = "overview") {
    setNavOpen(false);
    setOrgTab(tab);
    setOrgModalOpen(true);
  }

  function openSettings(tab?: SettingsTab) {
    if (tab) setSettingsTab(tab);
    setNavOpen(false);
    setSettingsOpen(true);
  }

  function openSowLibrary() {
    setNavOpen(false);
    setSowLibraryOpen(true);
  }

  /** The header menu button: opens the drawer on phones, un-collapses the sidebar on desktop. */
  function showSidebar() {
    if (isDesktop()) setSidebarHidden(false);
    else setNavOpen(true);
  }

  function hideSidebar() {
    if (isDesktop()) setSidebarHidden(true);
    else setNavOpen(false);
  }

  return (
    <div className="flex h-full overflow-hidden">
      {/* Phones: the sidebar is an off-canvas drawer over a dimmed backdrop. Desktop (md+): a column, collapsible. */}
      <div
        aria-hidden
        onClick={() => setNavOpen(false)}
        className={`fixed inset-0 z-40 bg-black/60 transition-opacity duration-200 md:hidden ${navOpen ? "opacity-100" : "pointer-events-none opacity-0"}`}
      />
      <div
        className={`fixed inset-y-0 left-0 z-50 h-full w-[min(18rem,86vw)] shadow-2xl shadow-black/60 transition-[translate,visibility] duration-200 ease-out md:static md:z-auto md:w-auto md:translate-x-0 md:shadow-none md:transition-none ${
          navOpen ? "translate-x-0" : "invisible -translate-x-full md:visible"
        } ${sidebarHidden ? "md:hidden" : ""}`}
      >
        <Sidebar
          activeId={projectId ? null : chatId}
          activeProjectId={projectId}
          onOpenProject={openProject}
          onOpenOrg={() => openOrg()}
          onCreateOrg={() => (setNavOpen(false), setCreateOrgOpen(true))}
          onAskTeki={askTeki}
          status={status}
          user={user}
          modelLabel={provider.problem ? "Set up a model" : `${provider.preset.label.replace(/ \(.*\)$/, "")} · ${provider.settings.model}`}
          modelProblem={Boolean(provider.problem)}
          onSelect={openChat}
          onNewChat={newChat}
          onOpenSowLibrary={openSowLibrary}
          onOpenSettings={openSettings}
          onCollapse={hideSidebar}
        />
      </div>
      {projectId ? (
        <ProjectView
          key={projectId}
          projectId={projectId}
          userId={user.id}
          githubConfigured={status.githubConfigured}
          sidebarHidden={sidebarHidden}
          onShowSidebar={showSidebar}
          onOpenChat={openChat}
          onStartChat={(s) => startChat({ projectId: s.projectId, repos: s.repos, sow: s.sow ?? null, prompt: s.prompt })}
          onDeleted={newChat}
        />
      ) : (
        <ChatView
          key={viewKey}
          chatId={chatId}
          onChatCreated={setChatId}
          githubConfigured={status.githubConfigured}
          sidebarHidden={sidebarHidden}
          onShowSidebar={showSidebar}
          onOpenSettings={openSettings}
          onOpenSowLibrary={openSowLibrary}
          onOpenProject={openProject}
          onOpenOrgSetup={() => openOrg("overview")}
          start={start}
        />
      )}
      <SowLibrary
        open={sowLibraryOpen}
        onClose={() => setSowLibraryOpen(false)}
        githubConfigured={status.githubConfigured}
        onStart={(s) => {
          setSowLibraryOpen(false);
          startChat({ sow: { id: s.sow.id, title: s.sow.title, mode: s.mode }, repos: s.repos, projectId: s.sow.projectId });
        }}
      />
      <OrgModal
        open={orgModalOpen}
        onClose={() => setOrgModalOpen(false)}
        user={user}
        tab={orgTab}
        onTab={setOrgTab}
        onOpenGitHub={() => {
          setOrgModalOpen(false);
          openSettings("github");
        }}
        onAskHelp={askTeki}
      />
      <CreateOrgModal open={createOrgOpen} onClose={() => setCreateOrgOpen(false)} />
      {invite && <InviteAcceptModal token={invite} user={user} onClose={() => setInvite(null)} />}
      <SettingsModal
        open={settingsOpen}
        tab={settingsTab}
        onTab={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
        status={status}
        user={user}
        installResult={initial.installed}
        authError={initial.authError}
      />
    </div>
  );
}

/** Same breakpoint as Tailwind md: (768px), where the sidebar stops being a drawer. */
function isDesktop() {
  return window.matchMedia("(min-width: 768px)").matches;
}

function BackendDown({ error }: { error: string }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-md rounded-2xl border border-red-500/30 bg-red-500/5 p-6 text-sm">
        <h1 className="text-lg font-semibold text-zinc-100">TEKI backend unavailable</h1>
        <p className="mt-2 text-zinc-400">{error}</p>
        <p className="mt-3 text-zinc-400">
          Start it from the repo root with <code className="rounded bg-zinc-800 px-1">npm run dev</code> (or{" "}
          <code className="rounded bg-zinc-800 px-1">npm run dev:all</code>), then reload.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-4 rounded-md bg-zinc-800 px-3 py-1.5 font-medium text-zinc-100 hover:bg-zinc-700"
        >
          Reload
        </button>
      </div>
    </div>
  );
}
