"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useSummaries } from "@/lib/chats";
import { ROLE_INFO, switchOrg, useCan, useOrgs } from "@/lib/orgs";
import { formatBytes, LINK_KINDS, loadProject, projectPrompt, refreshProjects, removeProjectLocal, setProjectDetailLocal, upsertProjectLocal, useProject } from "@/lib/projects";
import { MODE_LABELS, refreshSows, useSows } from "@/lib/sows";
import type { OrgMember, Project, ProjectDetail, ProjectFile, ProjectLink, ProjectLinkKind, ProjectMoveResult, ProjectPatch, RepoRef, SowMode, SowSummary } from "@/lib/types";
import { RepoPicker } from "./Composer";
import { Select } from "./Select";
import { Icon, inputCls, type IconName, SidebarButton } from "./ui";

export interface ProjectChatStart {
  projectId: string;
  repos: RepoRef[];
  sow?: { id: string; title: string; mode: SowMode } | null;
  prompt?: string;
}

/** True for viewers: shared project content is shown read-only. */
const ReadOnly = createContext(false);
const useReadOnly = () => useContext(ReadOnly);

const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp";
const SOW_ACCEPT = ".pdf,.docx,.md,.markdown,.txt,.text,.html,.htm,.rtf";

export default function ProjectView({
  projectId,
  userId,
  githubConfigured,
  sidebarHidden,
  onShowSidebar,
  onOpenChat,
  onStartChat,
  onDeleted,
}: {
  projectId: string;
  userId: string;
  githubConfigured: boolean;
  sidebarHidden: boolean;
  onShowSidebar: () => void;
  onOpenChat: (id: string) => void;
  onStartChat: (s: ProjectChatStart) => void;
  onDeleted: () => void;
}) {
  const project = useProject(projectId);
  const readOnly = !useCan("member");
  const canDelete = useCan("admin");
  const isMember = useCan("member");
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [moved, setMoved] = useState<ProjectMoveResult | null>(null);
  // Admins, or the project's creator, decide who can see it and can move it to another organization.
  const canManage = Boolean(project) && (canDelete || (isMember && project!.createdBy === userId));

  // The view is keyed by projectId, so this runs once per project.
  useEffect(() => {
    loadProject(projectId).catch((err: Error) => setLoadError(err.message));
  }, [projectId]);

  /** Save project fields; on failure show the error and reload the server copy. */
  async function save(patch: ProjectPatch) {
    setError(null);
    try {
      upsertProjectLocal(await api.updateProject(projectId, patch));
    } catch (err) {
      setError((err as Error).message);
      void loadProject(projectId);
    }
  }

  /** Re-fetch files/SOWs and counts after uploads and deletes. */
  async function reload() {
    await loadProject(projectId).catch((err: Error) => setError(err.message));
    void refreshProjects();
  }

  return (
    <main className="relative flex h-full min-w-0 flex-1 flex-col bg-[radial-gradient(ellipse_at_top,rgba(2,119,189,0.04),transparent_60%)]">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-zinc-800/60 px-3 sm:px-4">
        <SidebarButton sidebarHidden={sidebarHidden} onClick={onShowSidebar} />
        <Icon name="folder" className="hidden shrink-0 text-brand-300 sm:block" />
        <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-200">{project?.name ?? "Project"}</h1>
        {project?.access.restricted && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-300 ring-1 ring-amber-400/25" title="Only some members of the organization can see this project">
            <Icon name="lock" size={11} /> <span className="hidden sm:inline">Restricted</span>
          </span>
        )}
        {project && !moved && (
          <button
            type="button"
            onClick={() => onStartChat({ projectId, repos: project.repos })}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-500"
          >
            <Icon name="chat" size={13} /> New chat<span className="hidden sm:inline"> in project</span>
          </button>
        )}
      </header>

      <div className="teki-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-3 pt-4 pb-16 sm:gap-5 sm:px-4 sm:pt-6">
          {moved && <MovedNotice result={moved} />}
          {loadError && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{loadError}</p>}
          {!project && !loadError && !moved && <p className="py-20 text-center text-sm text-zinc-500">Loading project…</p>}
          {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
          {project && readOnly && (
            <p className="rounded-lg bg-zinc-900 px-3 py-2 text-xs text-zinc-400">You&apos;re a viewer in this organization: you can read this project and chat about it, but not change it.</p>
          )}
          {project && !moved && (
            <ReadOnly value={readOnly}>
              <Overview project={project} onSave={save} />
              <div className="grid gap-5 md:grid-cols-2">
                <ReposCard project={project} githubConfigured={githubConfigured} onSave={save} />
                <LinksCard project={project} onSave={save} />
              </div>
              <SowCard project={project} githubConfigured={githubConfigured} onChanged={reload} onStartChat={onStartChat} onError={setError} />
              <ScreenshotsCard project={project} onChanged={reload} onError={setError} />
              <DocumentsCard project={project} onChanged={reload} onError={setError} />
              <ChatsCard project={project} onOpenChat={onOpenChat} onStartChat={onStartChat} />
              {canManage && (
                <AccessCard
                  project={project}
                  userId={userId}
                  onSaved={(p) => upsertProjectLocal(p)}
                  onMoved={(r) => {
                    setMoved(r);
                    removeProjectLocal(project.id);
                    void refreshSows();
                  }}
                  onError={setError}
                />
              )}
              {canDelete && <DangerZone project={project} onDeleted={onDeleted} onError={setError} />}
            </ReadOnly>
          )}
        </div>
      </div>
    </main>
  );
}

