"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useCan, useOrgs } from "@/lib/orgs";
import { getSettings } from "@/lib/settings";
import { MODE_LABELS, refreshSows, removeSowLocal, upsertSowLocal, useSows } from "@/lib/sows";
import type { Repo, RepoRef, Sow, SowMode, SowSummary } from "@/lib/types";
import { loadRepos } from "./Composer";
import { Icon, Modal, inputCls, labelCls } from "./ui";
import { Select } from "./Select";

export interface SowStart {
  sow: SowSummary;
  mode: SowMode;
  repos: RepoRef[];
}

const ACCEPT = ".pdf,.docx,.md,.markdown,.txt,.text,.html,.htm,.rtf";

type View = { kind: "list" } | { kind: "paste" } | { kind: "preview"; id: string } | { kind: "start"; sow: SowSummary; mode: SowMode };

export default function SowLibrary({
  open,
  onClose,
  onStart,
  githubConfigured,
}: {
  open: boolean;
  onClose: () => void;
  onStart: (s: SowStart) => void;
  githubConfigured: boolean;
}) {
  const [view, setView] = useState<View>({ kind: "list" });
  useEffect(() => {
    if (open) void refreshSows();
  }, [open]);
  const close = () => {
    setView({ kind: "list" });
    onClose();
  };

  const title =
    view.kind === "paste" ? "Paste a scope of work"
    : view.kind === "preview" ? "Scope of work"
    : view.kind === "start" ? MODE_LABELS[view.mode].long
    : "Scope of work documents";

  return (
    <Modal open={open} onClose={close} title={title} wide>
      {view.kind === "list" && (
        <ListView
          githubConfigured={githubConfigured}
          onPaste={() => setView({ kind: "paste" })}
          onPreview={(id) => setView({ kind: "preview", id })}
          onStart={(sow, mode) => (mode === "reuse" ? (setView({ kind: "list" }), onStart({ sow, mode, repos: [] })) : setView({ kind: "start", sow, mode }))}
        />
      )}
      {view.kind === "paste" && <PasteView onDone={() => setView({ kind: "list" })} />}
      {view.kind === "preview" && <PreviewView id={view.id} onBack={() => setView({ kind: "list" })} />}
      {view.kind === "start" && (
        <StartView sow={view.sow} onBack={() => setView({ kind: "list" })} onStart={(repos) => (setView({ kind: "list" }), onStart({ sow: view.sow, mode: view.mode, repos }))} />
      )}
    </Modal>
  );
}

