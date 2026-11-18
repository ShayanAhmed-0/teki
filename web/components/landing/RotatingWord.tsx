"use client";

import { useEffect, useState } from "react";

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&/<>{}=+*";
const FRAMES = 14;
const FRAME_MS = 38;

/**
 * Cycles through words with a "decoding" effect: the new word's letters resolve left to right out of random glyphs.
 *
 * It only ever swaps the text of one element (no per-word remount, transform or filter animation). The previous
 * version animated a child inside a `background-clip: text` parent, and Chrome sometimes painted that child
 * invisible, so the middle line of the headline disappeared. Put gradient classes on this element itself via
 * `className`. Static for reduced-motion users.
 */
export default function RotatingWord({ words, interval = 2800, className = "" }: { words: string[]; interval?: number; className?: string }) {
  const [text, setText] = useState(words[0] ?? "");

  useEffect(() => {
    if (words.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let index = 0;
    let decode: ReturnType<typeof setInterval> | null = null;
    const cycle = setInterval(() => {
      index = (index + 1) % words.length;
      const target = words[index]!;
      let frame = 0;
      if (decode) clearInterval(decode);
      decode = setInterval(() => {
        frame++;
        const solved = Math.floor((target.length * frame) / FRAMES);
        let next = target.slice(0, solved);
        for (let k = solved; k < target.length; k++) next += target[k] === " " ? " " : GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
        setText(next);
        if (frame >= FRAMES && decode) {
          clearInterval(decode);
          decode = null;
        }
      }, FRAME_MS);
    }, interval);
    return () => {
      clearInterval(cycle);
      if (decode) clearInterval(decode);
    };
  }, [words, interval]);

  return (
    <span className={`inline-block whitespace-nowrap ${className}`} aria-hidden>
      {text}
    </span>
  );
}