// ---------- Building blocks ----------

function Card({ icon, title, action, children, hint }: { icon: IconName; title: string; action?: ReactNode; children: ReactNode; hint?: string }) {
  const ro = useReadOnly();
  if (ro) {
    action = undefined;
    hint = undefined;
  }
  return (
    <section className="min-w-0 rounded-2xl border border-zinc-800 bg-zinc-900/40">
      <div className="flex items-center gap-2 border-b border-zinc-800/80 px-3 py-2.5 sm:px-4">
        <Icon name={icon} size={15} className="shrink-0 text-brand-300" />
        <h2 className="min-w-0 flex-1 text-sm font-medium text-zinc-100">{title}</h2>
        {action}
      </div>
      <div className="p-3 sm:p-4">
        {hint && <p className="mb-3 text-xs text-zinc-500">{hint}</p>}
        {children}
      </div>
    </section>
  );
}

const smallBtn = "flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-600 hover:bg-zinc-800 disabled:opacity-40";

function useUpload(onError: (msg: string) => void, onDone: () => Promise<void> | void) {
  const [uploading, setUploading] = useState<string | null>(null);
  async function run(files: File[], fn: (f: File) => Promise<unknown>) {
    for (const f of files) {
      setUploading(f.name);
      try {
        await fn(f);
      } catch (err) {
        onError(`${f.name}: ${(err as Error).message}`);
      }
    }
    setUploading(null);
    await onDone();
  }
  return { uploading, run };
}

function DropZone({ onFiles, children, className = "" }: { onFiles: (files: File[]) => void; children: ReactNode; className?: string }) {
  const [over, setOver] = useState(false);
  const ro = useReadOnly();
  if (ro) return <div className={className}>{children}</div>;
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) onFiles(Array.from(e.dataTransfer.files));
      }}
      className={`rounded-xl transition ${over ? "bg-brand-500/10 ring-2 ring-brand-400/60" : ""} ${className}`}
    >
      {children}
    </div>
  );
}

function InlineText({
  value,
  placeholder,
  onSave,
  multiline,
  className = "",
}: {
  value: string;
  placeholder: string;
  onSave: (v: string) => void;
  multiline?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  // Take the saved value when it changes on the server side (reset during render, not in an effect).
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    setSynced(value);
    setDraft(value);
  }
  const commit = () => draft.trim() !== value.trim() && onSave(draft.trim());
  if (useReadOnly()) {
    if (!value) return null;
    return <div className={`whitespace-pre-wrap px-2 py-1 ${multiline ? "text-sm leading-relaxed text-zinc-300" : ""} ${className}`}>{value}</div>;
  }
  return multiline ? (
    <textarea
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      rows={4}
      placeholder={placeholder}
      className={`teki-scroll w-full resize-y rounded-lg border border-transparent bg-transparent px-2 py-1.5 text-sm leading-relaxed text-zinc-300 placeholder:text-zinc-600 outline-none hover:border-zinc-800 focus:border-brand-500 focus:bg-zinc-900 ${className}`}
    />
  ) : (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setDraft(value);
      }}
      placeholder={placeholder}
      className={`w-full rounded-lg border border-transparent bg-transparent px-2 py-1 outline-none placeholder:text-zinc-600 hover:border-zinc-800 focus:border-brand-500 focus:bg-zinc-900 ${className}`}
    />
  );
}

// ---------- Sections ----------

