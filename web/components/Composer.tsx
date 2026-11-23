"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { api } from "@/lib/api";
import { MODE_LABELS, useSows } from "@/lib/sows";
import type { Repo, RepoRef, SowMode, SowRef } from "@/lib/types";
import { Icon } from "./ui";

// Repo list shared across pickers; refreshed on demand.
let reposPromise: Promise<Repo[]> | null = null;
export function loadRepos(refresh = false): Promise<Repo[]> {
  if (refresh || !reposPromise) reposPromise = api.repos(refresh).catch((err) => {
    reposPromise = null;
    throw err;
  });
  return reposPromise;
}

function useOutsideClose(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [ref, open, onClose]);
}

export default function Composer({
  repos,
  onReposChange,
  syncing,
  busy,
  disabledReason,
  enterToSend,
  githubConfigured,
  onSend,
  onStop,
  onConnectGitHub,
  sow,
  onSowChange,
  onOpenSowLibrary,
  help = false,
}: {
  /** "Ask about TEKI" chat: no repositories or SOWs. */
  help?: boolean;
  repos: RepoRef[];
  onReposChange: (repos: RepoRef[]) => void;
  sow: SowRef | null;
  onSowChange: (sow: SowRef | null) => void;
  onOpenSowLibrary: () => void;
  syncing: boolean;
  busy: boolean;
  disabledReason: string | null;
  enterToSend: boolean;
  githubConfigured: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  onConnectGitHub: () => void;
}) {
  const [text, setText] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sowPickerOpen, setSowPickerOpen] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);

  // Auto-grow up to ~10 lines.
  useEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);

  // Not on phones: focusing pops the keyboard up over a chat the person may only want to read.
  useEffect(() => {
    if (!window.matchMedia("(hover: none)").matches) textarea.current?.focus();
  }, []);

  function submit() {
    const t = text.trim();
    if (!t || busy || disabledReason) return;
    onSend(t);
    setText("");
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-3 pb-3 sm:px-4 sm:pb-4">
      {/* relative: on phones the pickers open across the whole composer instead of from their (narrow) buttons. */}
      <div className="relative rounded-2xl border border-zinc-800 bg-zinc-900/80 shadow-lg shadow-black/20 backdrop-blur transition focus-within:border-zinc-700">
        <div className={`flex flex-wrap items-center gap-1.5 px-3 pt-2.5 ${help ? "hidden" : ""}`}>
          {repos.map((r) => (
            <RepoChip
              key={`${r.fullName}@${r.ref ?? ""}`}
              repo={r}
              onRemove={() => onReposChange(repos.filter((x) => x !== r))}
              onRef={(ref) => onReposChange(repos.map((x) => (x === r ? { fullName: r.fullName, ...(ref ? { ref } : {}) } : x)))}
            />
          ))}
          <div className="sm:relative">
            <button
              type="button"
              onClick={() => (githubConfigured ? setPickerOpen((o) => !o) : onConnectGitHub())}
              className="flex items-center gap-1 rounded-lg border border-dashed border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
            >
              <Icon name="plus" size={13} />
              {repos.length ? "Add repo" : "Select a repository"}
            </button>
            {pickerOpen && (
              <RepoPicker
                selected={repos}
                onToggle={(name) => {
                  const has = repos.find((x) => x.fullName === name);
                  onReposChange(has ? repos.filter((x) => x !== has) : [...repos, { fullName: name }]);
                }}
                onClose={() => setPickerOpen(false)}
              />
            )}
          </div>
          {sow ? (
            <SowChip sow={sow} onMode={(mode) => onSowChange({ ...sow, mode })} onRemove={() => onSowChange(null)} />
          ) : (
            <div className="sm:relative">
              <button
                type="button"
                onClick={() => setSowPickerOpen((o) => !o)}
                title="Attach a scope-of-work document"
                className="flex items-center gap-1 rounded-lg border border-dashed border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
              >
                <Icon name="file" size={13} />
                SOW
              </button>
              {sowPickerOpen && (
                <SowPicker
                  onPick={(s, mode) => {
                    onSowChange({ id: s.id, title: s.title, mode });
                    setSowPickerOpen(false);
                  }}
                  onManage={() => {
                    setSowPickerOpen(false);
                    onOpenSowLibrary();
                  }}
                  onClose={() => setSowPickerOpen(false)}
                />
              )}
            </div>
          )}
          {syncing && (
            <span className="flex items-center gap-1 text-[11px] text-zinc-500">
              <Icon name="refresh" size={12} className="animate-spin" /> syncing…
            </span>
          )}
        </div>

        <div className="flex items-end gap-2 p-2 pl-4">
          <textarea
            ref={textarea}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              const send = enterToSend ? !e.shiftKey : e.ctrlKey || e.metaKey;
              if (send && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={
              help
                ? "Ask how to do something in TEKI…"
                : sow
                ? sow.mode === "coverage"
                  ? `Ask about the status of “${sow.title}”…`
                  : `Ask what from “${sow.title}” already exists…`
                : repos.length
                ? `Ask about ${repos.length === 1 ? repos[0]!.fullName.split("/")[1] : `${repos.length} repositories`}…`
                : "Ask about any of your repositories…"
            }
            className="teki-scroll max-h-40 min-h-[2.5rem] min-w-0 flex-1 resize-none sm:max-h-60 bg-transparent py-2 text-[0.95rem] leading-relaxed text-zinc-100 placeholder:text-zinc-500 outline-none"
          />
          {busy ? (
            <button
              type="button"
              onClick={onStop}
              title="Stop"
              className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-zinc-200 text-zinc-900 hover:bg-white"
            >
              <Icon name="stop" size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!text.trim() || Boolean(disabledReason)}
              title={disabledReason ?? (enterToSend ? "Send (Enter)" : "Send (Ctrl+Enter)")}
              className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white hover:bg-brand-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              <Icon name="arrowUp" size={16} />
            </button>
          )}
        </div>
      </div>
      <p className="mt-1.5 text-center text-[11px] text-zinc-600">
        {disabledReason ?? (help ? "Answers come from the TEKI guide and your current setup." : "TEKI reads your code to answer. Verify important details in the linked source.")}
      </p>
    </div>
  );
}

