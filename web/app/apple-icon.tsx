import { ImageResponse } from "next/og";
import { markSvg, svgDataUri } from "@/lib/brand";

/** iPhone/iPad "Add to Home Screen" icon: the TE mark, full-bleed (iOS rounds the corners itself). */
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  // Letters at 78% leave room for iOS's rounded mask.
  const src = svgDataUri(markSvg({ size: 180, square: true, inset: 0.78 }));
  return new ImageResponse(
    (
      // eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders plain <img>
      <img src={src} width={180} height={180} alt="" />
    ),
    { ...size },
  );
}
