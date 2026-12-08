/**
 * Runs once when the staff app server starts. In production the staff app must have the secret it shares
 * with the portal for job report photos (REPORT_MEDIA_SECRET, at least 32 characters). Without it the staff
 * app refuses to start (the process exits) and says which setting is missing or too short.
 * Only the fixed messages are printed, never a value.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production") {
    const { getReportMediaSecret } = await import("@ace/core");
    const checks: [() => unknown, string][] = [
      [getReportMediaSecret, "The report photo secret is not set."],
    ];
    for (const [check, fallback] of checks) {
      try {
        check();
      } catch (error) {
        // The messages of these checks name the setting only (never a value).
        console.error(error instanceof Error ? error.message : fallback);
        process.exit(1);
      }
    }
  }
}
