"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { TekiMark, TekiWordmark } from "@/components/brand/Logo";
import { Icon } from "@/components/ui";
import AuthCta from "./AuthCta";
import ThemeToggle from "./ThemeToggle";

const LINKS = [
  { id: "ask", label: "Ask TEKI" },
  { id: "features", label: "Features" },
  { id: "sales", label: "For sales" },
  { id: "how", label: "How it works" },
  { id: "security", label: "Security" },
  { id: "faq", label: "FAQ" },
];

/**
 * Landing-page top bar. Transparent over the hero, a frosted bar once you scroll; the link for the section in view is
 * highlighted; on small screens the links move into a menu. The page scrolls inside `.teki-landing`, not the window.
 */
export default function LandingNav() {
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".teki-landing");
    if (!root) return;
    const onScroll = () => setScrolled(root.scrollTop > 8);
    const first = requestAnimationFrame(onScroll); // e.g. reloaded halfway down the page
    root.addEventListener("scroll", onScroll, { passive: true });

    // Highlight the section crossing the upper third of the screen.
    const sections = LINKS.map((l) => document.getElementById(l.id)).filter((el): el is HTMLElement => Boolean(el));
    // Track which linked sections are in the band; none (e.g. the "In action" preview) means no highlight.
    const inView = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) inView.add(e.target.id);
          else inView.delete(e.target.id);
        }
        setActive(LINKS.find((l) => inView.has(l.id))?.id ?? null);
      },
      { root, rootMargin: "-30% 0px -65% 0px" },
    );
    sections.forEach((s) => io.observe(s));
    return () => {
      cancelAnimationFrame(first);
      root.removeEventListener("scroll", onScroll);
      io.disconnect();
    };
  }, []);

  // Close the mobile menu with Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const solid = scrolled || open;

  return (
    <header className={`teki-nav sticky top-0 z-40 transition-[background-color,border-color,backdrop-filter] duration-300 ${solid ? "border-b border-l-line bg-l-bg/75 backdrop-blur-xl" : "border-b border-transparent"}`}>
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
        {/* Small screens: the square icon. Larger screens: the TEKI wordmark on its own. */}
        <Link href="/" className="flex items-center rounded-lg" aria-label="TEKI home">
          <TekiMark size={34} decorative className="sm:hidden" />
          <TekiWordmark height={22} decorative className="hidden sm:block" />
        </Link>

        <ul className="hidden items-center gap-1 rounded-full border border-l-line bg-l-surface p-1 text-sm backdrop-blur lg:flex">
          {LINKS.map((l) => {
            const on = active === l.id;
            return (
              <li key={l.id}>
                <a
                  href={`#${l.id}`}
                  aria-current={on ? "true" : undefined}
                  className={`block rounded-full px-3.5 py-1.5 transition ${on ? "bg-l-line-strong text-l-fg" : "text-l-muted hover:text-l-fg"}`}
                >
                  {l.label}
                </a>
              </li>
            );
          })}
        </ul>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          <div className="hidden sm:block">
            <AuthCta variant="nav" />
          </div>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="landing-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-l-line bg-l-surface text-l-muted transition hover:text-l-fg lg:hidden"
          >
            <Icon name={open ? "x" : "menu"} size={17} />
          </button>
        </div>
      </nav>

      {open && (
        <div id="landing-menu" className="border-t border-l-line px-6 pt-3 pb-5 lg:hidden">
          <ul className="mx-auto flex max-w-6xl flex-col">
            {LINKS.map((l) => (
              <li key={l.id}>
                <a href={`#${l.id}`} onClick={() => setOpen(false)} className={`block rounded-lg px-3 py-2.5 text-base transition hover:bg-l-surface ${active === l.id ? "text-l-fg" : "text-l-muted"}`}>
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="mx-auto mt-3 flex max-w-6xl border-t border-l-line pt-4 sm:hidden">
            <AuthCta variant="nav" />
          </div>
        </div>
      )}
    </header>
  );
}
