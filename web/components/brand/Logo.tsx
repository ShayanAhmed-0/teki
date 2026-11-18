/**
 * TEKI brand marks (two-tone "Neon Line").
 *
 * - TekiWordmark: the word TEKI drawn as one rounded line; the T is deep blue, the rest is white (dark) or ink (light).
 *   Colours come from CSS variables (--logo-t, --logo-word, --logo-glow) so they follow the landing page's light/dark
 *   switch; the signed-in app is dark only and uses the defaults in globals.css.
 * - TekiMark: the square icon (a T and an E, separate, on a carbon tile). Same in both themes, like an app icon.
 *
 * The line gets sturdier as the logo gets smaller, so small sizes don't turn into hairlines.
 */
import type { SVGProps } from "react";
import { BRAND, MARK_PATHS as TE, T_PATH_COUNT as T_PATHS, WORD_PATHS as WORD, markWeight, wordWeight } from "@/lib/brand";

type Labelled = { title?: string; decorative?: boolean };

function a11y({ title, decorative }: Labelled, fallback: string) {
  return decorative ? ({ "aria-hidden": true } as const) : ({ role: "img", "aria-label": title ?? fallback } as const);
}

export function TekiWordmark({ height = 24, title, decorative, className, ...rest }: { height?: number; className?: string } & Labelled & Omit<SVGProps<SVGSVGElement>, "height">) {
  const sw = wordWeight(height);
  const pad = sw / 2 + 1;
  const vb = [-pad, 10 - pad, 108 + pad * 2, 44 + pad * 2];
  const width = Math.round((height * vb[2]) / vb[3]);
  const lines = WORD.map((d, k) => <path key={d} d={d} stroke={k < T_PATHS ? "var(--logo-t)" : "var(--logo-word)"} />);
  return (
    <svg width={width} height={height} viewBox={vb.join(" ")} className={className} style={{ overflow: "visible", flexShrink: 0 }} {...a11y({ title, decorative }, "TEKI")} {...rest}>
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {height >= 72 && (
          <g strokeWidth={sw * 2.3} style={{ opacity: "var(--logo-glow)" }}>
            {lines}
          </g>
        )}
        <g strokeWidth={sw}>{lines}</g>
      </g>
    </svg>
  );
}

export function TekiMark({ size = 32, title, decorative, className, ...rest }: { size?: number; className?: string } & Labelled & Omit<SVGProps<SVGSVGElement>, "width" | "height">) {
  const sw = markWeight(size);
  const lines = TE.map((d, k) => <path key={d} d={d} stroke={k < T_PATHS ? BRAND.deepBlue : BRAND.cloud} />);
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} style={{ flexShrink: 0 }} {...a11y({ title, decorative }, "TEKI")} {...rest}>
      <rect width="64" height="64" rx="15" fill={BRAND.surface} />
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14.25" fill="none" stroke={BRAND.border} strokeWidth="1.5" />
      <g transform="translate(0 0.5)" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {size > 24 && (
          <g strokeWidth={sw * 2.2} opacity={0.06}>
            {lines}
          </g>
        )}
        <g strokeWidth={sw}>{lines}</g>
      </g>
    </svg>
  );
}

/** Icon + wordmark side by side (nav, sidebar). `height` is the wordmark's height. */
export function TekiLockup({ height = 22, className = "" }: { height?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center ${className}`} style={{ gap: Math.round(height * 0.45) }}>
      <TekiMark size={Math.round(height * 1.35)} decorative />
      <TekiWordmark height={height} />
    </span>
  );
}
