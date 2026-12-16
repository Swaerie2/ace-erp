/**
 * Runs once when the portal server starts. In production the portal must have its own low-privilege
 * database login (PORTAL_DATABASE_URL), working email settings (RESEND_API_KEY and EMAIL_FROM) and its
 * public address (PORTAL_URL), and for job report photos the staff app's address (ADMIN_URL) and the
 * secret shared with it (REPORT_MEDIA_SECRET). Without them it refuses to start (the process exits) and
 * says which one.
 * Only the fixed messages are printed, never a value.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production") {
    const { getAdminBaseUrl, getPortalDatabaseUrl, getReportMediaSecret } =
      await import("@ace/core");
    const { assertEmailConfigured, getPortalBaseUrl } = await import("@ace/core/portal");
    const checks: [() => unknown, string][] = [
      [getPortalDatabaseUrl, "The portal database login is not set."],
      [assertEmailConfigured, "The email settings are not set."],
      [getPortalBaseUrl, "The portal address is not set."],
      [getReportMediaSecret, "The report photo secret is not set."],
      [getAdminBaseUrl, "The staff app address is not set."],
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

/**
 * Runs when a page, action or route of the client portal fails on the server. Emails the owner a short alert
 * (see @ace/core/alerts): only the route pattern, the route type and the method are passed on, never the
 * visited address, headers or the error's message. It never throws and gives up after 3 seconds. It is
 * awaited. For route handlers and server actions Next.js waits for the hook, so the email goes out before
 * the function can be frozen. For page renders Next.js does NOT wait (it drops the returned promise), so
 * such an alert may occasionally be delayed or lost on Vercel. That is accepted.
 */
export async function onRequestError(
  error: unknown,
  request: { method: string },
  context: { routePath: string; routeType: string },
) {
  try {
    if (process.env.NEXT_RUNTIME !== "nodejs") return;
    const { reportRequestError } = await import("@ace/core/alerts");
    await reportRequestError(
      "portal",
      error,
      { method: request.method },
      { routePath: context.routePath, routeType: context.routeType },
    );
  } catch {
    // An alert must never break or hide the real error, whatever Next.js does with the hook.
  }
}