function Overview({ project, onSave }: { project: ProjectDetail; onSave: (p: ProjectPatch) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <InlineText value={project.name} placeholder="Project name" onSave={(name) => name && onSave({ name })} className="text-xl font-semibold text-zinc-100 sm:text-2xl" />
      <div className="flex flex-wrap items-center gap-2">
        <InlineText value={project.client} placeholder="Client (optional)" onSave={(client) => onSave({ client })} className="max-w-56 text-sm text-zinc-400" />
        <InlineText
          value={project.tags.join(", ")}
          placeholder="Tags, comma separated (e.g. e-commerce, stripe, react)"
          onSave={(t) => onSave({ tags: t.split(",").map((x) => x.trim()).filter(Boolean) })}
          className="min-w-full flex-1 text-sm text-zinc-400 sm:min-w-64"
        />
      </div>
      {project.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-2">
          {project.tags.map((t) => (
            <span key={t} className="rounded-full bg-brand-500/10 px-2 py-0.5 text-[11px] text-brand-200 ring-1 ring-brand-500/25">
              {t}
            </span>
          ))}
        </div>
      )}
      <InlineText
        multiline
        value={project.description}
        placeholder="What is this project? Main features, tech stack, notes… TEKI uses this to find the project when you ask “did we build something similar?”"
        onSave={(description) => onSave({ description })}
        className="mt-2"
      />
    </div>
  );
}

