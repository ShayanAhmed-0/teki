"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, auth } from "@/lib/api";
import { removeChat, updateLocalConversation, useBusyIds, useSummaries } from "@/lib/chats";
import { ROLE_INFO, switchOrg, useCan, useOrgs } from "@/lib/orgs";
import { upsertProjectLocal, useProjects } from "@/lib/projects";
import type { ConversationSummary, ProjectSummary, Status, User } from "@/lib/types";
import { Icon, Modal, inputCls, labelCls } from "./ui";
import { TekiMark, TekiWordmark } from "@/components/brand/Logo";

function groupLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((today.getTime() - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return "Previous 7 days";
  if (diffDays < 30) return "Previous 30 days";
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

export default function Sidebar({
  activeId,
  activeProjectId,
  onOpenProject,
  onOpenOrg,
  onCreateOrg,
  onAskTeki,
  status,
  user,
  modelLabel,
  modelProblem,
  onSelect,
  onNewChat,
  onOpenSowLibrary,
  onOpenSettings,
  onCollapse,
}: {
  onOpenSowLibrary: () => void;
  activeId: string | null;
  activeProjectId: string | null;
  onOpenProject: (id: string) => void;
  onOpenOrg: () => void;
  onCreateOrg: () => void;
  /** Start an "Ask about TEKI" help chat (optionally with a first question). */
  onAskTeki: (prompt?: string) => void;
  status: Status;
  user: User;
  modelLabel: string;
  modelProblem: boolean;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onOpenSettings: (tab?: "model" | "github" | "preferences") => void;
  onCollapse: () => void;
}) {
  const summaries = useSummaries();
  const busyIds = useBusyIds();
  const projects = useProjects();
  const canEdit = useCan("member");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const visibleProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (projects ?? []).filter(
      (p) =>
        !q ||
        [p.name, p.client, p.description, ...p.tags, ...p.repos.map((r) => r.fullName), ...p.links.map((l) => l.url)].some((s) =>
          (s ?? "").toLowerCase().includes(q),
        ),
    );
    return q || showAllProjects ? list : list.slice(0, 6);
  }, [projects, query, showAllProjects]);
  const projectNames = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.name])), [projects]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? summaries.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.repos.some((r) => r.fullName.toLowerCase().includes(q)) ||
            Boolean(s.projectId && projectNames.get(s.projectId)?.toLowerCase().includes(q)),
        )
      : summaries;
    const out: { label: string; items: ConversationSummary[] }[] = [];
    for (const s of filtered) {
      const label = groupLabel(s.updatedAt);
      const g = out.at(-1);
      if (g?.label === label) g.items.push(s);
      else out.push({ label, items: [s] });
    }
    return out;
  }, [summaries, query, projectNames]);

  return (
    <aside className="flex h-full w-full shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950 md:w-72">
      <div className="flex items-center justify-between px-4 pt-4 pb-3">
        <div>
          {/* Small screens: the square icon. Larger screens: the TEKI wordmark on its own (same rule as the landing nav). */}
          <TekiMark size={30} title="TEKI" className="sm:hidden" />
          <TekiWordmark height={20} className="hidden sm:block" />
          <div className="mt-1.5 text-[10px] tracking-wide text-zinc-500">Technically Eligible Knowledge Interface</div>
        </div>
        <button type="button" onClick={onCollapse} title="Hide sidebar" aria-label="Hide sidebar" className="rounded-md p-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 md:p-1.5 md:text-zinc-500">
          <Icon name="x" size={18} className="md:hidden" />
          <Icon name="sidebar" className="hidden md:block" />
        </button>
      </div>

      <div className="flex flex-col gap-2 px-3">
        <OrgSwitcher onOpenOrg={onOpenOrg} onCreateOrg={onCreateOrg} onAskTeki={onAskTeki} />
        <button
          type="button"
          onClick={onNewChat}
          className="flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white shadow-sm shadow-brand-900/40 hover:bg-brand-500"
        >
          <Icon name="plus" /> New chat
        </button>
        <button
          type="button"
          onClick={onOpenSowLibrary}
          className="flex items-center justify-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-sm text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900"
        >
          <Icon name="file" /> Scope of work (SOW)
        </button>
        <button
          type="button"
          onClick={() => onAskTeki()}
          title="Questions about using TEKI: organizations, roles, GitHub, projects…"
          className="flex items-center justify-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-sm text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900"
        >
          <Icon name="help" /> Ask about TEKI
        </button>
        <div className="relative">
          <Icon name="search" size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-zinc-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats & projects"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900/70 py-1.5 pr-2 pl-8 text-sm text-zinc-200 placeholder:text-zinc-500 outline-none focus:border-zinc-700"
          />
        </div>
      </div>

      <nav className="teki-scroll mt-3 min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <div className="mb-3">
          <div className="sticky top-0 z-10 flex items-center justify-between bg-zinc-950/95 px-2 py-1 backdrop-blur">
            <span className="text-[11px] font-medium tracking-wide text-zinc-500">Projects</span>
            {canEdit && (
              <button type="button" onClick={() => setCreating(true)} title="New project" aria-label="New project" className="rounded p-1.5 text-zinc-500 md:p-0.5 hover:bg-zinc-800 hover:text-zinc-200">
                <Icon name="plus" size={13} />
              </button>
            )}
          </div>
          {projects?.length === 0 && !canEdit && <p className="px-3 py-1 text-xs text-zinc-600">No projects yet.</p>}
          {projects?.length === 0 && canEdit && (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="mx-1 mt-1 w-[calc(100%-0.5rem)] rounded-lg border border-dashed border-zinc-800 px-3 py-2 text-left text-xs text-zinc-500 hover:border-zinc-700 hover:text-zinc-300"
            >
              Create a project to keep its SOW, repos, live links and screenshots together.
            </button>
          )}
          <ul className="flex flex-col gap-0.5">
            {visibleProjects.map((p) => (
              <ProjectRow key={p.id} project={p} active={p.id === activeProjectId} onSelect={() => onOpenProject(p.id)} />
            ))}
          </ul>
          {!query && (projects?.length ?? 0) > 6 && (
            <button type="button" onClick={() => setShowAllProjects((v) => !v)} className="px-3 py-1 text-[11px] text-zinc-500 hover:text-zinc-300">
              {showAllProjects ? "Show fewer" : `Show all ${projects!.length}`}
            </button>
          )}
        </div>
        {groups.length === 0 && (
          <p className="px-3 py-6 text-center text-xs text-zinc-500">{query ? "No chats match." : "Your chats will appear here."}</p>
        )}
        {groups.map((g) => (
          <div key={g.label} className="mb-3">
            <div className="sticky top-0 z-10 bg-zinc-950/95 px-2 py-1 text-[11px] font-medium tracking-wide text-zinc-500 backdrop-blur">
              {g.label}
            </div>
            <ul className="flex flex-col gap-0.5">
              {g.items.map((s) => (
                <ChatRow key={s.id} summary={s} projectName={s.projectId ? projectNames.get(s.projectId) : undefined} active={s.id === activeId} busy={busyIds.includes(s.id)} onSelect={() => onSelect(s.id)} onDeleted={() => s.id === activeId && onNewChat()} />
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="flex flex-col gap-1 border-t border-zinc-800/80 p-2">
        <button
          type="button"
          onClick={() => onOpenSettings("model")}
          className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-zinc-300 hover:bg-zinc-900"
        >
          <Icon name="sparkle" className={modelProblem ? "text-amber-400" : "text-brand-400"} />
          <span className="min-w-0 flex-1 truncate">{modelLabel}</span>
          {modelProblem && <span className="h-2 w-2 rounded-full bg-amber-400" />}
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings("github")}
          className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-zinc-300 hover:bg-zinc-900"
        >
          <Icon name="github" className="text-zinc-400" />
          <span className="min-w-0 flex-1 truncate">{status.githubConfigured ? (status.appSlug ?? "GitHub connected") : "Connect GitHub"}</span>
          <span className={`h-2 w-2 rounded-full ${status.githubConfigured ? "bg-emerald-500" : "bg-amber-400"}`} />
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings()}
          className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-zinc-300 hover:bg-zinc-900"
        >
          <Icon name="settings" className="text-zinc-400" /> Settings
        </button>
        <UserMenu user={user} />
      </div>
      <NewProjectModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          onOpenProject(id);
        }}
      />
    </aside>
  );
}

function OrgSwitcher({ onOpenOrg, onCreateOrg, onAskTeki }: { onOpenOrg: () => void; onCreateOrg: () => void; onAskTeki: (prompt?: string) => void }) {
  const { orgs, current } = useOrgs();
  const [open, setOpen] = useState(false);
  const [switching, setSwitching] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  if (!current) return null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5 text-left hover:border-zinc-700"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-brand-600 text-[11px] font-bold text-white">
          {current.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-zinc-100">{current.name}</span>
          <span className="block text-[10px] text-zinc-500">{current.personal ? "Personal workspace" : `Team organization · ${ROLE_INFO[current.role].label}`}</span>
        </span>
        <Icon name="chevronDown" size={14} className="text-zinc-500" />
      </button>
      {open && (
        <div className="absolute top-full right-0 left-0 z-40 mt-1 rounded-xl border border-zinc-800 bg-zinc-950 p-1 shadow-2xl">
          <div className="teki-scroll max-h-72 overflow-y-auto">
            {[
              { label: "Personal", hint: "Just you", list: orgs.filter((o) => o.personal) },
              { label: "Team organizations", hint: "Shared with your team", list: orgs.filter((o) => !o.personal) },
            ].map((g) => (
              <div key={g.label} className="mb-1">
                <div className="flex items-baseline justify-between px-2 pt-1.5 pb-1 text-[11px]">
                  <span className="font-medium text-zinc-400">{g.label}</span>
                  <span className="text-zinc-600">{g.hint}</span>
                </div>
                {g.list.length === 0 && <p className="px-2 pb-1 text-[11px] text-zinc-600">None yet. Create one below to work with your team.</p>}
                {g.list.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    disabled={Boolean(switching)}
                    onClick={async () => {
                      if (o.id === current.id) return setOpen(false);
                      setSwitching(o.id);
                      await switchOrg(o.id).catch(() => setSwitching(null));
                    }}
                    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${o.id === current.id ? "bg-brand-600/15 text-zinc-100" : "text-zinc-300 hover:bg-zinc-800"}`}
                  >
                    <Icon name={o.personal ? "user" : "users"} size={13} className="shrink-0 text-zinc-500" />
                    <span className="min-w-0 flex-1 truncate">{o.name}</span>
                    <span className="text-[10px] text-zinc-500">
                      {switching === o.id ? "switching…" : o.personal ? "" : `${ROLE_INFO[o.role].label} · ${o.members} ${o.members === 1 ? "person" : "people"}`}
                    </span>
                    {o.id === current.id && <Icon name="check" size={12} className="text-brand-300" />}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="mt-1 border-t border-zinc-800 pt-1">
            <button type="button" onClick={() => (setOpen(false), onOpenOrg())} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-zinc-300 hover:bg-zinc-800">
              <Icon name="settings" size={14} className="text-zinc-500" /> {current.personal ? "Workspace settings" : "Organization settings"}
            </button>
            <button type="button" onClick={() => (setOpen(false), onCreateOrg())} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-zinc-300 hover:bg-zinc-800">
              <Icon name="plus" size={14} className="text-zinc-500" /> Create a team organization
            </button>
            <button
              type="button"
              onClick={() => (setOpen(false), onAskTeki("How do workspaces and organizations work in TEKI, and what should I do next in mine?"))}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-zinc-300 hover:bg-zinc-800"
            >
              <Icon name="help" size={14} className="text-zinc-500" /> How do organizations work?
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ProjectRow({ project, active, onSelect }: { project: ProjectSummary; active: boolean; onSelect: () => void }) {
  const meta = [
    project.client,
    project.links.some((l) => l.kind === "live") ? "live" : "",
    project.counts.screenshots ? `${project.counts.screenshots} shot${project.counts.screenshots === 1 ? "" : "s"}` : "",
    project.counts.chats ? `${project.counts.chats} chat${project.counts.chats === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={`flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm transition ${active ? "bg-zinc-800/80 text-zinc-100" : "text-zinc-300 hover:bg-zinc-900"}`}
      >
        <Icon name="folder" size={14} className={active ? "shrink-0 text-brand-300" : "shrink-0 text-zinc-500"} />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{project.name}</span>
          {meta.length > 0 && <span className="block truncate text-[11px] text-zinc-500">{meta.join(" · ")}</span>}
        </span>
      </button>
    </li>
  );
}

function NewProjectModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setSaving(true);
    setError(null);
    try {
      let link = url.trim();
      if (link && !/^https?:\/\//i.test(link)) link = `https://${link}`;
      const p = await api.createProject({
        name: name.trim(),
        client: client.trim(),
        description: description.trim(),
        ...(link ? { links: [{ label: "Live site", url: link, kind: "live" as const }] } : {}),
      });
      upsertProjectLocal(p);
      setName("");
      setClient("");
      setDescription("");
      setUrl("");
      onCreated(p.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New project">
      <form
        className="flex flex-col gap-4 p-4 sm:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void create();
        }}
      >
        <label className={labelCls}>
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme customer portal" className={inputCls} />
        </label>
        <label className={labelCls}>
          <span>
            Client <span className="font-normal text-zinc-600">(optional)</span>
          </span>
          <input value={client} onChange={(e) => setClient(e.target.value)} placeholder="Acme Inc." className={inputCls} />
        </label>
        <label className={labelCls}>
          <span>
            Live link <span className="font-normal text-zinc-600">(optional)</span>
          </span>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://portal.acme.com" className={inputCls} />
        </label>
        <label className={labelCls}>
          <span>
            Description <span className="font-normal text-zinc-600">(optional)</span>
          </span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="What it does, main features, tech stack…" className={`${inputCls} resize-y`} />
        </label>
        <p className="text-xs text-zinc-500">Next you can attach repositories, a SOW, screenshots and documents.</p>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800">
            Cancel
          </button>
          <button type="submit" disabled={!name.trim() || saving} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50">
            {saving ? "Creating…" : "Create project"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ChatRow({
  summary,
  projectName,
  active,
  busy,
  onSelect,
  onDeleted,
}: {
  summary: ConversationSummary;
  projectName?: string;
  active: boolean;
  busy: boolean;
  onSelect: () => void;
  onDeleted: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(summary.title);
  const [confirming, setConfirming] = useState(false);

  async function rename() {
    setEditing(false);
    const t = title.trim();
    if (!t || t === summary.title) return setTitle(summary.title);
    updateLocalConversation(await api.updateConversation(summary.id, { title: t }));
  }

  async function remove() {
    await api.deleteConversation(summary.id);
    removeChat(summary.id);
    onDeleted();
  }

  const repoHint = summary.repos.length === 0 ? "" : summary.repos.length === 1 ? summary.repos[0]!.fullName.split("/")[1] : `${summary.repos.length} repos`;

  return (
    <li
      className={`group relative flex items-center rounded-lg text-sm transition ${
        active ? "bg-zinc-800/80 text-zinc-100" : "text-zinc-300 hover:bg-zinc-900"
      }`}
      onMouseLeave={() => setConfirming(false)}
    >
      {editing ? (
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => {
            if (e.key === "Enter") void rename();
            if (e.key === "Escape") {
              setTitle(summary.title);
              setEditing(false);
            }
          }}
          className="m-1 w-full rounded-md border border-brand-500 bg-zinc-900 px-2 py-1 text-sm outline-none"
        />
      ) : (
        <button type="button" onClick={onSelect} className={`flex min-w-0 flex-1 flex-col items-start px-3 py-2 text-left ${active ? "touch:pr-20" : ""}`}>
          <span className="flex w-full items-center gap-1.5">
            {busy && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-brand-400" />}
            <span className="truncate">{summary.title}</span>
          </span>
          {summary.kind === "help" ? (
            <span className="flex w-full items-center gap-1 truncate text-[11px] text-zinc-500">
              <Icon name="help" size={10} className="shrink-0 text-brand-400" /> Ask about TEKI
            </span>
          ) : (repoHint || summary.sow || projectName) && (
            <span className="flex w-full items-center gap-1 truncate text-[11px] text-zinc-500">
              {projectName ? (
                <Icon name="folder" size={10} className="shrink-0 text-brand-400" />
              ) : (
                summary.sow && <Icon name="file" size={10} className="shrink-0 text-brand-400" />
              )}
              <span className="truncate">{[projectName, summary.sow?.title, projectName ? "" : repoHint].filter(Boolean).join(" · ")}</span>
            </span>
          )}
        </button>
      )}
      {!editing && (
        <div className={`absolute right-1 flex items-center gap-0.5 rounded-md bg-inherit pl-2 ${confirming ? "flex" : `hidden group-hover:flex ${active ? "touch:flex" : ""}`}`}>
          {confirming ? (
            <button type="button" onClick={remove} className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-500">
              Delete
            </button>
          ) : (
            <>
              <button type="button" title="Rename" onClick={() => setEditing(true)} className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100">
                <Icon name="pencil" size={13} />
              </button>
              <button
                type="button"
                title="Delete"
                disabled={busy}
                onClick={() => setConfirming(true)}
                className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-700 hover:text-red-400 disabled:opacity-40"
              >
                <Icon name="trash" size={13} />
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function UserMenu({ user }: { user: User }) {
  const [signingOut, setSigningOut] = useState(false);
  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="mt-1 flex items-center gap-2.5 rounded-lg border-t border-zinc-800/80 px-2 pt-3 pb-1">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-semibold text-zinc-200">{initials || "?"}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 truncate text-sm text-zinc-200">
          {user.name}
          {user.role === "admin" && <span className="rounded bg-brand-500/15 px-1 text-[10px] font-medium text-brand-300">admin</span>}
        </div>
        <div className="truncate text-[11px] text-zinc-500">{user.email}</div>
      </div>
      <button
        type="button"
        title="Sign out"
        disabled={signingOut}
        onClick={async () => {
          setSigningOut(true);
          await auth.logout().catch(() => {});
          // Full reload (not client navigation) so no in-memory chat state survives into the next session.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.assign("/");
        }}
        className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
      >
        <Icon name="logout" size={15} />
      </button>
    </div>
  );
}