function RepoChip({ repo, onRemove, onRef }: { repo: RepoRef; onRemove: () => void; onRef: (ref: string | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useOutsideClose(ref, open, () => setOpen(false));

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !branches) {
      try {
        setBranches(await api.branches(repo.fullName));
      } catch (err) {
        setError((err as Error).message);
      }
    }
  }

  const [owner, name] = repo.fullName.split("/");
  return (
    <div ref={ref} className="min-w-0 max-w-full sm:relative">
      <div className="flex items-center rounded-lg bg-zinc-800/80 text-xs text-zinc-200 ring-1 ring-zinc-700/60">
        <button type="button" onClick={toggle} className="flex min-w-0 items-center gap-1.5 py-1 pr-1 pl-2 hover:text-white" title={`${repo.fullName} – change branch`}>
          <Icon name="repo" size={12} className="shrink-0 text-zinc-400" />
          <span className="min-w-0 truncate">
            <span className="hidden text-zinc-500 sm:inline">{owner}/</span>
            {name}
          </span>
          <span className="flex min-w-0 items-center gap-0.5 text-zinc-500">
            <Icon name="branch" size={11} className="shrink-0" />
            <span className="max-w-[6rem] truncate sm:max-w-[10rem]">{repo.ref ?? "default"}</span>
          </span>
        </button>
        <button type="button" onClick={onRemove} className="rounded-r-lg px-1.5 py-1 text-zinc-500 hover:text-zinc-100" title="Remove">
          <Icon name="x" size={12} />
        </button>
      </div>
      {open && (
        <div className="teki-scroll absolute bottom-full left-0 z-30 mb-2 max-h-64 w-56 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 p-1 shadow-2xl">
          <div className="px-2 py-1 text-[11px] text-zinc-500">Branch</div>
          <BranchItem label="Default branch" active={!repo.ref} onClick={() => (onRef(undefined), setOpen(false))} />
          {error && <div className="px-2 py-1 text-xs text-red-400">{error}</div>}
          {!branches && !error && <div className="px-2 py-1 text-xs text-zinc-500">Loading…</div>}
          {branches?.map((b) => (
            <BranchItem key={b} label={b} active={repo.ref === b} onClick={() => (onRef(b), setOpen(false))} />
          ))}
        </div>
      )}
    </div>
  );
}