function ReposCard({ project, githubConfigured, onSave }: { project: ProjectDetail; githubConfigured: boolean; onSave: (p: ProjectPatch) => Promise<void> }) {
  const ro = useReadOnly();
  const [picking, setPicking] = useState(false);
  // Edits apply locally at once and save one after another, so ticking several repositories quickly keeps them all.
  const [repos, setRepos] = useState(project.repos);
  const [pending, setPending] = useState(0);
  const [synced, setSynced] = useState(project.repos);
  if (synced !== project.repos) {
    setSynced(project.repos);
    if (pending === 0) setRepos(project.repos);
  }
  const queue = useRef<Promise<void>>(Promise.resolve());
  function commit(next: RepoRef[]) {
    setRepos(next);
    setPending((n) => n + 1);
    queue.current = queue.current.then(() => onSave({ repos: next })).finally(() => setPending((n) => n - 1));
  }
  const toggle = (name: string) => {
    const has = repos.find((r) => r.fullName.toLowerCase() === name.toLowerCase());
    commit(has ? repos.filter((r) => r !== has) : [...repos, { fullName: name }]);
  };
  const setRef = (fullName: string, ref: string) => commit(repos.map((r) => (r.fullName === fullName ? { fullName, ...(ref ? { ref } : {}) } : r)));
  return (
    <Card
      icon="github"
      title={`Repositories${repos.length ? ` (${repos.length})` : ""}`}
      action={
        <div className="relative">
          <button type="button" disabled={!githubConfigured} onClick={() => setPicking((o) => !o)} className={smallBtn} title={githubConfigured ? "Tick as many repositories as you like" : "Connect GitHub first"}>
            <Icon name="plus" size={12} /> {repos.length ? "Add / remove" : "Attach"}
          </button>
          {picking && (
            <div className="absolute right-0">
              <RepoPicker placement="down" selected={repos} onToggle={toggle} onClose={() => setPicking(false)} />
            </div>
          )}
        </div>
      }
    >
      {repos.length === 0 ? (
        <p className="text-xs text-zinc-500">
          No repositories yet. Attach every repository that makes up this project (e.g. frontend, backend, mobile app); they&apos;re all used by default in this project&apos;s chats.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {repos.map((r) => (
            <li key={r.fullName} className="group flex items-center gap-2 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-sm">
              <Icon name="repo" size={13} className="shrink-0 text-zinc-500" />
              <a href={`https://github.com/${r.fullName}`} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-zinc-200 hover:underline">
                {r.fullName}
              </a>
              {ro ? (
                r.ref && <span className="shrink-0 font-mono text-[11px] text-zinc-500">{r.ref}</span>
              ) : (
                <BranchSelect repo={r} onChange={(ref) => setRef(r.fullName, ref)} />
              )}
              {!ro && (
                <button type="button" onClick={() => commit(repos.filter((x) => x !== r))} className="text-zinc-600 opacity-0 group-hover:opacity-100 touch:opacity-100 hover:text-red-400" title="Remove">
                  <Icon name="x" size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Branch used for one repository in this project's chats (loads the branch list on first open). */
function BranchSelect({ repo, onChange }: { repo: RepoRef; onChange: (ref: string) => void }) {
  const [branches, setBranches] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  function load() {
    if (branches || loading) return;
    setLoading(true);
    api
      .branches(repo.fullName)
      .then(setBranches, () => setBranches([]))
      .finally(() => setLoading(false));
  }
  const fetched = branches ?? [];
  const list = repo.ref && !fetched.includes(repo.ref) ? [repo.ref, ...fetched] : fetched;
  return (
    <Select
      size="xs"
      mono
      value={repo.ref ?? "__default"}
      onChange={(v) => onChange(v === "__default" ? "" : v)}
      onOpen={load}
      loading={loading}
      className="max-w-40 shrink-0"
      menuClassName="w-64"
      title="Branch used in this project's chats"
      ariaLabel={`Branch for ${repo.fullName}`}
      renderValue={(s) => (
        <span className="flex items-center gap-1">
          <Icon name="branch" size={11} className="shrink-0" />
          <span className="truncate">{s?.value === "__default" || !s ? "default branch" : s.label}</span>
        </span>
      )}
      options={[{ value: "__default", label: "default branch", hint: "Whatever the repository's default branch is" }, ...list.map((b) => ({ value: b, label: b }))]}
    />
  );
}

function LinksCard({ project, onSave }: { project: ProjectDetail; onSave: (p: ProjectPatch) => void }) {
  const ro = useReadOnly();
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<ProjectLinkKind>("live");

  function add() {
    let u = url.trim();
    if (!u) return;
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    onSave({ links: [...project.links, { label: label.trim(), url: u, kind } as ProjectLink] });
    setLabel("");
    setUrl("");
    setAdding(false);
  }

  return (
    <Card
      icon="globe"
      title="Live links"
      action={
        <button type="button" onClick={() => setAdding((a) => !a)} className={smallBtn}>
          <Icon name="plus" size={12} /> Add link
        </button>
      }
    >
      {adding && (
        <div className="mb-3 flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-950/60 p-2.5">
          <input autoFocus value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="https://app.example.com" className={`${inputCls} py-1.5`} />
          <div className="flex flex-wrap gap-2">
            <input value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder="Label (e.g. Production)" className={`${inputCls} min-w-0 flex-1 basis-full py-1.5 sm:basis-0`} />
            <Select value={kind} onChange={setKind} className="w-32 flex-1 shrink-0 sm:flex-none" ariaLabel="Link type" options={LINK_KINDS.map((k) => ({ value: k.id, label: k.label }))} />
            <button type="button" onClick={add} disabled={!url.trim()} className="rounded-lg bg-brand-600 px-3 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50">
              Add
            </button>
          </div>
        </div>
      )}
      {project.links.length === 0 && !adding ? (
        <p className="text-xs text-zinc-500">{ro ? "No links yet." : "Add production, staging, demo or design links. TEKI shares them when this project comes up in a chat."}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {project.links.map((l) => (
            <li key={l.id} className="group flex items-center gap-2 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-sm">
              <span className="w-14 shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-center text-[10px] text-zinc-400 uppercase">{l.kind}</span>
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-brand-200 hover:underline" title={l.url}>
                {l.label}
                <span className="ml-1.5 text-xs text-zinc-500">{safeHost(l.url)}</span>
              </a>
              {!ro && (
                <button type="button" onClick={() => onSave({ links: project.links.filter((x) => x.id !== l.id) })} className="text-zinc-600 opacity-0 group-hover:opacity-100 touch:opacity-100 hover:text-red-400" title="Remove">
                  <Icon name="x" size={13} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function SowCard({
  project,
  githubConfigured,
  onChanged,
  onStartChat,
  onError,
}: {
  project: ProjectDetail;
  githubConfigured: boolean;
  onChanged: () => Promise<void>;
  onStartChat: (s: ProjectChatStart) => void;
  onError: (msg: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const library = useSows();
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const done = async () => {
    await onChanged();
    void refreshSows();
  };
  const { uploading, run } = useUpload(onError, done);
  const ro = useReadOnly();
  const unassigned = ro ? [] : (library ?? []).filter((s) => !s.projectId);

  async function savePasted() {
    try {
      await api.createSowFromText(text, undefined, project.id);
      setText("");
      setPasting(false);
      await done();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      await done();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <Card
      icon="file"
      title="Scope of work"
      hint="Upload the SOW for this project to track its status against the code, or to find features from it you've already built elsewhere."
      action={
        <div className="flex gap-1.5">
          <button type="button" onClick={() => setPasting((p) => !p)} className={smallBtn}>
            Paste
          </button>
          <button type="button" disabled={Boolean(uploading)} onClick={() => input.current?.click()} className={smallBtn}>
            <Icon name="upload" size={12} /> {uploading ? "Reading…" : "Upload"}
          </button>
          <input
            ref={input}
            type="file"
            accept={SOW_ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              void run(files, (f) => api.uploadSow(f, undefined, project.id));
            }}
          />
        </div>
      }
    >
      {pasting && (
        <div className="mb-3 flex flex-col gap-2">
          <textarea
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            placeholder="Paste the requirements, deliverables and milestones…"
            className={`${inputCls} teki-scroll resize-y font-mono text-xs`}
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPasting(false)} className="rounded-lg px-3 py-1 text-xs text-zinc-400 hover:bg-zinc-800">
              Cancel
            </button>
            <button type="button" disabled={!text.trim()} onClick={savePasted} className="rounded-lg bg-brand-600 px-3 py-1 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50">
              Save SOW
            </button>
          </div>
        </div>
      )}
      <DropZone onFiles={(files) => void run(files, (f) => api.uploadSow(f, undefined, project.id))}>
        {project.sows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-3 py-5 text-center text-xs text-zinc-500">{ro ? "No SOW yet." : "Drop a SOW here (PDF, Word, Markdown or text)"}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {project.sows.map((s) => (
              <SowItem
                key={s.id}
                sow={s}
                githubConfigured={githubConfigured}
                onRun={(mode) => onStartChat({ projectId: project.id, repos: project.repos, sow: { id: s.id, title: s.title, mode } })}
                onDetach={() => act(() => api.updateSow(s.id, { projectId: null }))}
              />
            ))}
          </ul>
        )}
      </DropZone>
      {unassigned.length > 0 && (
        <div className="mt-3">
          <Select
            size="sm"
            value=""
            placeholder="+ Add a SOW from the library…"
            onChange={(id) => void act(() => api.updateSow(id, { projectId: project.id }))}
            className="max-w-72"
            menuClassName="w-80"
            options={unassigned.map((s) => ({ value: s.id, label: s.title, icon: "file" as const, hint: s.fileName ?? "Pasted text" }))}
          />
        </div>
      )}
    </Card>
  );
}

function SowItem({ sow, githubConfigured, onRun, onDetach }: { sow: SowSummary; githubConfigured: boolean; onRun: (mode: SowMode) => void; onDetach: () => void }) {
  const ro = useReadOnly();
  return (
    <li className="group rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
      <div className="flex items-start gap-2">
        <Icon name="file" size={15} className="mt-0.5 text-brand-300" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm text-zinc-100">{sow.title}</div>
          <div className="text-[11px] text-zinc-500">
            {[sow.fileName ?? "Pasted text", `${Math.max(1, Math.round(sow.chars / 1000))}k chars`, new Date(sow.createdAt).toLocaleDateString()].join(" · ")}
          </div>
        </div>
        {!ro && (
          <button type="button" onClick={onDetach} title="Remove from project (stays in the SOW library)" className="text-zinc-600 opacity-0 group-hover:opacity-100 touch:opacity-100 hover:text-red-400">
            <Icon name="x" size={14} />
          </button>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {(["coverage", "reuse"] as const).map((mode) => (
          <button key={mode} type="button" disabled={!githubConfigured} onClick={() => onRun(mode)} title={MODE_LABELS[mode].hint} className={smallBtn}>
            <Icon name={mode === "coverage" ? "chart" : "layers"} size={12} className="text-brand-300" />
            {MODE_LABELS[mode].long}
          </button>
        ))}
      </div>
    </li>
  );
}

function ScreenshotsCard({ project, onChanged, onError }: { project: ProjectDetail; onChanged: () => Promise<void>; onError: (msg: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const { uploading, run } = useUpload(onError, onChanged);
  const shots = project.files.filter((f) => f.kind === "screenshot");
  const upload = (files: File[]) => {
    const images = files.filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
    if (images.length < files.length) onError("Screenshots must be PNG, JPEG, GIF or WebP images.");
    void run(images, (f) =>
      api.uploadProjectFile(project.id, f, {
        kind: "screenshot",
        ...(/^image\.\w+$/.test(f.name) ? { title: `Screenshot ${new Date().toLocaleString()}` } : {}),
      }),
    );
  };

  // Paste screenshots straight from the clipboard while the project page is open.
  const ro = useReadOnly();
  const uploadRef = useRef(upload);
  useEffect(() => {
    uploadRef.current = upload;
  });
  useEffect(() => {
    if (ro) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (files.length) {
        e.preventDefault();
        uploadRef.current(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [ro]);

  return (
    <Card
      icon="image"
      title={`Screenshots${shots.length ? ` (${shots.length})` : ""}`}
      hint="Add screenshots of the finished product, with a caption saying what each shows. TEKI shows them when you ask about similar work. Tip: paste an image with Ctrl/⌘+V."
      action={
        <>
          <button type="button" disabled={Boolean(uploading)} onClick={() => input.current?.click()} className={smallBtn}>
            <Icon name="upload" size={12} /> {uploading ? "Uploading…" : "Upload"}
          </button>
          <input
            ref={input}
            type="file"
            accept={IMAGE_ACCEPT}
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              upload(files);
            }}
          />
        </>
      }
    >
      <DropZone onFiles={upload}>
        {shots.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-3 py-8 text-center text-xs text-zinc-500">{ro ? "No screenshots yet." : "Drop or paste screenshots here"}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shots.map((f) => (
              <Screenshot key={f.id} file={f} onChanged={onChanged} onError={onError} />
            ))}
          </div>
        )}
      </DropZone>
    </Card>
  );
}

function Screenshot({ file, onChanged, onError }: { file: ProjectFile; onChanged: () => Promise<void>; onError: (msg: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const ro = useReadOnly();
  const project = useProject(file.projectId);

  async function patch(p: { title?: string; caption?: string }) {
    try {
      const updated = await api.updateProjectFile(file.projectId, file.id, p);
      if (project) setProjectDetailLocal({ ...project, files: project.files.map((x) => (x.id === file.id ? updated : x)) });
    } catch (err) {
      onError((err as Error).message);
    }
  }

  async function remove() {
    try {
      await api.deleteProjectFile(file.projectId, file.id);
      await onChanged();
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <figure className="group overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950" onMouseLeave={() => setConfirming(false)}>
      <a href={file.url} target="_blank" rel="noopener noreferrer" className="relative block aspect-video bg-zinc-900">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={file.url} alt={file.caption || file.title} loading="lazy" className="h-full w-full object-cover object-top" />
      </a>
      <figcaption className="flex flex-col gap-0.5 p-1.5">
        <div className="flex items-center">
          <InlineText value={file.title} placeholder="Title" onSave={(title) => title && void patch({ title })} className="text-xs font-medium text-zinc-200" />
          {ro ? null : confirming ? (
            <button type="button" onClick={remove} className="rounded-md bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-red-500">
              Delete
            </button>
          ) : (
            <button type="button" onClick={() => setConfirming(true)} title="Delete" className="p-1 text-zinc-600 opacity-0 group-hover:opacity-100 touch:opacity-100 hover:text-red-400">
              <Icon name="trash" size={13} />
            </button>
          )}
        </div>
        <InlineText value={file.caption} placeholder="What does this show? (e.g. checkout with Stripe)" onSave={(caption) => void patch({ caption })} className="text-[11px] text-zinc-400" />
      </figcaption>
    </figure>
  );
}

function DocumentsCard({ project, onChanged, onError }: { project: ProjectDetail; onChanged: () => Promise<void>; onError: (msg: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const { uploading, run } = useUpload(onError, onChanged);
  const docs = project.files.filter((f) => f.kind === "document");
  const ro = useReadOnly();
  const upload = (files: File[]) => void run(files, (f) => api.uploadProjectFile(project.id, f, { kind: "document" }));

  return (
    <Card
      icon="folder"
      title={`Documents & materials${docs.length ? ` (${docs.length})` : ""}`}
      hint="Specs, proposals, handover notes, designs, contracts… PDF, Word, Markdown and text files are searchable by TEKI; anything else is stored for download (up to 25 MB each)."
      action={
        <>
          <button type="button" disabled={Boolean(uploading)} onClick={() => input.current?.click()} className={smallBtn}>
            <Icon name="upload" size={12} /> {uploading ? `Uploading ${uploading}…` : "Upload"}
          </button>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              upload(files);
            }}
          />
        </>
      }
    >
      <DropZone onFiles={upload}>
        {docs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-3 py-5 text-center text-xs text-zinc-500">{ro ? "No documents yet." : "Drop files here"}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {docs.map((f) => (
              <DocumentRow key={f.id} file={f} onChanged={onChanged} onError={onError} />
            ))}
          </ul>
        )}
      </DropZone>
    </Card>
  );
}

function DocumentRow({ file, onChanged, onError }: { file: ProjectFile; onChanged: () => Promise<void>; onError: (msg: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const ro = useReadOnly();
  const project = useProject(file.projectId);
  async function rename(title: string) {
    if (!title) return;
    try {
      const updated = await api.updateProjectFile(file.projectId, file.id, { title });
      if (project) setProjectDetailLocal({ ...project, files: project.files.map((x) => (x.id === file.id ? updated : x)) });
    } catch (err) {
      onError((err as Error).message);
    }
  }
  async function remove() {
    try {
      await api.deleteProjectFile(file.projectId, file.id);
      await onChanged();
    } catch (err) {
      onError((err as Error).message);
    }
  }
  return (
    <li className="group flex items-center gap-2 rounded-lg bg-zinc-900 px-2.5 py-1.5" onMouseLeave={() => setConfirming(false)}>
      <Icon name="file" size={14} className="shrink-0 text-zinc-500" />
      <div className="min-w-0 flex-1">
        <InlineText value={file.title} placeholder="Title" onSave={(t) => void rename(t)} className="text-sm text-zinc-200" />
        <div className="truncate px-2 text-[11px] text-zinc-500">
          {[file.name, formatBytes(file.size), file.chars ? "searchable" : "download only", new Date(file.createdAt).toLocaleDateString()].join(" · ")}
        </div>
      </div>
      <a href={file.url} target="_blank" rel="noopener noreferrer" title="Open" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100">
        <Icon name="external" size={14} />
      </a>
      <a href={`${file.url}?download=1`} title="Download" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-100">
        <Icon name="download" size={14} />
      </a>
      {ro ? null : confirming ? (
        <button type="button" onClick={remove} className="rounded-md bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-red-500">
          Delete
        </button>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} title="Delete" className="rounded-md p-1.5 text-zinc-600 hover:bg-zinc-800 hover:text-red-400">
          <Icon name="trash" size={14} />
        </button>
      )}
    </li>
  );
}

function ChatsCard({ project, onOpenChat, onStartChat }: { project: ProjectDetail; onOpenChat: (id: string) => void; onStartChat: (s: ProjectChatStart) => void }) {
  const summaries = useSummaries();
  const chats = useMemo(() => summaries.filter((s) => s.projectId === project.id), [summaries, project.id]);
  return (
    <Card
      icon="chat"
      title={`Chats${chats.length ? ` (${chats.length})` : ""}`}
      action={
        <button type="button" onClick={() => onStartChat({ projectId: project.id, repos: project.repos })} className={smallBtn}>
          <Icon name="plus" size={12} /> New chat
        </button>
      }
    >
      <div className="mb-3 flex flex-wrap gap-2">
        {(["overview", "similar"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => onStartChat({ projectId: project.id, repos: project.repos, prompt: projectPrompt(k, project.name) })}
            className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-left text-xs text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900"
          >
            {k === "overview" ? "Summarize this project" : "Find similar past work"}
          </button>
        ))}
      </div>
      {chats.length === 0 ? (
        <p className="text-xs text-zinc-500">No chats in this project yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {chats.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onOpenChat(c.id)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm text-zinc-300 hover:bg-zinc-900">
                <Icon name="chat" size={13} className="shrink-0 text-zinc-500" />
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span className="shrink-0 text-[11px] text-zinc-600">{new Date(c.updatedAt).toLocaleDateString()}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function MovedNotice({ result }: { result: ProjectMoveResult }) {
  const [opening, setOpening] = useState(false);
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-5 text-sm">
      <p className="text-emerald-200">
        <b>{result.project.name}</b> moved to <b>{result.orgName}</b>, with its screenshots, documents and SOWs.
      </p>
      <ul className="list-disc pl-5 text-xs text-zinc-400">
        {result.movedChats > 0 && <li>Your {result.movedChats} chat{result.movedChats === 1 ? "" : "s"} in this project moved with it.</li>}
        {result.detachedChats > 0 && <li>{result.detachedChats} chat{result.detachedChats === 1 ? "" : "s"} by other people stayed here, no longer linked to the project.</li>}
        {result.droppedRepos.length > 0 && (
          <li>
            {result.orgName} has no access to {result.droppedRepos.join(", ")}, so {result.droppedRepos.length === 1 ? "it was" : "they were"} removed. Connect the GitHub account there and
            attach {result.droppedRepos.length === 1 ? "it" : "them"} again.
          </li>
        )}
      </ul>
      <div>
        <button
          type="button"
          disabled={opening}
          onClick={() => {
            setOpening(true);
            void switchOrg(result.orgId, `/app?p=${result.project.id}`);
          }}
          className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50"
        >
          {opening ? "Opening…" : `Open it in ${result.orgName}`}
        </button>
      </div>
    </div>
  );
}

/** Who can see the project, and moving it to another organization. Shown to admins and the project's creator. */
function AccessCard({
  project,
  userId,
  onSaved,
  onMoved,
  onError,
}: {
  project: ProjectDetail;
  userId: string;
  onSaved: (p: Project) => void;
  onMoved: (r: ProjectMoveResult) => void;
  onError: (msg: string) => void;
}) {
  const { orgs, current } = useOrgs();
  const [members, setMembers] = useState<OrgMember[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [target, setTarget] = useState("");
  const [confirmMove, setConfirmMove] = useState(false);
  const [moving, setMoving] = useState(false);
  const orgId = current?.id;

  useEffect(() => {
    if (!orgId) return;
    let alive = true;
    api.members(orgId).then(
      (r) => alive && setMembers(r.members),
      (err: Error) => alive && onError(err.message),
    );
    return () => {
      alive = false;
    };
  }, [orgId, onError]);

  async function setAccess(patch: { restricted?: boolean; userIds?: string[] }) {
    setSaving(true);
    try {
      onSaved(await api.setProjectAccess(project.id, patch));
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function move() {
    setMoving(true);
    try {
      onMoved(await api.moveProject(project.id, target));
    } catch (err) {
      onError((err as Error).message);
      setMoving(false);
      setConfirmMove(false);
    }
  }

  const { restricted, userIds } = project.access;
  const always = (m: OrgMember) => m.role === "owner" || m.role === "admin" || m.userId === project.createdBy;
  const targets = orgs.filter((o) => o.id !== orgId && o.role !== "viewer");
  const targetName = targets.find((o) => o.id === target)?.name ?? "";

  return (
    <Card icon="lock" title="Access & organization">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <div className="text-xs font-medium text-zinc-300">Who can see this project</div>
          <div className="flex flex-wrap gap-2">
            {[
              { v: false, label: `Everyone in ${current?.name ?? "the organization"}` },
              { v: true, label: "Only selected people" },
            ].map((o) => (
              <button
                key={String(o.v)}
                type="button"
                disabled={saving}
                onClick={() => restricted !== o.v && void setAccess({ restricted: o.v })}
                className={`rounded-lg border px-3 py-1.5 text-xs ${restricted === o.v ? "border-brand-500 bg-brand-500/15 text-brand-100" : "border-zinc-700 text-zinc-300 hover:bg-zinc-800"}`}
              >
                {o.label}
              </button>
            ))}
          </div>
          {restricted && (
            <>
              <p className="text-[11px] text-zinc-500">
                Hidden from everyone else, along with its screenshots, documents and SOWs (including in TEKI&apos;s answers). Admins, the owner and the project&apos;s creator always have
                access. Repositories stay visible to the whole organization.
              </p>
              {!members ? (
                <p className="text-xs text-zinc-500">Loading members…</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {members.map((m) => {
                    const fixed = always(m);
                    const on = fixed || userIds.includes(m.userId);
                    return (
                      <li key={m.userId}>
                        <label className={`flex items-center gap-2.5 rounded-lg px-2 py-1 text-sm ${fixed ? "opacity-60" : "cursor-pointer hover:bg-zinc-900"}`}>
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={fixed || saving}
                            onChange={() => void setAccess({ userIds: on ? userIds.filter((u) => u !== m.userId) : [...userIds, m.userId] })}
                            className="accent-brand-500"
                          />
                          <span className="min-w-0 flex-1 truncate text-zinc-200">
                            {m.name}
                            {m.userId === userId && " (you)"} <span className="text-xs text-zinc-500">{m.email}</span>
                          </span>
                          <span className="text-[11px] text-zinc-500">{m.userId === project.createdBy ? "Creator" : ROLE_INFO[m.role].label}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-zinc-800 pt-4">
          <div className="text-xs font-medium text-zinc-300">Move to another organization</div>
          {targets.length === 0 ? (
            <p className="text-[11px] text-zinc-500">You aren&apos;t a member (or higher) of any other organization. Create one, or ask to be invited, to move this project there.</p>
          ) : (
            <>
              <p className="text-[11px] text-zinc-500">
                Moves the project with its screenshots, documents and SOWs, e.g. from your personal workspace into your team&apos;s organization. Your chats in it move too.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={target}
                  placeholder="Choose an organization…"
                  onChange={(v) => {
                    setTarget(v);
                    setConfirmMove(false);
                  }}
                  className="w-full sm:w-64"
                  options={targets.map((o) => ({
                    value: o.id,
                    label: o.name,
                    icon: o.personal ? ("user" as const) : ("users" as const),
                    hint: o.personal ? "Your personal workspace" : `Team organization · you're ${ROLE_INFO[o.role].label.toLowerCase()}`,
                  }))}
                />
                {target &&
                  (confirmMove ? (
                    <>
                      <button type="button" disabled={moving} onClick={() => void move()} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50">
                        {moving ? "Moving…" : `Move to ${targetName}`}
                      </button>
                      <button type="button" onClick={() => setConfirmMove(false)} className="rounded-lg px-3 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800">
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setConfirmMove(true)} className={smallBtn}>
                      Move…
                    </button>
                  ))}
              </div>
              {confirmMove && (
                <p className="text-[11px] text-amber-300/90">
                  People in {current?.name} will lose access unless they&apos;re also in {targetName}. Repositories {targetName} can&apos;t reach are removed from the project.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

function DangerZone({ project, onDeleted, onError }: { project: ProjectDetail; onDeleted: () => void; onError: (msg: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  async function remove() {
    setDeleting(true);
    try {
      await api.deleteProject(project.id);
      removeProjectLocal(project.id);
      void refreshSows();
      onDeleted();
    } catch (err) {
      onError((err as Error).message);
      setDeleting(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/20 px-4 py-3">
      <p className="text-xs text-zinc-500">
        Deleting removes the project&apos;s screenshots and documents. Its chats and SOWs are kept (detached from the project).
      </p>
      {confirming ? (
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={() => setConfirming(false)} className="rounded-lg px-3 py-1 text-xs text-zinc-400 hover:bg-zinc-800">
            Cancel
          </button>
          <button type="button" disabled={deleting} onClick={remove} className="rounded-lg bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-50">
            {deleting ? "Deleting…" : "Delete project"}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setConfirming(true)} className="shrink-0 rounded-lg border border-red-500/30 px-3 py-1 text-xs text-red-300 hover:bg-red-500/10">
          Delete project
        </button>
      )}
    </div>
  );
}
