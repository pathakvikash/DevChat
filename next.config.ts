import type { NextConfig } from "next";
import { PRIVATE_SEGMENTS } from "./src/lib/site";
import { frameAncestors } from "./src/lib/browserExtension";

const nextConfig: NextConfig = {
  // The sanity suite builds elsewhere so it can run beside `next dev` in this checkout.
  ...(process.env.SANITY_DIST_DIR && { distDir: process.env.SANITY_DIST_DIR }),
  devIndicators: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              `default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://lh3.googleusercontent.com; connect-src 'self' https: https://cdn.jsdelivr.net http://127.0.0.1:47321; frame-src 'self' http://127.0.0.1:47321; frame-ancestors ${frameAncestors()};`,
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // The mic is the page's own (dictation, Talk mode); no other sensor is allowed.
          { key: "Permissions-Policy", value: "microphone=(self), camera=(), geolocation=(), browsing-topics=()" },
        ],
      },
      // The signed-in app and the API are never indexed, whatever a page's own metadata says.
      {
        source: `/(${PRIVATE_SEGMENTS.join("|")})/:path*`,
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      // App icons can be SVG, which can carry script. Same reason as the entry below: Next only keeps a route
      // handler's own header when none was set here, so the sandbox CSP must come after the global one.
      {
        source: "/api/apps/:id/icon",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      // After the entry above, so it wins for this path (the last matching entry does). A model-written page
      // runs with no origin, no network and no frames.
      {
        source: "/api/conversations/:id/artifacts/:artifactId/html",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; frame-ancestors 'self'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
