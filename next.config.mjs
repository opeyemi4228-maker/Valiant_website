const dev = process.env.NODE_ENV !== "production";

/**
 * Content Security Policy. Everything the site loads is its own (fonts are
 * self-hosted by next/font, images are local), so the policy is tight:
 * no plugins, no foreign scripts, no framing, forms post only here.
 * 'unsafe-inline' scripts are needed for Next's inline hydration data;
 * 'unsafe-eval' and websockets only in development, for hot reload.
 */
const csp = (frameAncestors) =>
  [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-src 'none'",
    `frame-ancestors ${frameAncestors}`,
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    formats: ["image/avif", "image/webp"],
  },

  poweredByHeader: false,

  // The join route checks places against INEC's tables on disk; ship them with it.
  outputFileTracingIncludes: {
    "/api/join": ["./public/geo/**/*.json"],
    "/api/mobile/v1/register": ["./public/geo/**/*.json"],
    "/api/mobile/v1/me/place": ["./public/geo/**/*.json"],
    // The Leader console reads INEC's map to list seats and check appointments.
    "/api/mobile/v1/lead/chapters": ["./public/geo/**/*.json"],
    "/api/mobile/v1/lead/team": ["./public/geo/**/*.json"],
    "/api/mobile/v1/lead/team/candidates": ["./public/geo/**/*.json"],
    "/api/mobile/v1/lead/areas": ["./public/geo/**/*.json"],
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), browsing-topics=()",
          },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "Content-Security-Policy", value: csp("'self'") },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
        ],
      },
      {
        // The dashboard is never embedded, cached by proxies, or indexed.
        source: "/admin/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: csp("'none'") },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      },
    ];
  },

  // App links: invite links open the Valiant app where it's installed.
  async rewrites() {
    return [
      { source: "/.well-known/apple-app-site-association", destination: "/api/app-links/apple" },
      { source: "/.well-known/assetlinks.json", destination: "/api/app-links/android" },
    ];
  },

  // The old WordPress addresses, so links already shared keep working.
  async redirects() {
    return [
      ["/about-us", "/about"],
      ["/about-us-2", "/about"],
      ["/meet-our-founder", "/founder"],
      ["/join-us", "/join"],
      // Invite links shared from the app: /register?ref=VM-7QK4PH (the query string is kept).
      ["/register", "/join"],
      ["/the-valiants-pledge", "/pledge"],
      ["/code-of-ethics-conduct", "/ethics"],
      ["/contact-us", "/contact"],
      ["/event", "/events"],
      ["/vidoes", "/gallery"],
      ["/videos", "/gallery"],
      ["/downloads", "/about"],
      ["/the-valiant-choir-competition-registration", "/programmes/choir"],
    ].map(([source, destination]) => ({ source, destination, permanent: true }));
  },
};

export default nextConfig;
