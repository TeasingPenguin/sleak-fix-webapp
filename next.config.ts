import type { NextConfig } from "next";

/**
 * Extra hostnames allowed to load dev-only assets (HMR etc.) when the dev
 * server is opened through a tunnel or a preview proxy rather than localhost.
 * Comma-separated, hostnames only: `DEV_ORIGINS=my-tunnel.example.com,*.trycloudflare.com`
 */
const devOrigins = (process.env.DEV_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const production = process.env.NODE_ENV === "production";

/** `https://tiles.example.com/styles/x` → `https://tiles.example.com`. Blank for anything that isn't a web address. */
function originOf(url: string | undefined): string {
  try {
    return url ? new URL(url.replace(/[{}]/g, "")).origin : "";
  } catch {
    return "";
  }
}

/** Where the map's pictures and data come from: the two defaults, or whatever `.env.local` swaps them for. */
const mapHosts = [...new Set([originOf(process.env.NEXT_PUBLIC_MAP_STYLE_URL) || "https://tiles.openfreemap.org", originOf(process.env.NEXT_PUBLIC_MAP_RASTER_URL) || "https://tile.openstreetmap.org"])].join(" ");

/**
 * What a page here is allowed to load and to talk to. Next.js writes small
 * scripts into every page, so scripts can't be locked down to named files,
 * but everything else is: nothing loads from a site that isn't this one or
 * the map's, nothing can be posted anywhere else, and no other site can put
 * these pages inside a frame of its own to trick someone into pressing things.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  // React's development tools need eval; the built app never does.
  `script-src 'self' 'unsafe-inline'${production ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${mapHosts}`,
  // Videos are played straight from R2, when it is connected (`server/keeper.ts`).
  `media-src 'self' blob: ${originOf(process.env.R2_ENDPOINT)}`.trim(),
  "font-src 'self' data:",
  `connect-src 'self' ${mapHosts}`,
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "manifest-src 'self'",
  // A preview pane may hold the development server in a frame; the real site is never framed by anybody.
  ...(production ? ["frame-ancestors 'none'"] : []),
].join("; ");

const nextConfig: NextConfig = {
  // The end-to-end tests build into their own folder so they never disturb a running app.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // The floating Next.js badge sits on top of the map controls in development.
  devIndicators: false,
  allowedDevOrigins: devOrigins,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Customer and tradesman links carry their credential in the URL, so
          // never leak the path to the map tile host or anywhere else.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // A private tool full of capability links: keep it out of search engines.
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          // Browsers that have been here over HTTPS once never try plain HTTP again. (Ignored over HTTP, so harmless on localhost.)
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          // Nothing here needs the camera, microphone or payment prompts. Tradesmen can ask the map where they are.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), usb=(), geolocation=(self)" },
          // Other sites can't pull these pages or files into their own, or keep a handle on a window opened from here.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
          ...(production ? [{ key: "X-Frame-Options", value: "DENY" }] : []),
        ],
      },
      {
        // Photos and videos are other people's files. They are only ever sent as a picture or a film,
        // but if a browser were somehow talked into opening one as a page, it gets to do nothing at
        // all: no scripts, no forms, no requests. (Later entries win, so this replaces the policy above.)
        source: "/api/:path*/media/:id",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      },
      {
        // The same goes for tradesmen's profile photos.
        source: "/api/:path*/photo",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      },
      {
        // A tradesman's before and after photos of a job, as they and the admin load them.
        source: "/api/:path*/photos/:id",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      },
      {
        source: "/api/admin/jobs/:id/work/:photo",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      },
      {
        // An invoice a tradesman sent. It is always a download, and this is in case a browser opens one anyway.
        source: "/api/:path*/invoices/:id/file",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      },
      {
        // The photo of an insurance certificate, which only the admin can open.
        source: "/api/admin/tradesmen/:id/insurance",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      },
      {
        // And for the pictures of somebody's ID that only the admin can open.
        source: "/api/admin/id-checks/:id/:part",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; style-src 'unsafe-inline'; sandbox" }],
      },
    ];
  },
};

export default nextConfig;
