/**
 * TEKI brand geometry and colours, shared by the React logo components (components/brand/Logo.tsx) and the generated
 * images (app/apple-icon.tsx, app/opengraph-image.tsx), so every logo is drawn from the same paths.
 */

export const BRAND = {
  /** The logo's T and primary buttons. */
  deepBlue: "#0277bd",
  /** Links, citations and highlights on dark. */
  signal: "#3b9ad3",
  /** The logo's T on light backgrounds. */
  deepOcean: "#0c4a6e",
  carbon: "#0e0e10",
  surface: "#17171a",
  border: "#2a2a2f",
  cloud: "#f4f4f5",
  ink: "#0f172a",
  mist: "#a1a1aa",
} as const;

/** The icon: a T and an E, separate, in a 64×64 box. The first two paths are the T. */
export const MARK_PATHS = ["M8 17H28", "M18 17V48", "M37 17H56", "M37 17V47H56", "M37 32H52"];
/** The wordmark: TEKI as one rounded line, drawn in x 3..104, y 10..54. The first two paths are the T. */
export const WORD_PATHS = ["M3 10H25", "M14 10V54", "M34 10H56", "M34 10V54H58Q68 54 68 44V10", "M34 32H52", "M68 34L89 11", "M76 25.5L91 50Q93.5 54 98 54Q104 54 104 48V10"];
export const T_PATH_COUNT = 2;

/** Wordmark stroke width (drawing units) for a rendered height: thin when large, sturdier when small. */
export function wordWeight(height: number): number {
  if (height >= 72) return 5;
  if (height >= 36) return 6.2;
  return 8;
}

/** Icon stroke width (drawing units) for a rendered size. */
export function markWeight(size: number): number {
  return size <= 24 ? 7 : 5.5;
}

const paths = (list: string[], t: string, rest: string) =>
  list.map((d, k) => `<path d="${d}" stroke="${k < T_PATH_COUNT ? t : rest}"/>`).join("");

/**
 * The icon as a standalone SVG string. `square` drops the rounded corners and border (for Apple's home-screen icon,
 * which iOS masks to its own shape). `inset` scales the letters down inside the tile.
 */
export function markSvg({ size = 64, square = false, inset = 1 }: { size?: number; square?: boolean; inset?: number } = {}): string {
  const sw = markWeight(size);
  const off = (64 - 64 * inset) / 2;
  const tile = square
    ? `<rect width="64" height="64" fill="${BRAND.surface}"/>`
    : `<rect width="64" height="64" rx="15" fill="${BRAND.surface}"/><rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14.25" fill="none" stroke="${BRAND.border}" stroke-width="1.5"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64">${tile}<g transform="translate(${off} ${off + 0.5 * inset}) scale(${inset})" fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${paths(MARK_PATHS, BRAND.deepBlue, BRAND.cloud)}</g></svg>`;
}

/** The wordmark as a standalone SVG string, `height` px tall, on dark (white word) or light (ink word). */
export function wordmarkSvg(height: number, mode: "dark" | "light" = "dark"): { svg: string; width: number } {
  const sw = wordWeight(height);
  const pad = sw / 2 + 1;
  const vb = [-pad, 10 - pad, 108 + pad * 2, 44 + pad * 2];
  const width = Math.round((height * vb[2]) / vb[3]);
  const [t, rest] = mode === "dark" ? [BRAND.deepBlue, BRAND.cloud] : [BRAND.deepOcean, BRAND.ink];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${vb.join(" ")}"><g fill="none" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">${paths(WORD_PATHS, t, rest)}</g></svg>`;
  return { svg, width };
}

/** An SVG string as a data URI, for <img src> in generated images. */
export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
