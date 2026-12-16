import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // camera=() blocks live camera access from scripts only. The day screens take photos with a file input
  // (`capture="environment"`), which hands over to the phone's own camera app and is not affected.
  // geolocation=(self) lets this app's own pages read the phone's location at check in (Module 8a). A bare
  // geolocation=() would block it everywhere and every check in would read "location blocked".
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  transpilePackages: ["@ace/core", "@ace/ui"],
  serverExternalPackages: ["@react-pdf/renderer"],
  poweredByHeader: false,
  experimental: {
    // The customer import accepts files up to 2 MB (plus form overhead).
    serverActions: { bodySizeLimit: "3mb" },
  },
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;
