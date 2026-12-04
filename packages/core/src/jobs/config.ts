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

/** Where the staff app lives (no trailing slash). In development it defaults to the local staff app. */
export function getAdminBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value =
    env.NODE_ENV === "production"
      ? requireEnv("ADMIN_URL", env)
      : env.ADMIN_URL || "http://localhost:3100";
  return value.replace(/\/+$/, "");
}