function BranchItem({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs ${active ? "bg-brand-600/20 text-brand-200" : "text-zinc-300 hover:bg-zinc-800"}`}
    >
      <span className="truncate">{label}</span>
      {active && <Icon name="check" size={12} />}
    </button>
  );
}

export function RepoPicker({
  selected,
  onToggle,
  onClose,
  placement = "up",
}: {
  selected: RepoRef[];
  onToggle: (fullName: string) => void;
  onClose: () => void;
  placement?: "up" | "down";
}) {
  const [repos, setRepos] = useState<Repo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutsideClose(ref, true, onClose);

  useEffect(() => {
    let alive = true;
    loadRepos()
      .then((r) => alive && setRepos(r))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  async function refresh() {
    setRefreshing(true);
    try {
      setRepos(await loadRepos(true));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (repos ?? []).filter(
      (r) => !q || r.fullName.toLowerCase().includes(q) || (r.description ?? "").toLowerCase().includes(q) || (r.language ?? "").toLowerCase().includes(q),
    );
    const byAccount = new Map<string, Repo[]>();
    for (const r of list) byAccount.set(r.account, [...(byAccount.get(r.account) ?? []), r]);
    return [...byAccount.entries()];
  }, [repos, query]);

  const isSelected = (name: string) => selected.some((s) => s.fullName.toLowerCase() === name.toLowerCase());

  return (
    <div
      ref={ref}
      className={`absolute left-0 z-30 flex max-h-[60dvh] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl ${
        placement === "up" ? "bottom-full mb-2" : "top-full mt-2"
      }`}
    >
      <div className="flex items-center gap-2 border-b border-zinc-800 p-2">
        <div className="relative flex-1">
          <Icon name="search" size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-zinc-500" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search repositories"
            className="w-full rounded-lg bg-zinc-900 py-1.5 pr-2 pl-8 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none"
          />
        </div>
        <button type="button" onClick={refresh} title="Refresh list" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200">
          <Icon name="refresh" size={14} className={refreshing ? "animate-spin" : ""} />
        </button>
      </div>
      <div className="teki-scroll min-h-0 flex-1 overflow-y-auto p-1">
        {error && <p className="p-3 text-xs text-red-400">{error}</p>}
        {!repos && !error && <p className="p-3 text-xs text-zinc-500">Loading repositories…</p>}
        {repos && groups.length === 0 && <p className="p-3 text-xs text-zinc-500">No repositories match.</p>}
        {groups.map(([account, list]) => (
          <div key={account} className="mb-1">
            <div className="sticky top-0 bg-zinc-950/95 px-2 py-1 text-[11px] font-medium text-zinc-500">{account}</div>
            {list.map((r) => {
              const on = isSelected(r.fullName);
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onToggle(r.fullName)}
                  className={`flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-left ${on ? "bg-brand-600/15" : "hover:bg-zinc-900"}`}
                >
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      on ? "border-brand-500 bg-brand-600 text-white" : "border-zinc-600"
                    }`}
                  >
                    {on && <Icon name="check" size={11} strokeWidth={3} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm text-zinc-200">
                      <span className="truncate">{r.name}</span>
                      {r.private && <Icon name="lock" size={11} className="shrink-0 text-zinc-500" />}
                    </span>
                    {(r.language || r.description) && (
                      <span className="block truncate text-[11px] text-zinc-500">{[r.language, r.description].filter(Boolean).join(" · ")}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="border-t border-zinc-800 px-3 py-2 text-[11px] text-zinc-500">
        {placement === "up" ? `${selected.length} attached · TEKI can also look up other repositories on its own when you mention them.` : `${selected.length} selected`}
      </div>
    </div>
  );
}

function SowChip({ sow, onMode, onRemove }: { sow: SowRef; onMode: (mode: SowMode) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutsideClose(ref, open, () => setOpen(false));
  return (
    <div ref={ref} className="min-w-0 max-w-full sm:relative">
      <div className="flex items-center rounded-lg bg-brand-500/15 text-xs text-brand-100 ring-1 ring-brand-500/30">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex max-w-[13rem] min-w-0 items-center gap-1.5 py-1 pr-1 pl-2 sm:max-w-[16rem]" title={`${sow.title} – change mode`}>
          <Icon name="file" size={12} className="shrink-0 text-brand-300" />
          <span className="truncate">{sow.title}</span>
          <span className="shrink-0 text-brand-300/70">· {MODE_LABELS[sow.mode].short}</span>
        </button>
        <button type="button" onClick={onRemove} className="rounded-r-lg px-1.5 py-1 text-brand-300/70 hover:text-white" title="Detach SOW">
          <Icon name="x" size={12} />
        </button>
      </div>
      {open && (
        <div className="absolute bottom-full left-0 z-30 mb-2 w-[min(18rem,calc(100vw-2rem))] rounded-xl border border-zinc-800 bg-zinc-950 p-1 shadow-2xl">
          {(["coverage", "reuse"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => (onMode(m), setOpen(false))}
              className={`flex w-full flex-col rounded-md px-2 py-1.5 text-left ${sow.mode === m ? "bg-brand-600/20" : "hover:bg-zinc-800"}`}
            >
              <span className="flex items-center gap-1.5 text-xs text-zinc-200">
                {MODE_LABELS[m].long}
                {sow.mode === m && <Icon name="check" size={12} className="text-brand-300" />}
              </span>
              <span className="text-[11px] text-zinc-500">{MODE_LABELS[m].hint}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SowPicker({
  onPick,
  onManage,
  onClose,
}: {
  onPick: (s: { id: string; title: string }, mode: SowMode) => void;
  onManage: () => void;
  onClose: () => void;
}) {
  const sows = useSows();
  const [mode, setMode] = useState<SowMode>("coverage");
  const ref = useRef<HTMLDivElement>(null);
  useOutsideClose(ref, true, onClose);
  return (
    <div ref={ref} className="absolute bottom-full left-0 z-30 mb-2 flex max-h-[60dvh] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 shadow-2xl">
      <div className="flex gap-1 border-b border-zinc-800 p-1.5">
        {(["coverage", "reuse"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            title={MODE_LABELS[m].hint}
            className={`flex-1 rounded-md px-2 py-1 text-xs ${mode === m ? "bg-brand-600/25 text-brand-100" : "text-zinc-400 hover:bg-zinc-800"}`}
          >
            {MODE_LABELS[m].long}
          </button>
        ))}
      </div>
      <div className="teki-scroll min-h-0 flex-1 overflow-y-auto p-1">
        {!sows && <p className="p-3 text-xs text-zinc-500">Loading…</p>}
        {sows?.length === 0 && <p className="p-3 text-xs text-zinc-500">No scope-of-work documents yet.</p>}
        {sows?.map((s) => (
          <button key={s.id} type="button" onClick={() => onPick(s, mode)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-zinc-900">
            <Icon name="file" size={14} className="shrink-0 text-zinc-500" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-zinc-200">{s.title}</span>
              <span className="block truncate text-[11px] text-zinc-500">{s.fileName ?? "Pasted text"}</span>
            </span>
          </button>
        ))}
      </div>
      <button type="button" onClick={onManage} className="flex items-center gap-1.5 border-t border-zinc-800 px-3 py-2 text-left text-xs text-brand-300 hover:bg-zinc-900">
        <Icon name="upload" size={13} /> Upload or manage documents…
      </button>
    </div>
  );
}
