import "server-only";
import { DomainError, JOB_MESSAGES, PHOTO_MESSAGES } from "@ace/core";
import { isSameOrigin } from "@/lib/day-requests";

// Answers for the /api/day routes: JSON with fixed words, never cached, never an error's own text unless
// it is one of core's plain sentences (a DomainError).

export const DAY_API_WORDS = {
  notAllowed: "This request is not allowed.",
  signedOut: "You are not signed in, or the hand-over has ended. Open the day again.",
  failed: "Something went wrong. Try again.",
} as const;

const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

export function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function errorJson(error: string, status: number): Response {
  return json({ error }, status);
}

/**
 * 403 unless the browser says the request comes from this site (Origin host equals Host), else null. A form
 * or script on another site cannot send a photo with this phone's cookie.
 */
export function refuseOtherOrigin(request: Request): Response | null {
  const host = request.headers.get("host");
  return isSameOrigin(request.headers.get("origin"), host)
    ? null
    : errorJson(DAY_API_WORDS.notAllowed, 403);
}

/** The status for one of core's refusals of a photo change. */
function statusFor(message: string): number {
  if (message === JOB_MESSAGES.jobNotFound) return 404;
  if (message === PHOTO_MESSAGES.removed) return 410;
  if (message === PHOTO_MESSAGES.retake) return 409;
  if (message === PHOTO_MESSAGES.tooLarge) return 413;
  if (message === PHOTO_MESSAGES.notSaved) return 503;
  return 400;
}

/**
 * The answer for a failed photo change: core's own sentence for a refusal, fixed words for anything else
 * (logged with fixed words only, never the error).
 */
export function photoFailure(
  error: unknown,
  logWords: string,
  fallback: string = PHOTO_MESSAGES.notSaved,
): Response {
  if (error instanceof DomainError) return errorJson(error.message, statusFor(error.message));
  console.error(logWords);
  return errorJson(fallback, 500);
}
