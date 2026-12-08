import "server-only";
import { getPortalBaseUrl } from "@ace/core";

/** Where the client portal lives (no trailing slash). In development it defaults to the local portal. */
export function getPortalUrl(): string {
  return getPortalBaseUrl();
}

/** The shape core's message builder accepts for a link: one web address of visible ASCII, no spaces. */
const LINK_SHAPE = /^https?:\/\/[\x21-\x7e]+$/i;
const IPV4_HOST = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * The portal address to build a private link on (invoice links and job report links), or null when it
 * cannot be trusted. Production needs `PORTAL_URL` set to a public https address (not localhost, not a raw
 * IP address); development may use the local http default. A link is never made for a missing, broken or insecure address, because it would be
 * sent to a client and could not be fixed after. The result is the cleaned-up address (host in lowercase, no
 * trailing slash); a value that would change in any other way is refused rather than quietly rewritten.
 */
export function getPrivateLinkBase(): string | null {
  let base: string;
  try {
    base = getPortalBaseUrl();
  } catch {
    return null;
  }
  if (!LINK_SHAPE.test(base)) return null;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  const production = process.env.NODE_ENV === "production";
  const secure = parsed.protocol === "https:";
  if (!secure && !(parsed.protocol === "http:" && !production)) return null;
  if (production) {
    const host = parsed.hostname.toLowerCase();
    const local = host === "localhost" || host.endsWith(".localhost");
    if (local || IPV4_HOST.test(host) || host.startsWith("[")) return null;
  }
  const normalised = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
  if (normalised.toLowerCase() !== base.toLowerCase()) return null;
  return normalised;
}