function ListView({
  githubConfigured,
  onPaste,
  onPreview,
  onStart,
}: {
  githubConfigured: boolean;
  onPaste: () => void;
  onPreview: (id: string) => void;
  onStart: (sow: SowSummary, mode: SowMode) => void;
}) {
  const sows = useSows();
  const canEdit = useCan("member");
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function upload(files: FileList | File[]) {
    setError(null);
    for (const file of Array.from(files)) {
      setUploading(file.name);
      try {
        upsertSowLocal(await api.uploadSow(file));
      } catch (err) {
        setError(`${file.name}: ${(err as Error).message}`);
      }
    }
    setUploading(null);
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (sows ?? []).filter((s) => !q || s.title.toLowerCase().includes(q) || (s.fileName ?? "").toLowerCase().includes(q));
  }, [sows, query]);

  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      <p className="text-sm text-zinc-400">
        Upload a scope of work (SOW) to see how far your code is against it, or to find features from it that already exist in your other repositories.
      </p>

      {!canEdit && <p className="rounded-lg bg-zinc-900 px-3 py-2 text-xs text-zinc-400">You&apos;re a viewer in this organization: you can analyze its SOWs, but not add or change them.</p>}
      {canEdit && (
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) void upload(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition ${
          dragging ? "border-brand-400 bg-brand-500/10" : "border-zinc-700 bg-zinc-900/40"
        }`}
      >
        <Icon name="upload" size={22} className="text-zinc-400" />
        {uploading ? (
          <p className="flex items-center gap-2 text-sm text-zinc-300">
            <Icon name="refresh" size={13} className="animate-spin" /> Reading {uploading}…
          </p>
        ) : (
          <>
            <p className="text-sm text-zinc-300">Drop SOW files here</p>
            <p className="text-xs text-zinc-500">PDF, Word (.docx), Markdown or text · up to 20 MB</p>
          </>
        )}
        <div className="mt-1 flex gap-2">
          <button
            type="button"
            disabled={Boolean(uploading)}
            onClick={() => input.current?.click()}
            className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50"
          >
            Choose files
          </button>
          <button type="button" onClick={onPaste} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800">
            Paste text
          </button>
        </div>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void upload(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      )}
      {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}

      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Your documents</h3>
        {(sows?.length ?? 0) > 4 && (
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter" className={`${inputCls} max-w-48 py-1 text-xs`} />
        )}
      </div>

      {!sows && <p className="text-sm text-zinc-500">Loading…</p>}
      {sows?.length === 0 && <p className="text-sm text-zinc-500">No documents yet.</p>}
      <ul className="flex flex-col gap-2">
        {filtered.map((s) => (
          <SowRow key={s.id} sow={s} githubConfigured={githubConfigured} onPreview={() => onPreview(s.id)} onStart={(mode) => onStart(s, mode)} />
        ))}
      </ul>
    </div>
  );
}

function SowRow({
  sow,
  githubConfigured,
  onPreview,
  onStart,
}: {
  sow: SowSummary;
  githubConfigured: boolean;
  onPreview: () => void;
  onStart: (mode: SowMode) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(sow.title);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canEdit = useCan("member");
  const { orgs, current } = useOrgs();
  const moveTargets = orgs.filter((o) => o.id !== current?.id && o.role !== "viewer");
  const [moveTo, setMoveTo] = useState("");
  const [moved, setMoved] = useState<string | null>(null);

  async function move() {
    try {
      const r = await api.moveSow(sow.id, moveTo);
      setMoved(r.orgName);
      setTimeout(() => removeSowLocal(sow.id), 1500);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function rename() {
    setEditing(false);
    const t = title.trim();
    if (!t || t === sow.title) return setTitle(sow.title);
    try {
      upsertSowLocal(await api.updateSow(sow.id, { title: t }));
    } catch (err) {
      setError((err as Error).message);
      setTitle(sow.title);
    }
  }

  async function remove() {
    try {
      await api.deleteSow(sow.id);
      removeSowLocal(sow.id);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <li className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3" onMouseLeave={() => setConfirming(false)}>
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-500/15 text-brand-300">
          <Icon name="file" size={16} />
        </div>
        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={rename}
              onKeyDown={(e) => {
                if (e.key === "Enter") void rename();
                if (e.key === "Escape") {
                  setTitle(sow.title);
                  setEditing(false);
                }
              }}
              className={`${inputCls} py-1`}
            />
          ) : (
            <div className="truncate text-sm font-medium text-zinc-100">{sow.title}</div>
          )}
          <div className="truncate text-[11px] text-zinc-500">
            {[sow.fileName, `${Math.max(1, Math.round(sow.chars / 1000))}k chars`, new Date(sow.createdAt).toLocaleDateString()].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconBtn title="View text" icon="eye" onClick={onPreview} />
          {canEdit && <IconBtn title="Rename" icon="pencil" onClick={() => setEditing(true)} />}
          {!canEdit ? null : confirming ? (
            <button type="button" onClick={remove} className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-500">
              Delete
            </button>
          ) : (
            <IconBtn title="Delete" icon="trash" onClick={() => setConfirming(true)} danger />
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {(["coverage", "reuse"] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            disabled={!githubConfigured}
            onClick={() => onStart(mode)}
            title={githubConfigured ? MODE_LABELS[mode].hint : "Connect GitHub first"}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-xs text-zinc-200 hover:border-brand-500/60 hover:bg-brand-500/10 disabled:opacity-40"
          >
            <Icon name={mode === "coverage" ? "chart" : "layers"} size={13} className="text-brand-300" />
            {MODE_LABELS[mode].long}
          </button>
        ))}
      </div>
      {canEdit && moveTargets.length > 0 && !moved && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
          <Select
            size="sm"
            value={moveTo}
            placeholder="Move to organization…"
            onChange={setMoveTo}
            className="w-52"
            options={moveTargets.map((o) => ({ value: o.id, label: o.name, icon: o.personal ? ("user" as const) : ("users" as const), hint: o.personal ? "Your personal workspace" : "Team organization" }))}
          />
          {moveTo && (
            <button type="button" onClick={() => void move()} className="rounded-md bg-brand-600 px-2 py-0.5 font-medium text-white hover:bg-brand-500">
              Move{sow.projectId ? " (leaves its project)" : ""}
            </button>
          )}
        </div>
      )}
      {moved && <p className="mt-2 text-xs text-emerald-300">Moved to {moved}.</p>}
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
    </li>
  );
}

function IconBtn({ title, icon, onClick, danger }: { title: string; icon: "eye" | "pencil" | "trash"; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 ${danger ? "hover:text-red-400" : "hover:text-zinc-100"}`}
    >
      <Icon name={icon} size={14} />
    </button>
  );
}

