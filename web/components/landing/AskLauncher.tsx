"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ui";
import { TekiWordmark } from "@/components/brand/Logo";
import { ASK_FOCUS_EVENT } from "./AskTeki";

const MARGIN = 20; // matches right-5 / bottom-5
const DURATION = 720;
const EASE = "cubic-bezier(0.65, 0, 0.25, 1)";
/** The console counts as "scrolled away" once less than this share of it is on screen. */
const AWAY_RATIO = 0.35;

type Box = { left: number; top: number; width: number; height: number };

function frame(b: Box, radius: string): Keyframe {
  return { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`, borderRadius: radius };
}

/** A stand-in that looks like the console at one end and like the launcher pill at the other. */
function makeGhost(): { root: HTMLDivElement; panel: HTMLDivElement; pill: HTMLDivElement } {
  const root = document.createElement("div");
  root.setAttribute("aria-hidden", "true");
  root.className =
    "pointer-events-none fixed z-[60] overflow-hidden border border-brand-400/40 bg-l-glass shadow-[0_0_40px_rgb(2_119_189_/_0.23)] backdrop-blur-xl";

  const panel = document.createElement("div");
  panel.className = "absolute inset-0 flex flex-col gap-3 p-4";
  panel.innerHTML = `
    <div class="flex items-center gap-2 font-mono text-[11px] tracking-[0.2em] whitespace-nowrap text-l-muted uppercase">
      <span class="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-400"></span>Ask TEKI · live
    </div>
    <div class="mt-4 h-2.5 w-3/4 rounded-full bg-l-line-strong"></div>
    <div class="h-2.5 w-2/3 rounded-full bg-l-line-strong"></div>
    <div class="h-2.5 w-1/2 rounded-full bg-l-line"></div>`;

  const pill = document.createElement("div");
  pill.className = "absolute inset-0 flex items-center gap-2 pl-3 text-sm font-medium whitespace-nowrap text-l-fg";
  pill.innerHTML = `<span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs text-white">✦</span>Ask TEKI`;
  pill.style.opacity = "0";

  root.append(panel, pill);
  return { root, panel, pill };
}

/**
 * Floating "Ask TEKI" button. When the hero console scrolls away, a stand-in of the console shrinks and flies into
 * the button's spot (and grows back out of it when you scroll up). Clicking it brings you back to the console.
 */
export default function AskLauncher() {
  const [show, setShow] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const target = document.getElementById("ask");
    const consoleEl = target?.querySelector<HTMLElement>(".teki-glow-border");
    const host = target?.closest<HTMLElement>(".teki-landing");
    if (!target || !consoleEl || !host) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let away: boolean | null = null;
    let ghost: HTMLDivElement | null = null;
    let cleanup: ReturnType<typeof setTimeout> | null = null;
    let tracking = 0;

    const dropGhost = () => {
      if (cleanup) clearTimeout(cleanup);
      cleanup = null;
      if (tracking) cancelAnimationFrame(tracking);
      tracking = 0;
      ghost?.remove();
      ghost = null;
      consoleEl.style.opacity = "";
    };

    const morph = (toButton: boolean) => {
      dropGhost();
      const btn = button.current;
      if (reduce || !btn) return setShow(toButton);
      const consoleBox = (): Box => {
        const c = consoleEl.getBoundingClientRect();
        return { left: c.left, top: c.top, width: c.width, height: c.height };
      };
      const w = btn.offsetWidth;
      const h = btn.offsetHeight;
      const buttonBox: Box = { left: window.innerWidth - MARGIN - w, top: window.innerHeight - MARGIN - h, width: w, height: h };

      const g = makeGhost();
      g.pill.innerHTML = btn.innerHTML; // identical icon and label, so the hand-off is seamless
      ghost = g.root;
      host.appendChild(g.root);
      // Hide the real console while the stand-in is in flight, so there's only ever one of it on screen.
      consoleEl.style.transition = "opacity 220ms";
      consoleEl.style.opacity = "0";
      // Radii in px at both ends (not 9999px), so it stays a rounded panel while it shrinks instead of turning into an oval.
      const pillRadius = `${h / 2}px`;
      const keyframes = () => {
        const home = frame(consoleBox(), "20px");
        const corner = frame(buttonBox, pillRadius);
        return toButton ? [home, corner] : [corner, home];
      };
      const timing: KeyframeAnimationOptions = { duration: DURATION, easing: EASE, fill: "forwards" };
      const move = g.root.animate(keyframes(), timing);
      // The console keeps moving while the page scrolls, so re-aim at where it is now on every frame. Going up, the
      // stand-in lands exactly on the console instead of where it was when the animation started.
      const effect = move.effect as KeyframeEffect;
      const follow = () => {
        effect.setKeyframes(keyframes());
        tracking = requestAnimationFrame(follow);
      };
      tracking = requestAnimationFrame(follow);
      // Going down, the console contents fade out early and the pill label fades in at the end; going up, the reverse.
      const fadeOut: Keyframe[] = [{ opacity: 1 }, { opacity: 1, offset: 0.15 }, { opacity: 0, offset: 0.55 }, { opacity: 0 }];
      const fadeIn: Keyframe[] = [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1, offset: 0.85 }, { opacity: 1 }];
      g.panel.animate(toButton ? fadeOut : fadeIn, timing);
      g.pill.animate(toButton ? fadeIn : fadeOut, timing);

      if (!toButton) setShow(false); // the real button hides as the stand-in leaves its spot
      move.onfinish = () => {
        cancelAnimationFrame(tracking);
        tracking = 0;
        if (toButton) setShow(true);
        else consoleEl.style.opacity = ""; // the console reappears under the stand-in as it fades
        // Let the real button (or the console) take over, then fade the stand-in away.
        g.root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: "forwards" });
        cleanup = setTimeout(dropGhost, 240);
      };
    };

    const io = new IntersectionObserver(
      ([e]) => {
        const next = !e!.isIntersecting || e!.intersectionRatio < AWAY_RATIO;
        if (next === away) return;
        const firstRun = away === null;
        away = next;
        if (firstRun) setShow(next); // loaded already scrolled down: no animation
        else morph(next);
      },
      { threshold: [0, AWAY_RATIO] },
    );
    io.observe(consoleEl);
    return () => {
      io.disconnect();
      dropGhost();
    };
  }, []);

  return (
    <button
      ref={button}
      type="button"
      aria-label="Ask TEKI"
      onClick={() => {
        document.getElementById("ask")?.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => window.dispatchEvent(new Event(ASK_FOCUS_EVENT)), 450);
      }}
      className={`fixed right-5 bottom-5 z-50 flex items-center gap-2 rounded-full border border-brand-400/40 bg-l-glass py-2.5 pr-4 pl-3 text-sm font-medium text-l-fg shadow-[0_0_30px_rgb(2_119_189_/_0.23)] backdrop-blur-xl transition-[opacity,box-shadow,border-color] duration-200 hover:border-brand-300/60 hover:shadow-[0_0_40px_rgb(2_119_189_/_0.3)] ${
        show ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-brand-600 text-white">
        <Icon name="sparkle" size={14} />
      </span>
      <span className="flex items-center gap-1">
        {/* Optically matched to the 14px label: the thin-line logo needs to be a touch taller than the caps to look the same size. */}
        Ask <TekiWordmark height={12} decorative />
      </span>
    </button>
  );
}
