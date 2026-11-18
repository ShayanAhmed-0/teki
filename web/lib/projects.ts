"use client";

/** Projects shared by the sidebar, the project page and the chat header. */
import { useSyncExternalStore } from "react";
import { api } from "./api";
import type { Project, ProjectDetail, ProjectLinkKind, ProjectSummary } from "./types";

let list: ProjectSummary[] | null = null;
let loading: Promise<void> | null = null;
const details = new Map<string, ProjectDetail>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useProjects(): ProjectSummary[] | null {
  return useSyncExternalStore(
    (l) => {
      const off = subscribe(l);
      if (!list) void refreshProjects();
      return off;
    },
    () => list,
    () => null,
  );
}

export function useProject(id: string | null): ProjectDetail | null {
  return useSyncExternalStore(subscribe, () => (id ? (details.get(id) ?? null) : null), () => null);
}

/** Name lookup for chat headers and sidebar badges. */
export function useProjectName(id: string | null): string | null {
  return useSyncExternalStore(
    (l) => {
      const off = subscribe(l);
      if (id && !list) void refreshProjects();
      return off;
    },
    () => (id ? (list?.find((p) => p.id === id)?.name ?? details.get(id)?.name ?? null) : null),
    () => null,
  );
}

export function refreshProjects(): Promise<void> {
  loading ??= api
    .projects()
    .then((p) => {
      list = p;
      emit();
    })
    .catch((err) => console.warn("Loading projects failed:", err))
    .finally(() => {
      loading = null;
    });
  return loading;
}

export async function loadProject(id: string): Promise<ProjectDetail> {
  const d = await api.project(id);
  details.set(id, d);
  emit();
  return d;
}

/** Apply a saved project (from create/update) to the cached list and detail. */
export function upsertProjectLocal(p: Project): void {
  const cur = details.get(p.id);
  if (cur) details.set(p.id, { ...cur, ...p });
  const prev = list?.find((x) => x.id === p.id);
  const summary: ProjectSummary = { ...p, counts: prev?.counts ?? { screenshots: 0, documents: 0, sows: 0, chats: 0 }, cover: prev?.cover ?? null };
  list = [summary, ...(list ?? []).filter((x) => x.id !== p.id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  emit();
}

export function setProjectDetailLocal(d: ProjectDetail): void {
  details.set(d.id, d);
  emit();
}

export function removeProjectLocal(id: string): void {
  details.delete(id);
  list = (list ?? []).filter((x) => x.id !== id);
  emit();
}

export const LINK_KINDS: { id: ProjectLinkKind; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "staging", label: "Staging" },
  { id: "demo", label: "Demo" },
  { id: "design", label: "Design" },
  { id: "docs", label: "Docs" },
  { id: "other", label: "Other" },
];

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function projectPrompt(kind: "overview" | "similar", name: string): string {
  return kind === "overview"
    ? `Give me an overview of the project "${name}": what it does, its main features, the tech stack in its repositories, and where it's live.`
    : `Have we built anything similar to "${name}" in another project? Compare features and show screenshots and live links.`;
}
