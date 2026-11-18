"use client";

import { useEffect } from "react";

/** Moves the glow inside whichever .teki-card the pointer is over (sets --x/--y on that card). Renders nothing. */
export default function Spotlight() {
  useEffect(() => {
    if (!window.matchMedia("(pointer: fine)").matches) return;
    let frame = 0;
    let last: PointerEvent | null = null;
    const apply = () => {
      frame = 0;
      const card = last?.target instanceof Element ? last.target.closest<HTMLElement>(".teki-card") : null;
      if (!card || !last) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--x", `${last.clientX - r.left}px`);
      card.style.setProperty("--y", `${last.clientY - r.top}px`);
    };
    const onMove = (e: PointerEvent) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      document.removeEventListener("pointermove", onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
