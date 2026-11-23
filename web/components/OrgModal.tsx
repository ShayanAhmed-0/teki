"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { canManageRole, refreshOrgs, ROLE_INFO, switchOrg, useOrgs } from "@/lib/orgs";
import type { InvitePreview, InviteResult, OrgInvite, OrgMember, OrgOverview, OrgRole, User } from "@/lib/types";
import { Select } from "./Select";
import { Icon, Modal, inputCls, labelCls } from "./ui";

const RANK: Record<OrgRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };
const btn = "rounded-lg border border-zinc-700 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-800 disabled:opacity-40";
const danger = "rounded-lg border border-red-500/30 px-2.5 py-1 text-xs text-red-300 hover:bg-red-500/10 disabled:opacity-40";

function RoleBadge({ role }: { role: OrgRole }) {
  const color =
    role === "owner" ? "bg-amber-400/15 text-amber-300 ring-amber-400/30"
    : role === "admin" ? "bg-brand-500/15 text-brand-200 ring-brand-500/30"
    : role === "member" ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/25"
    : "bg-zinc-500/15 text-zinc-300 ring-zinc-500/30";
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ${color}`}>{ROLE_INFO[role].label}</span>;
}

/** Settings of the current workspace: overview & setup, people, roles, name / leave / delete. */
export default function OrgModal({
  open,
  onClose,
  user,
  tab,
  onTab,
  onOpenGitHub,
  onAskHelp,
}: {
  open: boolean;
  onClose: () => void;
  user: User;
  tab: OrgTab;
  onTab: (t: OrgTab) => void;
  onOpenGitHub: () => void;
  onAskHelp: (prompt: string) => void;
}) {
  const { current } = useOrgs();
  return (
    <Modal open={open} onClose={onClose} title={current ? (current.personal ? `Personal workspace · ${current.name}` : `Organization · ${current.name}`) : "Organization"} wide>
      {current && open && <OrgSettings key={current.id} user={user} tab={tab} onTab={onTab} onOpenGitHub={onOpenGitHub} onAskHelp={onAskHelp} />}
    </Modal>
  );
}

export type OrgTab = "overview" | "people" | "roles" | "settings";

const TABS: { id: OrgTab; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "people", label: "People" },
  { id: "roles", label: "Roles" },
  { id: "settings", label: "Settings" },
];

function OrgSettings({
  user,
  tab,
  onTab,
  onOpenGitHub,
  onAskHelp,
}: {
  user: User;
  tab: OrgTab;
  onTab: (t: OrgTab) => void;
  onOpenGitHub: () => void;
  onAskHelp: (prompt: string) => void;
}) {
  const { current } = useOrgs();
  const org = current!;
  const isAdmin = RANK[org.role] >= RANK.admin;
  const [members, setMembers] = useState<OrgMember[] | null>(null);
  const [invites, setInvites] = useState<OrgInvite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(org.name);
  const [lastInvite, setLastInvite] = useState<InviteResult | null>(null);
  const [emailOn, setEmailOn] = useState<boolean | null>(null);
  useEffect(() => {
    api.status().then((s) => setEmailOn(Boolean(s.inviteEmails)), () => setEmailOn(false));
  }, []);

  async function load() {
    try {
      const r = await api.members(org.id);
      setMembers(r.members);
      setInvites(r.invites);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  useEffect(() => {
    let alive = true;
    api.members(org.id).then(
      (r) => {
        if (!alive) return;
        setMembers(r.members);
        setInvites(r.invites);
      },
      (err: Error) => alive && setError(err.message),
    );
    return () => {
      alive = false;
    };
  }, [org.id]);

  // Emails go out in the background: re-check the invitations until none is still sending.
  useEffect(() => {
    if (!invites.some((i) => i.emailStatus === "sending")) return;
    const t = setTimeout(() => {
      api.members(org.id).then(
        (r) => {
          setMembers(r.members);
          setInvites(r.invites);
        },
        () => {},
      );
    }, 2500);
    return () => clearTimeout(t);
  }, [invites, org.id]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await Promise.all([load(), refreshOrgs()]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    // Fixed minimum height so the modal (centred on screen) doesn't resize and make the tab bar jump between tabs.
    <div className="flex min-h-[min(600px,calc(85vh-3.5rem))] flex-col text-sm">
      <div className="teki-scroll flex items-center gap-1 overflow-x-auto border-b border-zinc-800 px-3 pt-3 sm:px-5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onTab(t.id)}
            className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-xs font-medium whitespace-nowrap ${tab === t.id ? "border-brand-500 text-zinc-100" : "border-transparent text-zinc-500 hover:text-zinc-300"}`}
          >
            {t.label}
          </button>
        ))}
        <span className="flex-1" />
        <span className="mb-1.5 hidden shrink-0 items-center gap-1.5 text-[11px] whitespace-nowrap text-zinc-500 sm:flex">
          You&apos;re <RoleBadge role={org.role} />
        </span>
      </div>

      <div className="flex flex-col gap-6 p-4 sm:p-5">
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}

        {tab === "overview" && <OverviewTab org={org} onTab={onTab} onOpenGitHub={onOpenGitHub} onAskHelp={onAskHelp} />}

        {tab === "people" && (
          <>
            {org.personal && (
              <p className="rounded-lg bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
                This is your personal workspace. To work with a team, create a team organization from the workspace switcher and invite people there.
              </p>
            )}
            {isAdmin && !org.personal && (
              <InviteForm
                orgId={org.id}
                actorRole={org.role}
                emailOn={emailOn}
                onInvited={async (r) => {
                  setLastInvite(r);
                  await load();
                }}
              >
                {lastInvite && <InviteResultBox key={lastInvite.invite.id} result={lastInvite} status={invites.find((i) => i.id === lastInvite.invite.id)} />}
              </InviteForm>
            )}
            <section>
              <h3 className="mb-2 text-xs font-medium tracking-wide text-zinc-500 uppercase">Members {members ? `(${members.length})` : ""}</h3>
              {!members && <p className="text-xs text-zinc-500">Loading…</p>}
              <ul className="divide-y divide-zinc-800 rounded-xl border border-zinc-800">
                {members?.map((m) => (
                  <MemberRow key={m.userId} member={m} me={user.id} actorRole={org.role} personal={org.personal} onRun={run} orgId={org.id} />
                ))}
              </ul>
            </section>
            {isAdmin && invites.length > 0 && (
              <section>
                <h3 className="mb-2 text-xs font-medium tracking-wide text-zinc-500 uppercase">Pending invitations</h3>
                <ul className="divide-y divide-zinc-800 rounded-xl border border-dashed border-zinc-700">
                  {invites.map((i) => (
                    <li key={i.id} className="flex items-center gap-3 px-4 py-2.5">
                      <Icon name="lock" size={14} className="text-zinc-500" />
                      <span className="min-w-0 flex-1 truncate">{i.email}</span>
                      <RoleBadge role={i.role} />
                      {i.emailStatus === "sending" && <span className="text-[11px] text-zinc-500">Emailing…</span>}
                      {i.emailStatus === "sent" && <span className="text-[11px] text-emerald-400/80">Emailed</span>}
                      {i.emailStatus === "failed" && (
                        <span className="text-[11px] text-amber-300" title={i.emailError ?? undefined}>
                          Email failed
                        </span>
                      )}
                      <span className="hidden text-[11px] text-zinc-500 sm:inline">expires {new Date(i.expiresAt).toLocaleDateString()}</span>
                      <button
                        type="button"
                        className={btn}
                        title={emailOn ? "New link, emailed again (the old link stops working)" : "Create a new link (the old one stops working)"}
                        onClick={() => run(async () => setLastInvite(await api.resendInvite(org.id, i.id)))}
                      >
                        {emailOn ? "Resend" : "New link"}
                      </button>
                      <button type="button" className={danger} onClick={() =>
                          run(async () => {
                            await api.revokeInvite(org.id, i.id);
                            // The link shown above stops working, so don't keep offering it.
                            setLastInvite((cur) => (cur?.invite.id === i.id ? null : cur));
                          })
                        }
                      >
                        Revoke
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {!isAdmin && !org.personal && <p className="text-xs text-zinc-500">Only admins and the owner can invite or remove people.</p>}
          </>
        )}

        {tab === "roles" && (
          <>
            <p className="text-xs text-zinc-400">
              You&apos;re <b className="text-zinc-200">{ROLE_INFO[org.role].label.toLowerCase()}</b> of {org.name}: {ROLE_INFO[org.role].hint}
            </p>
            <RoleTable />
          </>
        )}

        {tab === "settings" && (
          <>
            <section className="flex flex-col gap-2">
              <h3 className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Name</h3>
              {isAdmin ? (
                <div className="flex gap-2">
                  <input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} />
                  <button type="button" className={btn} disabled={!name.trim() || name.trim() === org.name} onClick={() => run(() => api.renameOrg(org.id, name.trim()))}>
                    Rename
                  </button>
                </div>
              ) : (
                <p className="text-zinc-300">{org.name}</p>
              )}
            </section>
            {org.personal ? (
              <p className="text-xs text-zinc-500">Your personal workspace can&apos;t be deleted, left or transferred.</p>
            ) : (
              <DangerZone orgId={org.id} orgName={org.name} role={org.role} personal={org.personal} me={user.id} onError={setError} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Where this workspace stands: GitHub, people, projects, and what's shared. */
function OverviewTab({
  org,
  onTab,
  onOpenGitHub,
  onAskHelp,
}: {
  org: { id: string; name: string; role: OrgRole; personal: boolean };
  onTab: (t: OrgTab) => void;
  onOpenGitHub: () => void;
  onAskHelp: (prompt: string) => void;
}) {
  const [o, setO] = useState<OrgOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.orgOverview(org.id).then(
      (r) => alive && setO(r),
      (err: Error) => alive && setError(err.message),
    );
    return () => {
      alive = false;
    };
  }, [org.id]);
  const isAdmin = RANK[org.role] >= RANK.admin;

  const steps = o
    ? [
        {
          done: o.githubAccounts.length > 0,
          title: "Connect GitHub",
          body: o.githubAccounts.length
            ? `${o.githubAccounts.join(", ")} · ${o.repoCount} repositories`
            : !o.githubConfigured
              ? "The TEKI GitHub App isn't set up on this server yet."
              : `No GitHub account is connected to ${o.personal ? "your workspace" : "this organization"} yet, so TEKI can't read any code here.${isAdmin ? "" : " Ask an admin to connect one."}`,
          action: isAdmin ? { label: o.githubAccounts.length ? "Manage" : "Connect GitHub", run: onOpenGitHub } : null,
        },
        ...(o.personal
          ? []
          : [
              {
                done: o.members > 1,
                title: "Invite your team",
                body: `${o.members} member${o.members === 1 ? "" : "s"}${o.pendingInvites ? ` · ${o.pendingInvites} invitation${o.pendingInvites === 1 ? "" : "s"} pending` : ""}`,
                action: { label: isAdmin ? "Invite people" : "See people", run: () => onTab("people") },
              },
            ]),
        {
          done: o.projectCount > 0,
          title: "Add projects",
          body: o.projectCount
            ? `${o.projectCount} project${o.projectCount === 1 ? "" : "s"}${o.restrictedProjects ? ` (${o.restrictedProjects} restricted)` : ""} · ${o.sowCount} SOW${o.sowCount === 1 ? "" : "s"}`
            : o.personal
              ? "Create a project with the + next to “Projects” in the sidebar."
              : "Create a project with the + next to “Projects”, or move one in from your personal workspace (open it → Access & organization → Move).",
          action: null,
        },
      ]
    : [];

  return (
    <>
      <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-500/15 text-brand-300">
            <Icon name={org.personal ? "user" : "users"} size={18} />
          </div>
          <div className="text-xs leading-relaxed text-zinc-400">
            {org.personal ? (
              <>
                <b className="text-zinc-200">Your personal workspace</b> is just for you: your own GitHub account, projects and experiments. To share with a team, create a{" "}
                <b className="text-zinc-200">team organization</b> from the workspace switcher (top-left).
              </>
            ) : (
              <>
                <b className="text-zinc-200">{org.name}</b> is a team organization: a separate, shared workspace with its own GitHub connections, projects and SOWs. Nothing from your
                personal workspace shows up here unless you move it in.
              </>
            )}
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-xs font-medium tracking-wide text-zinc-500 uppercase">{o && steps.every((s) => s.done) ? "All set" : "Setup"}</h3>
        {error && <p className="text-xs text-red-400">{error}</p>}
        {!o && !error && <p className="text-xs text-zinc-500">Loading…</p>}
        <ol className="flex flex-col gap-2">
          {steps.map((s, i) => (
            <li key={s.title} className="flex items-center gap-3 rounded-xl border border-zinc-800 px-4 py-3">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${s.done ? "bg-emerald-500/15 text-emerald-300" : "bg-zinc-800 text-zinc-400"}`}
              >
                {s.done ? <Icon name="check" size={13} strokeWidth={3} /> : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm text-zinc-100">{s.title}</div>
                <div className="text-xs text-zinc-500">{s.body}</div>
              </div>
              {s.action && (
                <button type="button" className={s.done ? btn : "rounded-lg bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-500"} onClick={s.action.run}>
                  {s.action.label}
                </button>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-zinc-800 p-4">
          <div className="mb-1.5 text-xs font-medium text-zinc-200">Shared with everyone here</div>
          <ul className="list-disc pl-4 text-xs leading-relaxed text-zinc-400">
            <li>GitHub repositories connected to this workspace</li>
            <li>Projects, with their screenshots and documents (unless a project is restricted)</li>
            <li>Scope-of-work documents</li>
          </ul>
        </div>
        <div className="rounded-xl border border-zinc-800 p-4">
          <div className="mb-1.5 text-xs font-medium text-zinc-200">Private to each person</div>
          <ul className="list-disc pl-4 text-xs leading-relaxed text-zinc-400">
            <li>Chats (nobody else sees yours)</li>
            <li>AI model settings and API keys</li>
            <li>Your other workspaces</li>
          </ul>
        </div>
      </section>

      <button
        type="button"
        onClick={() => onAskHelp("How do workspaces and organizations work in TEKI, and what should I do next in mine?")}
        className="flex items-center gap-2 self-start rounded-lg border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900"
      >
        <Icon name="help" size={14} className="text-brand-300" /> Still confused? Ask TEKI about organizations
      </button>
    </>
  );
}

function InviteForm({
  orgId,
  actorRole,
  emailOn,
  onInvited,
  children,
}: {
  orgId: string;
  actorRole: OrgRole;
  emailOn: boolean | null;
  onInvited: (r: InviteResult) => Promise<void>;
  children?: ReactNode;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRole>("member");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const roles: OrgRole[] = actorRole === "owner" ? ["admin", "member", "viewer"] : ["member", "viewer"];

  async function invite() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.invite(orgId, email.trim(), role);
      setEmail("");
      await onInvited(r);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
      <h3 className="mb-1 text-sm font-medium text-zinc-100">Invite people</h3>
      <p className="mb-3 text-xs text-zinc-500">
        {emailOn
          ? "You get the invite link right away to share however you like, and TEKI also emails it to the address. Only someone signed in with that email can join. Links expire after 14 days."
          : "TEKI creates an invite link. Send it to the person; only someone signed in with that email can join. Links expire after 14 days. (Set up SMTP in .env to email invitations automatically.)"}
      </p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) void invite();
        }}
      >
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="teammate@company.com" className={`${inputCls.replace("w-full ", "")} min-w-0 basis-full flex-1 sm:min-w-56 sm:basis-0`} />
        <Select
          value={role}
          onChange={setRole}
          className="w-32"
          ariaLabel="Role"
          menuClassName="w-72"
          options={roles.map((r) => ({ value: r, label: ROLE_INFO[r].label, hint: ROLE_INFO[r].hint }))}
        />
        <button type="submit" disabled={!email.trim() || busy} className="rounded-lg bg-brand-600 px-3 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-50">
          {busy ? "Creating…" : emailOn ? "Invite" : "Create invite link"}
        </button>
      </form>
      {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
      {children}
    </section>
  );
}

/** A new invitation: its link right away (to copy), plus how the background email is going. */
function InviteResultBox({ result, status }: { result: InviteResult; status?: OrgInvite }) {
  const [copied, setCopied] = useState(false);
  const email = result.invite.email;
  const state = result.emailing ? (status?.emailStatus ?? "sending") : null;
  return (
    <div className={`mt-3 rounded-lg border p-3 ${state === "failed" ? "border-amber-500/30 bg-amber-500/5" : "border-emerald-500/30 bg-emerald-500/5"}`}>
      <p className="text-xs text-emerald-300">Invite link for {email} is ready. Copy it now; it won&apos;t be shown again.</p>
      <div className="mt-2 flex gap-2">
        <input readOnly value={result.link} onFocus={(e) => e.target.select()} className={`${inputCls} font-mono text-xs`} />
        <button
          type="button"
          className={btn}
          title="Copy the invite link"
          onClick={async () => {
            await navigator.clipboard.writeText(result.link);
            setCopied(true);
          }}
        >
          <Icon name={copied ? "check" : "copy"} size={13} />
        </button>
      </div>
      {state && (
        <p className={`mt-2 text-[11px] ${state === "failed" ? "text-amber-300" : "text-zinc-400"}`}>
          {state === "sending" && <>Also emailing it to {email}…</>}
          {state === "sent" && <>Also emailed to {email}.</>}
          {state === "failed" && <>The email to {email} couldn&apos;t be sent{status?.emailError ? ` (${status.emailError})` : ""}. Share the link above instead.</>}
        </p>
      )}
    </div>
  );
}

function MemberRow({
  member,
  me,
  actorRole,
  personal,
  orgId,
  onRun,
}: {
  member: OrgMember;
  me: string;
  actorRole: OrgRole;
  personal: boolean;
  orgId: string;
  onRun: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const [confirm, setConfirm] = useState<"remove" | "transfer" | null>(null);
  const isMe = member.userId === me;
  const manageable = !isMe && canManageRole(actorRole, member.role);
  const roleOptions: OrgRole[] = actorRole === "owner" ? ["admin", "member", "viewer"] : ["member", "viewer"];
  const initials = member.name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

  return (
    <li className="flex items-center gap-3 px-4 py-2.5" onMouseLeave={() => setConfirm(null)}>
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-semibold text-zinc-200">{initials || "?"}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-zinc-100">
          {member.name} {isMe && <span className="text-xs text-zinc-500">(you)</span>}
        </div>
        <div className="truncate text-[11px] text-zinc-500">{member.email}</div>
      </div>
      {manageable ? (
        <Select
          size="sm"
          value={member.role}
          onChange={(r) => onRun(() => api.setMemberRole(orgId, member.userId, r))}
          className="w-28"
          title="Change role"
          ariaLabel={`Role of ${member.name}`}
          menuClassName="w-72"
          options={roleOptions.map((r) => ({ value: r, label: ROLE_INFO[r].label, hint: ROLE_INFO[r].hint }))}
        />
      ) : (
        <RoleBadge role={member.role} />
      )}
      {confirm === "remove" ? (
        <button type="button" className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-500" onClick={() => onRun(() => api.removeMember(orgId, member.userId))}>
          Confirm remove
        </button>
      ) : confirm === "transfer" ? (
        <button type="button" className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-500" onClick={() => onRun(() => api.transferOwnership(orgId, member.userId))}>
          Make owner (you become admin)
        </button>
      ) : (
        <>
          {actorRole === "owner" && !isMe && !personal && (
            <button type="button" className={btn} onClick={() => setConfirm("transfer")} title="Transfer ownership">
              Make owner
            </button>
          )}
          {manageable && (
            <button type="button" className={danger} onClick={() => setConfirm("remove")}>
              Remove
            </button>
          )}
        </>
      )}
    </li>
  );
}

function RoleTable() {
  const rows: [string, OrgRole][] = [
    ["Chat with TEKI, read projects, SOWs & files", "viewer"],
    ["Create & edit projects, SOWs, screenshots, documents", "member"],
    ["Invite & remove people, connect GitHub, delete projects", "admin"],
    ["Manage admins, transfer ownership, delete the organization", "owner"],
  ];
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium tracking-wide text-zinc-500 uppercase">What each role can do</h3>
      <div className="overflow-hidden rounded-xl border border-zinc-800 text-xs">
        <div className="grid grid-cols-[minmax(0,1fr)_repeat(4,3.25rem)] gap-x-1 sm:grid-cols-[1fr_repeat(4,4.5rem)] bg-zinc-900 px-3 py-2 text-zinc-400">
          <span />
          {(["viewer", "member", "admin", "owner"] as const).map((r) => (
            <span key={r} className="text-center text-[11px] sm:text-xs">
              {ROLE_INFO[r].label}
            </span>
          ))}
        </div>
        {rows.map(([label, min]) => (
          <div key={label} className="grid grid-cols-[minmax(0,1fr)_repeat(4,3.25rem)] gap-x-1 sm:grid-cols-[1fr_repeat(4,4.5rem)] border-t border-zinc-800 px-3 py-2 text-zinc-300">
            <span>{label}</span>
            {(["viewer", "member", "admin", "owner"] as const).map((r) => (
              <span key={r} className="flex justify-center">
                {RANK[r] >= RANK[min] ? <Icon name="check" size={13} className="text-emerald-400" /> : <span className="text-zinc-700">–</span>}
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-zinc-500">Chats are private to each person. Projects, SOWs, files and GitHub repositories are shared with the whole organization.</p>
    </section>
  );
}

function DangerZone({ orgId, orgName, role, personal, me, onError }: { orgId: string; orgName: string; role: OrgRole; personal: boolean; me: string; onError: (m: string) => void }) {
  const { orgs } = useOrgs();
  const [confirm, setConfirm] = useState("");
  const fallback = orgs.find((o) => o.personal)?.id ?? orgs.find((o) => o.id !== orgId)?.id;
  if (personal) return null;

  async function leave() {
    try {
      await api.removeMember(orgId, me);
      if (fallback) await switchOrg(fallback);
    } catch (err) {
      onError((err as Error).message);
    }
  }
  async function remove() {
    try {
      await api.deleteOrg(orgId);
      if (fallback) await switchOrg(fallback);
    } catch (err) {
      onError((err as Error).message);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-red-500/20 p-4">
      {role !== "owner" ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-zinc-400">Leave {orgName}. You lose access to its projects, repositories and your chats in it.</p>
          <button type="button" className={danger} onClick={leave}>
            Leave organization
          </button>
        </div>
      ) : (
        <>
          <p className="text-xs text-zinc-400">
            Deleting removes all of this organization&apos;s projects, SOWs, files and chats for every member, and disconnects its GitHub installations. Type the name to confirm.
          </p>
          <div className="flex gap-2">
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={orgName} className={inputCls} />
            <button type="button" className="shrink-0 rounded-lg bg-red-600 px-3 text-xs font-medium text-white hover:bg-red-500 disabled:opacity-40" disabled={confirm !== orgName} onClick={remove}>
              Delete organization
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function CreateOrgModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    setError(null);
    try {
      const org = await api.createOrg(name.trim());
      await switchOrg(org.id, "/app?org=setup");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <Modal open={open} onClose={onClose} title="Create a team organization">
      <form
        className="flex flex-col gap-4 p-4 sm:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void create();
        }}
      >
        <label className={labelCls}>
          Name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme Software House" className={inputCls} />
        </label>
        <div className="rounded-lg bg-zinc-900 px-3 py-2.5 text-xs leading-relaxed text-zinc-400">
          A team organization is a <b className="text-zinc-200">separate, shared workspace</b>: it starts empty, with its own GitHub connections, projects and SOWs. You&apos;ll be
          the owner. Next, TEKI shows a short setup: connect GitHub, invite your team, and add or move in projects.
        </div>
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800">
            Cancel
          </button>
          <button type="submit" disabled={!name.trim() || busy} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50">
            {busy ? "Creating…" : "Create organization"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Shown when the app is opened from an invite link (/app?invite=<token>). */
export function InviteAcceptModal({ token, user, onClose }: { token: string; user: User; onClose: () => void }) {
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.previewInvite(token).then(setPreview, (err: Error) => setError(err.message));
  }, [token]);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const org = await api.acceptInvite(token);
      await switchOrg(org.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title="Invitation">
      <div className="flex flex-col gap-4 p-4 sm:p-5 text-sm">
        {!preview && !error && <p className="text-zinc-500">Loading…</p>}
        {preview && (
          <>
            <p className="text-zinc-300">
              {preview.invitedBy ? <b className="text-zinc-100">{preview.invitedBy}</b> : "Someone"} invited <b className="text-zinc-100">{preview.email}</b> to join{" "}
              <b className="text-zinc-100">{preview.orgName}</b> as {ROLE_INFO[preview.role].label.toLowerCase()}.
            </p>
            <p className="text-xs text-zinc-500">{ROLE_INFO[preview.role].hint}</p>
            {!preview.emailMatches && (
              <div className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-300">
                This invitation is for <b>{preview.email}</b>, but you&apos;re signed in as <b>{user.email}</b>. Sign out and sign in (or create an account) with {preview.email}{" "}
                to accept.
                {/@users\.noreply\.github\.com$/i.test(user.email) && (
                  <span className="mt-1 block text-amber-200/80">
                    Your account uses GitHub&apos;s private placeholder address because GitHub didn&apos;t share your email. Either ask for an invitation to {user.email}, or sign up with
                    email and password using {preview.email}.
                  </span>
                )}
              </div>
            )}
          </>
        )}
        {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800">
            Not now
          </button>
          <button
            type="button"
            disabled={!preview?.emailMatches || busy}
            onClick={accept}
            className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-50"
          >
            {busy ? "Joining…" : `Join ${preview?.orgName ?? ""}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
