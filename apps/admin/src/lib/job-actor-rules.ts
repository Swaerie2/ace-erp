// The decisions behind lib/job-actor.ts, as pure functions so they can be tested on their own. No Next.js,
// database or sign-in imports: job-actor.ts gathers the facts and does what these say.

/** What the field cookie gave: whether one was there at all, and the working field session or null. */
export type FieldFact<F> = { present: boolean; who: F | null };

/**
 * For the day pages and actions:
 * - "field": a working field cookie, which wins even over a staff sign-in (the more restricted of the two);
 * - "ended": a field cookie that no longer works and no staff sign-in on this browser;
 * - "staff": otherwise, and the usual staff checks (with their redirects) apply.
 */
export function pageActorChoice<F>(
  field: FieldFact<F>,
  hasStaffSignIn: boolean,
): "field" | "ended" | "staff" {
  if (field.who !== null) return "field";
  if (field.present && !hasStaffSignIn) return "ended";
  return "staff";
}

/** Who a /api/day route acts as, tagged so the caller never has to tell the two apart by their shape. */
export type RouteActorChoice<F, S> = { as: "field"; field: F } | { as: "staff"; staff: S } | null;

/**
 * For the /api/day routes, which never redirect: the working field session, else the complete staff
 * sign-in, else null (401).
 */
export function routeActorChoice<F, S>(
  fieldWho: F | null,
  staff: S | null,
): RouteActorChoice<F, S> {
  if (fieldWho !== null) return { as: "field", field: fieldWho };
  if (staff !== null) return { as: "staff", staff };
  return null;
}

/** What leaving field mode at a manager's sign-in needs. Each step may throw; none may stop the sign-in. */
export type LeaveFieldModeSteps = {
  readToken: () => Promise<string | null>;
  endByToken: (token: string) => Promise<void>;
  clearCookie: () => Promise<void>;
  log: (words: string) => void;
};

export const LEAVE_FIELD_MODE_WORDS = {
  notEnded: "The hand-over on this phone could not be ended at sign-in.",
  notCleared: "The hand-over cookie could not be removed at sign-in.",
} as const;

/**
 * After an owner or manager signs in on a phone: if it still holds a field cookie, the hand-over behind it
 * is ended and the cookie removed. The cookie goes even when ending fails, so the phone leaves field mode
 * either way. Crew signing in change nothing. Never throws; logs fixed words only (never the token).
 * Returns what happened, for tests.
 */
export async function leaveFieldMode(
  isManagement: boolean,
  steps: LeaveFieldModeSteps,
): Promise<"not management" | "no cookie" | "left"> {
  if (!isManagement) return "not management";
  let token: string | null;
  try {
    token = await steps.readToken();
  } catch {
    steps.log(LEAVE_FIELD_MODE_WORDS.notEnded);
    return "no cookie";
  }
  if (!token) return "no cookie";
  try {
    await steps.endByToken(token);
  } catch {
    steps.log(LEAVE_FIELD_MODE_WORDS.notEnded);
  }
  try {
    await steps.clearCookie();
  } catch {
    steps.log(LEAVE_FIELD_MODE_WORDS.notCleared);
  }
  return "left";
}
