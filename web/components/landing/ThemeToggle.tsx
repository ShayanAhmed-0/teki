"use client";

import { useLayoutEffect } from "react";
import { Icon } from "@/components/ui";

const KEY = "teki-theme";

function current(): "light" | "dark" {
  const stored = localStorage.getItem(KEY);
  if (stored === "light" || stored === "dark") return stored;
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/**
 * Light/dark switch for the landing page. The inline script in the root layout sets <html data-theme> before paint;
 * this re-applies it after React's dev remount and flips it on click. The sun/moon icon follows the attribute in CSS,
 * so no React state is needed (and nothing can mismatch on hydration).
 */
export default function ThemeToggle() {
  useLayoutEffect(() => {
    document.documentElement.setAttribute("data-theme", current());
  }, []);

  function toggle() {
    const next = current() === "dark" ? "light" : "dark";
    localStorage.setItem(KEY, next);
    document.documentElement.setAttribute("data-theme", next);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label="Switch between light and dark mode"
      title="Light / dark mode"
      className="teki-theme-toggle relative flex h-9 w-9 items-center justify-center rounded-lg border border-l-line bg-l-surface text-l-muted transition hover:border-brand-400/50 hover:text-l-fg"
    >
      <Icon name="sun" size={16} className="teki-icon-sun" />
      <Icon name="moon" size={16} className="teki-icon-moon" />
    </button>
  );
}
