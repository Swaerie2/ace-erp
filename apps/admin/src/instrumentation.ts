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

/**
 * Runs when a page, action or route of the staff app fails on the server. Emails the owner a short alert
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
      "admin",
      error,
      { method: request.method },
      { routePath: context.routePath, routeType: context.routeType },
    );
  } catch {
    // An alert must never break or hide the real error, whatever Next.js does with the hook.
  }
}
