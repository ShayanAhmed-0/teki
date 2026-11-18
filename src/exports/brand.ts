/**
 * Brand bits for generated files. Mirrors web/lib/brand.ts (the web app's single source); keep the two in sync.
 */
export const BRAND = {
  deepBlue: "#0277bd",
  deepOcean: "#0c4a6e",
  link: "#0369a1",
  ink: "#0f172a",
  body: "#1f2937",
  muted: "#64748b",
  line: "#e2e8f0",
  soft: "#f4f6f9",
} as const;

/** Status colours used in reports: [text on white, light fill]. */
export const STATUS_COLORS = {
  implemented: ["#15803d", "#dcfce7"],
  partial: ["#a16207", "#fef3c7"],
  missing: ["#b91c1c", "#fee2e2"],
  unclear: ["#475569", "#f1f5f9"],
} as const;

const WORD_PATHS = ["M3 10H25", "M14 10V54", "M34 10H56", "M34 10V54H58Q68 54 68 44V10", "M34 32H52", "M68 34L89 11", "M76 25.5L91 50Q93.5 54 98 54Q104 54 104 48V10"];

/** The two-tone TEKI wordmark for light paper (deep-ocean T, ink word), `height` points tall. */
export function wordmarkSvg(height: number): { svg: string; width: number } {
  const sw = 8;
  const pad = sw / 2 + 1;
  const vb = [-pad, 10 - pad, 108 + pad * 2, 44 + pad * 2];
  const width = Math.round((height * vb[2]!) / vb[3]!);
  const paths = WORD_PATHS.map((d, k) => `<path d="${d}" stroke="${k < 2 ? BRAND.deepOcean : BRAND.ink}"/>`).join("");
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${vb.join(" ")}"><g fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`,
    width,
  };
}
