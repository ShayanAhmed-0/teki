"use client";

import { useEffect, useState } from "react";
import { api, auth } from "@/lib/api";
import {
  activeProvider,
  getProviders,
  loadKey,
  presetPrefs,
  saveKey,
  updateSettings,
  useSettings,
  visiblePresets,
  type AppSettings,
  type PresetPrefs,
} from "@/lib/settings";
import { useOrgs } from "@/lib/orgs";
import type { AuthProvider, Effort, Identity, Installation, OrgInstallation, Status, User } from "@/lib/types";
import BrandIcon from "./BrandIcon";
import { Icon, Modal, inputCls, labelCls } from "./ui";
import { Select } from "./Select";

export type SettingsTab = "account" | "model" | "github" | "preferences";

const EFFORTS: { value: Effort; hint: string }[] = [
  { value: "low", hint: "fastest, cheapest" },
  { value: "medium", hint: "balanced" },
  { value: "high", hint: "recommended" },
  { value: "xhigh", hint: "deeper, slower" },
  { value: "max", hint: "most thorough" },
];

export default function SettingsModal({
  open,
  tab,
  onTab,
  onClose,
  status,
  user,
  installResult,
  authError,
}: {
  open: boolean;
  tab: SettingsTab;
  onTab: (t: SettingsTab) => void;
  onClose: () => void;
  status: Status;
  user: User;
  installResult: string | null;
  authError: string | null;
}) {
  const tabs: { id: SettingsTab; label: string }[] = [
    { id: "account", label: "Account" },
    { id: "model", label: "Model" },
    { id: "github", label: "GitHub" },
    { id: "preferences", label: "Preferences" },
  ];
  return (
    <Modal open={open} onClose={onClose} title="Settings" wide>
      <div className="flex flex-col sm:min-h-[420px] sm:flex-row">
        <nav className="teki-scroll flex shrink-0 gap-1 overflow-x-auto border-b border-zinc-800 p-2 sm:w-44 sm:flex-col sm:border-r sm:border-b-0">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTab(t.id)}
              className={`shrink-0 rounded-lg px-3 py-2 text-left text-sm whitespace-nowrap transition ${
                tab === t.id ? "bg-zinc-800 font-medium text-zinc-100" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 p-4 sm:p-5">
          {tab === "account" && <AccountTab user={user} authError={authError} />}
          {tab === "model" && <ModelTab />}
          {tab === "github" && <GitHubTab status={status} user={user} installResult={installResult} />}
          {tab === "preferences" && <PreferencesTab />}
        </div>
      </div>
    </Modal>
  );
}

// ---------- Account ----------

function AccountTab({ user, authError }: { user: User; authError: string | null }) {
  const [providers, setProviders] = useState<AuthProvider[] | null>(null);
  const [identities, setIdentities] = useState<Identity[]>([]);
  const [error, setError] = useState<string | null>(authError);

  useEffect(() => {
    let alive = true;
    Promise.all([auth.providers(), auth.identities()])
      .then(([p, i]) => {
        if (!alive) return;
        setProviders(p);
        setIdentities(i);
      })
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  async function unlink(provider: string) {
    setError(null);
    try {
      await auth.unlink(provider);
      setIdentities((list) => list.filter((i) => i.provider !== provider));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const signInMethods = identities.length + (user.hasPassword ? 1 : 0);

  return (
    <div className="flex flex-col gap-5 text-sm">
      <div className="flex items-center gap-3">
        {user.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={user.avatarUrl} alt="" className="h-12 w-12 rounded-full" referrerPolicy="no-referrer" />
        ) : (
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-zinc-800 font-semibold text-zinc-200">{initials}</div>
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-medium text-zinc-100">
            {user.name}
            {user.role === "admin" && <span className="rounded bg-brand-500/15 px-1.5 text-[10px] font-medium text-brand-300">admin</span>}
          </div>
          <div className="truncate text-xs text-zinc-500">{user.email}</div>
        </div>
      </div>

      {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}

      <div>
        <div className="mb-2 text-xs font-medium text-zinc-400">Sign-in methods</div>
        <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">
          <li className="flex items-center gap-3 px-4 py-2.5">
            <Icon name="lock" size={16} className="text-zinc-400" />
            <span className="flex-1">Email &amp; password</span>
            <span className="text-xs text-zinc-500">{user.hasPassword ? "Enabled" : "Not set"}</span>
          </li>
          {providers === null && <li className="px-4 py-3 text-xs text-zinc-500">Loading…</li>}
          {providers?.map((p) => {
            const linked = identities.find((i) => i.provider === p.id);
            return (
              <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                <BrandIcon id={p.id} size={16} />
                <span className="min-w-0 flex-1">
                  {p.label}
                  {linked && <span className="ml-2 truncate text-xs text-zinc-500">{linked.username ?? linked.email}</span>}
                </span>
                {linked ? (
                  <button
                    type="button"
                    onClick={() => unlink(p.id)}
                    disabled={signInMethods <= 1}
                    title={signInMethods <= 1 ? "This is your only way to sign in" : undefined}
                    className="rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
                  >
                    Disconnect
                  </button>
                ) : (
                  <a
                    href={`/auth/${p.id}?mode=link&next=${encodeURIComponent("/app?settings=account")}`}
                    className="rounded-md bg-zinc-800 px-2 py-1 text-xs text-zinc-100 hover:bg-zinc-700"
                  >
                    Connect
                  </a>
                )}
              </li>
            );
          })}
          {providers?.length === 0 && <li className="px-4 py-3 text-xs text-zinc-500">No social sign-in providers are configured on this server.</li>}
        </ul>
        <p className="mt-2 text-xs text-zinc-500">Connecting GitHub also lets TEKI verify which GitHub App installations are yours.</p>
      </div>
    </div>
  );
}

// ---------- Model ----------

function ModelTab() {
  const settings = useSettings();
  const presets = visiblePresets();
  const { preset, problem } = activeProvider(settings);
  const prefs = presetPrefs(settings, preset);
  const serverHasKey = getProviders().serverKeys.includes(preset.id);

  // Key field is local state (saved on change); re-read when the provider changes.
  const [key, setKey] = useState(() => loadKey(preset.id));
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState<{ kind: "info" | "ok" | "error"; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const setPrefs = (patch: Partial<PresetPrefs>) =>
    updateSettings((s: AppSettings) => ({
      ...s,
      provider: { ...s.provider, perPreset: { ...s.provider.perPreset, [preset.id]: { ...prefs, ...patch } } },
    }));

  function choosePreset(id: string) {
    updateSettings((s) => ({ ...s, provider: { ...s.provider, preset: id } }));
    setKey(loadKey(id));
    setModels([]);
    setStatus(null);
  }

  async function loadModels() {
    setLoading(true);
    setStatus({ kind: "info", text: "Checking key and loading models…" });
    try {
      const list = await api.models(activeProvider(settings).settings);
      setModels(list);
      setStatus({ kind: "ok", text: `Key works · ${list.length} models available` });
      if (!prefs.model && list.length) setPrefs({ model: list[0]! });
    } catch (err) {
      setStatus({ kind: "error", text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <label className={labelCls}>
        Provider
        <Select value={preset.id} onChange={choosePreset} ariaLabel="Provider" className="w-full" options={presets.map((p) => ({ value: p.id, label: p.label }))} />
      </label>

      {preset.id === "custom" && (
        <label className={labelCls}>
          Base URL
          <input
            className={inputCls}
            type="url"
            name="teki-provider-base-url"
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            spellCheck={false}
            placeholder="https://my-endpoint.example.com/v1"
            value={prefs.baseURL}
            onChange={(e) => setPrefs({ baseURL: e.target.value.trim() })}
          />
        </label>
      )}

      <label className={labelCls}>
        <span className="flex items-center justify-between">
          API key
          {preset.keyUrl && (
            <a href={preset.keyUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-brand-400 hover:underline">
              Get a key <Icon name="external" size={12} />
            </a>
          )}
        </span>
        <input
          className={inputCls}
          type="password"
          name="teki-provider-api-key"
          autoComplete="new-password"
          data-1p-ignore
          data-lpignore="true"
          data-bwignore
          spellCheck={false}
          placeholder={!preset.needsKey ? "Not required" : serverHasKey ? "Optional (server has a default key)" : "Paste your key"}
          value={key.key}
          onChange={(e) => {
            const next = { ...key, key: e.target.value };
            setKey(next);
            saveKey(preset.id, next.key.trim(), next.remembered);
          }}
        />
        <span className="flex items-center gap-2 font-normal text-zinc-500">
          <input
            type="checkbox"
            checked={key.remembered}
            onChange={(e) => {
              const next = { ...key, remembered: e.target.checked };
              setKey(next);
              saveKey(preset.id, next.key.trim(), next.remembered);
            }}
          />
          Remember on this device. Keys stay in this browser and are never saved on the server.
        </span>
      </label>

      <label className={labelCls}>
        Model
        <div className="flex gap-2">
          <input
            className={inputCls}
            list="teki-models"
            name="teki-provider-model"
            autoComplete="off"
            spellCheck={false}
            placeholder="Type a model id or load the list"
            value={prefs.model}
            onChange={(e) => setPrefs({ model: e.target.value.trim() })}
          />
          <button
            type="button"
            onClick={loadModels}
            disabled={loading}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            <Icon name="refresh" size={14} className={loading ? "animate-spin" : ""} />
            Load
          </button>
        </div>
        <datalist id="teki-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <span className="font-normal text-zinc-500">The model must support tool/function calling.</span>
      </label>

      {preset.kind === "anthropic" && (
        <div className={labelCls}>
          Effort
          <div className="grid grid-cols-3 gap-1 rounded-lg sm:grid-cols-5 border border-zinc-800 bg-zinc-900 p-1">
            {EFFORTS.map((e) => (
              <button
                key={e.value}
                type="button"
                title={e.hint}
                onClick={() => setPrefs({ effort: e.value })}
                className={`rounded-md px-2 py-1.5 text-xs transition ${
                  prefs.effort === e.value ? "bg-brand-600 text-white" : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                }`}
              >
                {e.value}
              </button>
            ))}
          </div>
          <span className="font-normal text-zinc-500">{EFFORTS.find((e) => e.value === prefs.effort)?.hint}</span>
        </div>
      )}

      <div
        className={`rounded-lg px-3 py-2 text-xs ${
          status?.kind === "error" || (!status && problem)
            ? "bg-red-500/10 text-red-300"
            : status?.kind === "ok" || !problem
              ? "bg-emerald-500/10 text-emerald-300"
              : "bg-zinc-900 text-zinc-400"
        }`}
      >
        {status?.text ?? problem ?? `Ready · ${preset.label} / ${prefs.model}`}
      </div>
    </div>
  );
}

// ---------- GitHub ----------

const INSTALL_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  claimed: { ok: true, text: "GitHub connected. The repositories are now available to everyone in this organization." },
  "already-yours": { ok: true, text: "Installation updated." },
  shared: { ok: true, text: "That GitHub account was already connected to another of your organizations, so it's now shared with this one too." },
  "owned-by-other": {
    ok: false,
    text: "That GitHub installation is already connected to another TEKI organization. An admin there can share it with this one (Settings → GitHub → “Share with…”).",
  },
  "not-found": { ok: false, text: "GitHub didn't report that installation. Try Refresh in a few seconds." },
  "not-verified": { ok: false, text: "GitHub says your GitHub account can't access that installation, so it wasn't connected." },
  "nothing-new": { ok: true, text: "No new installations: everything your GitHub account can access is already connected to an organization." },
  "none-found": { ok: false, text: "Your GitHub account can't access any installation of the TEKI app yet. Install it first." },
};

function GitHubTab({ status, user, installResult }: { status: Status; user: User; installResult: string | null }) {
  const { current } = useOrgs();
  const [mine, setMine] = useState<OrgInstallation[] | null>(null);
  const [unclaimed, setUnclaimed] = useState<Installation[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [moveTargets, setMoveTargets] = useState<{ id: string; name: string }[]>([]);
  const [githubLogin, setGithubLogin] = useState(false);
  const [repoCount, setRepoCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [banner, setBanner] = useState(installResult ? INSTALL_MESSAGES[installResult] : undefined);
  const isAdmin = user.role === "admin";

  const fetchAll = (refresh: boolean) => Promise.all([api.installations(), api.repos(refresh), auth.providers().catch(() => [])]);
  const apply = ([i, r, providers]: Awaited<ReturnType<typeof fetchAll>>) => {
    setMine(i.mine);
    setUnclaimed(i.unclaimed);
    setCanManage(i.canManage);
    setMoveTargets(i.moveTargets);
    setRepoCount(r.length);
    setGithubLogin(providers.some((p) => p.id === "github"));
  };

  async function load(refresh = false) {
    setRefreshing(true);
    setError(null);
    try {
      apply(await fetchAll(refresh));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  async function act(fn: () => Promise<unknown>, done: string) {
    setError(null);
    try {
      await fn();
      setBanner({ ok: true, text: done });
      await load(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const claim = (id: number) => act(() => api.claimInstallation(id), `Installation connected to ${current?.name}.`);
  const orgParam = current ? `org=${encodeURIComponent(current.id)}` : "";

  useEffect(() => {
    if (!status.githubConfigured) return;
    let alive = true;
    fetchAll(false)
      .then((r) => alive && apply(r))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
    // fetchAll/apply only use stable setters; re-run only when the app gets configured.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.githubConfigured]);

  if (!status.githubConfigured) {
    return (
      <div className="flex flex-col items-start gap-3 text-sm">
        <p className="text-zinc-300">TEKI needs a GitHub App to read repositories. Setup takes one click and only grants read access.</p>
        {isAdmin ? (
          <a href="/setup" className="rounded-lg bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-500">
            Create GitHub App
          </a>
        ) : (
          <p className="text-zinc-500">Ask your TEKI admin to create the GitHub App first.</p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      {banner && (
        <div className={`rounded-lg px-3 py-2 text-xs ${banner.ok ? "bg-emerald-500/10 text-emerald-300" : "bg-amber-500/10 text-amber-300"}`}>{banner.text}</div>
      )}

      <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <Icon name="github" size={22} className="text-zinc-300" />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{status.appSlug ?? "GitHub App"}</div>
          <div className="text-xs text-zinc-500">
            {repoCount == null ? "Loading…" : `${repoCount} repositories in ${current?.name ?? "this organization"} from ${mine?.length ?? 0} GitHub account(s)/org(s)`}
          </div>
        </div>
        <button
          type="button"
          onClick={() => load(true)}
          disabled={refreshing}
          className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
        >
          <Icon name="refresh" size={13} className={refreshing ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div>
        <div className="mb-2 text-xs font-medium text-zinc-400">GitHub accounts connected to {current?.name ?? "this organization"}</div>
        <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">
          {(mine ?? []).map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
              <span className="min-w-0 flex-1">
                {i.account} <span className="text-xs text-zinc-500">({i.accountType})</span>
                {!i.owned && (
                  <span className="ml-2 rounded-full border border-brand-400/30 bg-brand-500/10 px-2 py-0.5 text-[11px] text-brand-300">Shared from {i.ownerName}</span>
                )}
                <span className="block text-xs text-zinc-500">{i.repositorySelection === "all" ? "all repositories" : "selected repositories"}</span>
                {i.owned && i.sharedWith.length > 0 && (
                  <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-zinc-500">
                    Also used by
                    {i.sharedWith.map((o) => (
                      <span key={o.id} className="inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-800/60 py-0.5 pl-2 pr-1 text-[11px] text-zinc-300">
                        {o.name}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => act(() => api.unshareInstallation(i.id, o.id), `${i.account} is no longer shared with ${o.name}.`)}
                            className="rounded-full px-1 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-200"
                            title={`Stop sharing with ${o.name}`}
                            aria-label={`Stop sharing with ${o.name}`}
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              {canManage && i.owned && moveTargets.some((t) => !i.sharedWith.some((s) => s.id === t.id)) && (
                <Select
                  size="sm"
                  value=""
                  placeholder="Share with…"
                  onChange={(id) => {
                    const to = moveTargets.find((t) => t.id === id);
                    if (to) void act(() => api.shareInstallation(i.id, to.id), `${i.account} is now shared with ${to.name}. Its repositories are available there too.`);
                  }}
                  className="w-32"
                  menuClassName="w-64"
                  title="Let another organization you administer use these repositories too (chats, projects and members stay separate)"
                  options={moveTargets.filter((t) => !i.sharedWith.some((s) => s.id === t.id)).map((t) => ({ value: t.id, label: t.name, icon: "users" as const }))}
                />
              )}
              {canManage && i.owned && moveTargets.length > 0 && (
                <Select
                  size="sm"
                  value=""
                  placeholder="Move to…"
                  onChange={(id) => {
                    const to = moveTargets.find((t) => t.id === id);
                    if (to) void act(() => api.moveInstallation(i.id, to.id), `${i.account} moved to ${to.name}.`);
                  }}
                  className="w-28"
                  menuClassName="w-64"
                  title="Move this GitHub account to another organization you administer"
                  options={moveTargets.map((t) => ({ value: t.id, label: t.name, icon: "users" as const }))}
                />
              )}
              {canManage && (
                <button
                  type="button"
                  onClick={() => act(() => api.disconnectInstallation(i.id), `${i.account} disconnected from ${current?.name}.`)}
                  className="rounded-md border border-red-500/30 px-2 py-1 text-xs text-red-300 hover:bg-red-500/10"
                  title={
                    !i.owned
                      ? `Stop using it in this organization (${i.ownerName} keeps it)`
                      : i.sharedWith.length
                        ? `Remove from this organization; ${i.sharedWith[0].name} takes it over, and the others keep it (the app stays installed on GitHub)`
                        : "Remove from this organization (the app stays installed on GitHub)"
                  }
                >
                  {i.owned ? "Disconnect" : "Remove"}
                </button>
              )}
            </li>
          ))}
          {mine?.length === 0 && (
            <li className="px-4 py-3 text-zinc-500">
              {canManage ? "No GitHub accounts yet. Install the app on each GitHub account or organization whose repositories this organization should use." : "No GitHub accounts are connected to this organization yet. Ask an admin to connect them."}
            </li>
          )}
        </ul>
      </div>

      {isAdmin && unclaimed.length > 0 && (
        <div>
          <div className="mb-2 text-xs font-medium text-zinc-400">Not connected to any TEKI organization</div>
          <ul className="divide-y divide-zinc-800 rounded-xl border border-dashed border-zinc-700">
            {unclaimed.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <span>
                  {i.account} <span className="text-xs text-zinc-500">({i.accountType})</span>
                </span>
                <button type="button" onClick={() => claim(i.id)} className="rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-200 hover:bg-zinc-800">
                  Connect to {current?.name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {status.installUrl && canManage && (
          <a href={`/github/install?${orgParam}`} className="flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-xs font-medium text-white hover:bg-brand-500">
            <Icon name="plus" size={14} /> Install on a GitHub account / organization
          </a>
        )}
        {canManage && githubLogin && (
          <a
            href={`/auth/github?mode=install&${orgParam}&next=${encodeURIComponent("/app?settings=github")}`}
            className="rounded-lg border border-zinc-800 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800"
            title="Connect installations your GitHub account can already access (verified with GitHub)"
          >
            Connect existing installations
          </a>
        )}
        {isAdmin && !status.appFromEnv && (
          <a href="/setup" className="rounded-lg border border-zinc-800 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800">
            Re-run app setup
          </a>
        )}
      </div>
      {mine !== null && !canManage && current && (
        <p className="text-xs text-zinc-500">Only admins and the owner of {current.name} can connect GitHub accounts.</p>
      )}
      {canManage && (
        <p className="text-xs text-zinc-500">
          Repeat “Install” for each GitHub organization (an owner of that GitHub org has to approve it). Every member of {current?.name} can then use those repositories.
        </p>
      )}
      {!isAdmin && (
        <p className="text-xs text-zinc-500">
          If GitHub says you can&apos;t install this app, ask the TEKI admin to make it public (GitHub → Settings → Developer settings → GitHub Apps → {status.appSlug} → Make public).
        </p>
      )}
    </div>
  );
}

// ---------- Preferences ----------

function PreferencesTab() {
  const s = useSettings();
  const set = (patch: Partial<AppSettings["prefs"]>) => updateSettings((x) => ({ ...x, prefs: { ...x.prefs, ...patch } }));
  return (
    <div className="flex flex-col gap-2">
      <Toggle
        label="Show reasoning"
        hint="Include the model's reasoning summary in the step trace (when the provider returns it)."
        checked={s.prefs.showThinking}
        onChange={(v) => set({ showThinking: v })}
      />
      <Toggle
        label="Keep steps expanded"
        hint="Leave the list of searches and files read open after an answer finishes."
        checked={s.prefs.expandTrace}
        onChange={(v) => set({ expandTrace: v })}
      />
      <Toggle
        label="Enter to send"
        hint="Enter sends and Shift+Enter adds a new line. When off, use Ctrl/⌘+Enter to send."
        checked={s.prefs.enterToSend}
        onChange={(v) => set({ enterToSend: v })}
      />
      <p className="mt-3 text-xs text-zinc-500">Preferences are saved automatically to your account, so they follow you to any device.</p>
    </div>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl p-3 hover:bg-zinc-900">
      <span>
        <span className="block text-sm text-zinc-100">{label}</span>
        <span className="block text-xs text-zinc-500">{hint}</span>
      </span>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-5 w-9 rounded-full bg-zinc-700 transition peer-checked:bg-brand-600 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-400" />
        <span className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition peer-checked:translate-x-4" />
      </span>
    </label>
  );
}
