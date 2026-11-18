"use client";

/**
 * The organization the app works in. Every API request carries it (X-Teki-Org), and the choice is remembered per
 * user in this browser. Switching reloads the app so no data from the previous organization stays in memory.
 */
import { useSyncExternalStore } from "react";
import { ApiError, api, setOrgHeader } from "./api";
import { flushSettings, updateSettings } from "./settings";
import type { OrgContext, OrgRole, OrgSummary } from "./types";

let orgs: OrgSummary[] = [];
let current: OrgContext | null = null;
let storageKey = "teki.org";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const RANK: Record<OrgRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

export const ROLE_INFO: Record<OrgRole, { label: string; hint: string }> = {
  owner: { label: "Owner", hint: "Owns the organization: everything, including deleting it, transferring it and managing admins." },
  admin: { label: "Admin", hint: "Invites and removes people, connects GitHub, deletes projects." },
  member: { label: "Member", hint: "Creates and edits projects, SOWs, screenshots and documents." },
  viewer: { label: "Viewer", hint: "Reads projects and chats with TEKI, but can't change shared content." },
};

/** Loads the user's organizations and picks the current one (stored choice, else the server's default). */
export async function initOrgs(userId: string): Promise<void> {
  storageKey = `teki.org.${userId}`;
  const stored = localStorage.getItem(storageKey);
  setOrgHeader(stored);
  let res: Awaited<ReturnType<typeof api.orgs>>;
  try {
    res = await api.orgs();
  } catch (err) {
    // Removed from the stored org (or it was deleted): fall back to the server's default.
    if (!(err instanceof ApiError) || err.status !== 403 || !stored) throw err;
    localStorage.removeItem(storageKey);
    setOrgHeader(null);
    res = await api.orgs();
  }
  orgs = res.orgs;
  current = res.current;
  setOrgHeader(current.id);
  localStorage.setItem(storageKey, current.id);
  emit();
}

export function useOrgs(): { orgs: OrgSummary[]; current: OrgContext | null } {
  const o = useSyncExternalStore(subscribe, () => orgs, () => orgs);
  const c = useSyncExternalStore(subscribe, () => current, () => current);
  return { orgs: o, current: c };
}

export function currentOrg(): OrgContext | null {
  return current;
}

/** Whether the current role is at least `min`. */
export function can(min: OrgRole): boolean {
  return current ? RANK[current.role] >= RANK[min] : false;
}

export function useCan(min: OrgRole): boolean {
  const c = useSyncExternalStore(subscribe, () => current, () => current);
  return c ? RANK[c.role] >= RANK[min] : false;
}

export function canManageRole(actor: OrgRole, target: OrgRole): boolean {
  if (target === "owner") return false;
  if (actor === "owner") return true;
  return actor === "admin" && (target === "member" || target === "viewer");
}

/** Switch organization and reload the app. */
export async function switchOrg(id: string, path = "/app"): Promise<void> {
  await api.switchOrg(id);
  localStorage.setItem(storageKey, id);
  // Repositories from the previous organization aren't available in the next one.
  updateSettings((s) => ({ ...s, lastRepos: [] }));
  await flushSettings();
  window.location.assign(path);
}

/** Refresh names/roles/member counts (e.g. after renaming or changing members). */
export async function refreshOrgs(): Promise<void> {
  const res = await api.orgs();
  orgs = res.orgs;
  current = res.current;
  emit();
}
