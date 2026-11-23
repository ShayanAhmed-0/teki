import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  // Link previews need absolute image URLs. PUBLIC_URL is the address users open (same variable as the backend's).
  metadataBase: new URL(process.env.PUBLIC_URL || "http://localhost:3001"),
  title: "TEKI · Technically Eligible Knowledge Interface",
  description: "Ask questions about your GitHub code, answered from the source.",
  openGraph: { siteName: "TEKI", type: "website" },
  // Large preview card on X (the image itself comes from app/opengraph-image.tsx).
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The on-screen keyboard shrinks the layout (Chrome/Android), so the chat composer stays above it.
  interactiveWidget: "resizes-content",
  themeColor: "#0e0e10",
};

const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("teki-theme");if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* Landing-page theme (light/dark), applied before paint. The signed-in app is dark only and ignores it. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="h-full font-sans">{children}</body>
    </html>
  );
}
