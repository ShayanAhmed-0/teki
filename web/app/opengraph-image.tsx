import { ImageResponse } from "next/og";
import { BRAND, markSvg, svgDataUri, wordmarkSvg } from "@/lib/brand";

/**
 * The preview image shown when a TEKI link is shared (WhatsApp, Slack, LinkedIn, X, email...).
 * Carbon-fibre background, the logo, and the landing page's promise. Text uses Geist (bundled with next/og).
 */
export const alt = "TEKI: ask your codebase anything. Answers from your GitHub code, every project in one place.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** Carbon-fibre weave + one faint blue haze on the right, as an SVG background. */
const BACKGROUND = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs>
<pattern id="weave" width="12" height="12" patternUnits="userSpaceOnUse">
<rect width="12" height="12" fill="${BRAND.carbon}"/>
<path d="M-3 3L3 -3M0 12L12 0M9 15L15 9" stroke="rgba(255,255,255,0.03)" stroke-width="2.2"/>
<path d="M-3 9L3 15M0 0L12 12M9 -3L15 3" stroke="rgba(0,0,0,0.28)" stroke-width="2.2"/>
</pattern>
<radialGradient id="haze" cx="0.8" cy="0.48" r="0.45">
<stop offset="0" stop-color="${BRAND.deepBlue}" stop-opacity="0.16"/>
<stop offset="1" stop-color="${BRAND.deepBlue}" stop-opacity="0"/>
</radialGradient>
</defs>
<rect width="1200" height="630" fill="url(#weave)"/>
<rect width="1200" height="630" fill="url(#haze)"/>
<rect x="0.5" y="0.5" width="1199" height="629" fill="none" stroke="rgba(255,255,255,0.06)"/>
</svg>`;

export default function OpengraphImage() {
  const word = wordmarkSvg(44, "dark");
  return new ImageResponse(
    (
      <div style={{ position: "relative", display: "flex", width: "100%", height: "100%", background: BRAND.carbon, color: BRAND.cloud }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img> */}
        <img src={svgDataUri(BACKGROUND)} width={1200} height={630} alt="" style={{ position: "absolute", top: 0, left: 0 }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 760, padding: "60px 0 56px 76px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={svgDataUri(markSvg({ size: 60 }))} width={60} height={60} alt="" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={svgDataUri(word.svg)} width={word.width} height={44} alt="" />
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", flexDirection: "column", fontSize: 70, lineHeight: 1.05, letterSpacing: -1.5 }}>
              <span>Ask your</span>
              <span style={{ color: BRAND.signal }}>codebase</span>
              <span>anything.</span>
            </div>
            <div style={{ marginTop: 22, fontSize: 24, lineHeight: 1.45, color: BRAND.mist }}>
              Answers from your GitHub code, linked to the exact lines. Every project, and everything you&apos;ve built, in one place.
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 18, letterSpacing: 3, color: "#8a8a93" }}>
            <div style={{ width: 8, height: 8, borderRadius: 8, background: "#4ade80" }} />
            TECHNICALLY ELIGIBLE KNOWLEDGE INTERFACE
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", flexGrow: 1, paddingRight: 40 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={svgDataUri(markSvg({ size: 280 }))} width={280} height={280} alt="" />
        </div>
      </div>
    ),
    { ...size },
  );
}
