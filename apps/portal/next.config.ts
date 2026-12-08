import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

// Pages that hold a client's quote, invoice or job report (and its photos), private link or signed in: never
// cached, never indexed, never leak the address in a referrer.
const privateLinkHeaders = [
  { key: "Cache-Control", value: "private, no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Referrer-Policy", value: "no-referrer" },
];

// Signed-in pages and the sign-in pages: never cached, never indexed. Static assets are not matched.
const signedInHeaders = [
  { key: "Cache-Control", value: "private, no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const nextConfig: NextConfig = {
  transpilePackages: ["@ace/core", "@ace/ui"],
  serverExternalPackages: ["@react-pdf/renderer"],
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      { source: "/", headers: signedInHeaders },
      { source: "/welcome", headers: signedInHeaders },
      { source: "/sign-in", headers: signedInHeaders },
      { source: "/sign-in/:path*", headers: signedInHeaders },
      { source: "/quotes/:path*", headers: signedInHeaders },
      { source: "/invoices/:path*", headers: signedInHeaders },
      { source: "/statements/:path*", headers: signedInHeaders },
      // Listed last: when two rules set the same header, the later one wins (Referrer-Policy).
      { source: "/q/:path*", headers: privateLinkHeaders },
      { source: "/i/:path*", headers: privateLinkHeaders },
      { source: "/r/:path*", headers: privateLinkHeaders },
      { source: "/proof/:path*", headers: privateLinkHeaders },
    ];
  },
};

export default nextConfig;
