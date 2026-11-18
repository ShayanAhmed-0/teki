import path from "node:path";
import type { NextConfig } from "next";

/** Where the TEKI backend (Express: GitHub App, repo snapshots, LLM harness) runs. */
const TEKI_API_URL = (process.env.TEKI_API_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");

const nextConfig: NextConfig = {
  cacheComponents: true,
  // Keep the dev badge away from the sidebar footer.
  devIndicators: { position: "bottom-right" },
  partialPrefetching: true,
  turbopack: {
    // web/ is its own npm project inside the TEKI repo (which has a separate backend lockfile).
    root: path.join(__dirname),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Everything Next doesn't serve itself (/api/*, /setup, /github/*, ...) is proxied to the backend,
  // so the browser talks to one origin and GitHub redirects can point at this app.
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [],
      fallback: [{ source: "/:path*", destination: `${TEKI_API_URL}/:path*` }],
    };
  },
};

export default nextConfig;
