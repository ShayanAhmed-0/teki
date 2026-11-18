"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { auth } from "@/lib/api";

/** Nav / hero buttons: "Sign in · Get started" for visitors, "Open TEKI" when already signed in. */
export default function AuthCta({ variant }: { variant: "nav" | "hero" | "footer" }) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let alive = true;
    auth
      .me()
      .then(() => alive && setSignedIn(true))
      .catch(() => alive && setSignedIn(false));
    return () => {
      alive = false;
    };
  }, []);

  const primary =
    variant === "nav"
      ? "rounded-lg bg-l-fg px-3.5 py-1.5 text-sm font-medium whitespace-nowrap text-l-bg transition hover:opacity-85"
      : "rounded-xl bg-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-[0_8px_24px_-8px_rgb(2_119_189_/_0.35)] transition hover:bg-brand-500";

  if (signedIn) {
    return (
      <Link href="/app" className={primary}>
        Open TEKI →
      </Link>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {variant === "nav" && (
        <Link href="/login" className="rounded-lg px-3 py-1.5 text-sm whitespace-nowrap text-l-text transition hover:text-l-fg">
          Sign in
        </Link>
      )}
      <Link href="/signup" className={primary}>
        {variant === "nav" ? "Get started" : "Get started, it takes a minute"}
      </Link>
    </div>
  );
}