function PasteView({ onDone }: { onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      upsertSowLocal(await api.createSowFromText(text, title.trim() || undefined));
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      <label className={labelCls}>
        Title
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Acme customer portal – SOW v2" className={inputCls} />
      </label>
      <label className={labelCls}>
        Scope of work
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={14}
          placeholder="Paste the requirements, deliverables and milestones…"
          className={`${inputCls} teki-scroll resize-y font-mono text-xs leading-relaxed`}
        />
      </label>
      {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800">
          Cancel
        </button>
        <button
          type="button"
          disabled={!text.trim() || saving}
          onClick={save}
          className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save document"}
        </button>
      </div>
    </div>
  );
}

function PreviewView({ id, onBack }: { id: string; onBack: () => void }) {
  const [sow, setSow] = useState<Sow | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.sow(id).then(setSow, (err: Error) => setError(err.message));
  }, [id]);
  return (
    <div className="flex flex-col gap-3 p-4 sm:p-5">
      <BackLink onClick={onBack} />
      {error && <p className="text-sm text-red-400">{error}</p>}
      {!sow && !error && <p className="text-sm text-zinc-500">Loading…</p>}
      {sow && (
        <>
          <div>
            <div className="text-sm font-medium text-zinc-100">{sow.title}</div>
            <div className="text-[11px] text-zinc-500">{sow.fileName ?? "Pasted text"} · {sow.chars.toLocaleString()} characters</div>
          </div>
          <pre className="teki-scroll max-h-[55vh] overflow-auto rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-zinc-300">
            {sow.text}
          </pre>
        </>
      )}
    </div>
  );
}

function StartView({ sow, onBack, onStart }: { sow: SowSummary; onBack: () => void; onStart: (repos: RepoRef[]) => void }) {
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>(() => getSettings().lastRepos.map((r) => r.fullName));

  useEffect(() => {
    loadRepos().then(setRepos, (err: Error) => setError(err.message));
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (repos ?? []).filter((r) => !q || r.fullName.toLowerCase().includes(q) || (r.description ?? "").toLowerCase().includes(q));
  }, [repos, query]);
  const isOn = (name: string) => selected.some((s) => s.toLowerCase() === name.toLowerCase());
  const toggle = (name: string) => setSelected((cur) => (isOn(name) ? cur.filter((s) => s.toLowerCase() !== name.toLowerCase()) : [...cur, name]));

  return (
    <div className="flex flex-col gap-3 p-4 sm:p-5">
      <BackLink onClick={onBack} />
      <p className="text-sm text-zinc-400">
        Which repositories implement <span className="text-zinc-200">{sow.title}</span>? TEKI checks each requirement against their code and builds a project status report.
      </p>
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search repositories" className={inputCls} />
      <div className="teki-scroll max-h-[40vh] overflow-y-auto rounded-xl border border-zinc-800 p-1">
        {error && <p className="p-3 text-xs text-red-400">{error}</p>}
        {!repos && !error && <p className="p-3 text-xs text-zinc-500">Loading repositories…</p>}
        {repos && filtered.length === 0 && <p className="p-3 text-xs text-zinc-500">No repositories match.</p>}
        {filtered.map((r) => {
          const on = isOn(r.fullName);
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => toggle(r.fullName)}
              className={`flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left ${on ? "bg-brand-600/15" : "hover:bg-zinc-900"}`}
            >
              <span className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? "border-brand-500 bg-brand-600 text-white" : "border-zinc-600"}`}>
                {on && <Icon name="check" size={11} strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-zinc-200">{r.fullName}</span>
                {(r.language || r.description) && <span className="block truncate text-[11px] text-zinc-500">{[r.language, r.description].filter(Boolean).join(" · ")}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-zinc-500">{selected.length} selected (max 10)</span>
        <button
          type="button"
          disabled={selected.length === 0 || selected.length > 10}
          onClick={() => onStart(selected.map((fullName) => ({ fullName })))}
          className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
        >
          <Icon name="chart" size={14} /> Analyze project status
        </button>
      </div>
    </div>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-fit items-center gap-1 text-xs text-zinc-400 hover:text-zinc-100">
      <Icon name="chevronRight" size={12} className="rotate-180" /> All documents
    </button>
  );
}
