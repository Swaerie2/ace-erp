import { requireEnv } from "../env";

/** The private storage bucket that holds job photos. */
export const PHOTO_BUCKET = "job-photos";

const MIN_SECRET_LENGTH = 32;
/** Stands in on a developer's machine and in tests only. It protects nothing and is never used elsewhere. */
const DEVELOPMENT_SECRET = "development-only-report-media-secret";

/**
 * The secret the client portal shows the staff app to fetch report photos. Both apps need the same value.
 * Errors name the setting and never repeat what was in it.
 */
export function getReportMediaSecret(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.REPORT_MEDIA_SECRET;
  if (!value) {
    if (env.NODE_ENV === "development" || env.NODE_ENV === "test") return DEVELOPMENT_SECRET;
    return requireEnv("REPORT_MEDIA_SECRET", env);
  }
  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(`REPORT_MEDIA_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return value;
}

const IPV4_HOST = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * True for an address the portal may send the report photo secret to in production: https, a named host that
 * is not localhost and not a raw IP address, no user name or password, no query and no fragment. The same
 * rules as the staff app's private link address (`getPrivateLinkBase`).
 */
function isPublicHttps(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  return !IPV4_HOST.test(host) && !host.startsWith("[");
}

/**
 * Where the staff app lives (no trailing slash). In development it defaults to the local staff app. In
 * production it must be set to a public https address (not localhost, not a raw IP address), because the
 * portal sends the report photo secret there. Errors name the setting and never repeat what was in it.
 */
export function getAdminBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.NODE_ENV !== "production") {
    return (env.ADMIN_URL || "http://localhost:3100").replace(/\/+$/, "");
  }
  const value = requireEnv("ADMIN_URL", env).replace(/\/+$/, "");
  if (!isPublicHttps(value)) throw new Error("ADMIN_URL must be a public https address.");
  return value;
}
