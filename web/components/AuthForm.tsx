"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { auth } from "@/lib/api";
import type { AuthProvider } from "@/lib/types";
import BrandIcon from "./BrandIcon";
import { inputCls, labelCls } from "./ui";
import { TekiMark } from "@/components/brand/Logo";

/** Only allow same-site relative redirects after login (no open redirects). */
function nextUrl(): string {
  const next = new URLSearchParams(window.location.search).get("next") || "/app";
  return next.startsWith("/") && !next.startsWith("//") ? next : "/app";
}

export default function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<AuthProvider[]>([]);

  // Load enabled social providers; show errors handed back from a social sign-in (?auth_error=...).
  useEffect(() => {
    let alive = true;
    auth
      .providers()
      .then((p) => {
        if (!alive) return;
        setProviders(p);
        const err = new URLSearchParams(window.location.search).get("auth_error");
        if (err) setError(err);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  function social(id: string) {
    setBusy(true);
    // Full navigation: /auth/* is a backend route that redirects to the provider and back.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/auth/${id}?next=${encodeURIComponent(nextUrl())}`);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "signup") await auth.signup(name, email, password);
      else await auth.login(email, password);
      // Full navigation so the app boots fresh with the new session.
      window.location.assign(nextUrl());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const isSignup = mode === "signup";
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-[radial-gradient(ellipse_at_top,rgba(2,119,189,0.075),transparent_55%)] p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <Link
            href="/"
            title="TEKI home"
            className="mx-auto mb-4 flex w-fit"
          >
            <TekiMark size={48} decorative />
          </Link>
          <h1 className="text-2xl font-semibold text-zinc-100">{isSignup ? "Create your TEKI account" : "Welcome back"}</h1>
          <p className="mt-1.5 text-sm text-zinc-500">Technically Eligible Knowledge Interface</p>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-6 shadow-2xl backdrop-blur">
          {providers.length > 0 && (
            <>
              <div className={`grid gap-2 ${providers.length > 1 ? "grid-cols-2" : ""}`}>
                {providers.map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    disabled={busy}
                    onClick={() => social(p.id)}
                    className={`flex items-center justify-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2.5 text-sm font-medium text-zinc-100 transition hover:border-zinc-700 hover:bg-zinc-800 disabled:opacity-60 ${
                      providers.length % 2 === 1 && i === 0 && providers.length > 1 ? "col-span-2" : ""
                    }`}
                  >
                    <BrandIcon id={p.id} />
                    {providers.length > 2 && !(providers.length % 2 === 1 && i === 0) ? p.label : `Continue with ${p.label}`}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 text-[11px] tracking-wide text-zinc-500 uppercase">
                <span className="h-px flex-1 bg-zinc-800" />
                or {isSignup ? "sign up" : "sign in"} with email
                <span className="h-px flex-1 bg-zinc-800" />
              </div>
            </>
          )}
          {isSignup && (
            <label className={labelCls}>
              Name
              <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required autoFocus />
            </label>
          )}
          <label className={labelCls}>
            Email
            <input
              className={inputCls}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete={isSignup ? "email" : "username"}
              required
              autoFocus={!isSignup}
            />
          </label>
          <label className={labelCls}>
            Password
            <input
              className={inputCls}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={isSignup ? "new-password" : "current-password"}
              minLength={isSignup ? 8 : undefined}
              required
            />
            {isSignup && <span className="font-normal text-zinc-500">At least 8 characters.</span>}
          </label>

          {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}

          <button
            type="submit"
            disabled={busy}
            className="mt-1 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-500 disabled:opacity-60"
          >
            {busy ? (isSignup ? "Creating account…" : "Signing in…") : isSignup ? "Create account" : "Sign in"}
          </button>
        </form>

        <p className="mt-5 text-center text-sm text-zinc-500">
          <Link href="/" className="mr-3 text-zinc-500 hover:text-zinc-300">← Home</Link>
          {isSignup ? "Already have an account? " : "New to TEKI? "}
          <Link href={isSignup ? "/login" : "/signup"} className="font-medium text-brand-400 hover:underline">
            {isSignup ? "Sign in" : "Create an account"}
          </Link>
        </p>
      </div>
    </div>
  );
}
