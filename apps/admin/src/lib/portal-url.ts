import "server-only";
import { getPortalBaseUrl } from "@ace/core";

/** Where the client portal lives (no trailing slash). In development it defaults to the local portal. */
export function getPortalUrl(): string {
  return getPortalBaseUrl();
}

/**
 * The portal address to build a private invoice link on, or null when it cannot be trusted. Production needs
 * `PORTAL_URL` set to an https address; development may use the local http default. A link is never made for
 * a missing, broken or insecure address, because it would be sent to a client and could not be fixed after.
 */
export function getInvoiceLinkBase(): string | null {
  let base: string;
  try {
    base = getPortalBaseUrl();
  } catch {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return null;
  }
  const production = process.env.NODE_ENV === "production";
  const secure = parsed.protocol === "https:";
  if (!secure && !(parsed.protocol === "http:" && !production)) return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  return base;
}
