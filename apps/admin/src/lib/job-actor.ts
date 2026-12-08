import "server-only";
import {
  endFieldSessionByToken,
  getDb,
  inTx,
  resolveFieldSession,
  type Actor,
  type JobActor,
} from "@ace/core";
import { cookies } from "next/headers";
import { toActor } from "@/lib/actor";
import { findStaff, hasStaffSignIn, requireStaff, type StaffSession } from "@/lib/auth";
import { clearedFieldCookieOptions, fieldCookieName, fieldCookieOptions } from "@/lib/field-cookie";
import { leaveFieldMode, pageActorChoice, routeActorChoice } from "@/lib/job-actor-rules";
import { requestContext } from "@/lib/request-context";

// Who is using the day screens: a phone handed over to a team member (its field cookie), or a signed-in
// staff member. Only the day pages, their actions and the /api/day routes use this; every other staff page
// and action uses requireStaff(), which never looks at the field cookie. The cookie's value (the hand-over
// token) is never logged, shown or passed anywhere but resolveFieldSession and endFieldSessionByToken.

type FieldActor = Extract<JobActor, { kind: "field" }>;

/** The hand-over token in this browser's field cookie, or null. */
async function readFieldToken(): Promise<string | null> {
  const value = (await cookies()).get(fieldCookieName())?.value;
  return value ? value : null;
}

/**
 * The field actor for this browser's cookie. `present` says a cookie was there at all, so a cookie that no
 * longer works (ended, expired, another day) can be told apart from none.
 */
async function fieldFromCookie(): Promise<{ present: boolean; who: FieldActor | null }> {
  const token = await readFieldToken();
  if (!token) return { present: false, who: null };
  const who = await resolveFieldSession(getDb(), token);
  if (!who) return { present: true, who: null };
  return { present: true, who: { ...who, ...(await requestContext()) } };
}

/** A staff member as a job actor. */
export async function staffJobActor(
  staff: StaffSession,
): Promise<Extract<JobActor, { kind: "staff" }>> {
  return { kind: "staff", actor: await toActor(staff), name: staff.name };
}

/**
 * For the day pages and their actions. A working field cookie wins, even over a staff sign-in (the more
 * restricted of the two). Otherwise the staff checks of requireStaff() apply, with their redirects. Null
 * means "the hand-over has ended": a field cookie that no longer works and no staff sign-in on this
 * browser. Call it on every request; nothing here is remembered.
 */
export async function getJobActor(): Promise<JobActor | null> {
  const field = await fieldFromCookie();
  const choice = pageActorChoice(
    field,
    // Only asked when it matters: a field cookie that no longer works.
    field.present && field.who === null && (await hasStaffSignIn()),
  );
  if (choice === "field" && field.who) return field.who;
  if (choice === "ended") return null;
  return staffJobActor(await requireStaff());
}

/**
 * For the /api/day routes: the same order as getJobActor, but never a redirect. Null when there is no
 * working field cookie and no complete staff sign-in (the route answers 401).
 */
export async function findJobActor(): Promise<JobActor | null> {
  const field = await fieldFromCookie();
  const staff = field.who === null ? await findStaff() : null;
  const chosen = routeActorChoice(field.who, staff);
  if (chosen === null) return null;
  return chosen.as === "field" ? chosen.field : staffJobActor(chosen.staff);
}

/** Only the field actor, or null: for pages that must not be used in field mode (the hand-over page). */
export async function currentFieldActor(): Promise<FieldActor | null> {
  return (await fieldFromCookie()).who;
}

/** Stores a new hand-over token in this browser, until the hand-over expires. Actions only. */
export async function setFieldCookie(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(fieldCookieName(), token, fieldCookieOptions(expiresAt));
}

/** Removes the field cookie from this browser. Actions only. */
export async function clearFieldCookie(): Promise<void> {
  (await cookies()).set(fieldCookieName(), "", clearedFieldCookieOptions());
}

/**
 * When an owner or manager signs in on a phone that is still handed over: ends that hand-over (so its token
 * is dead everywhere) and removes the cookie, even if ending it failed. Crew change nothing. Actions only.
 * Never throws; logs fixed words only (see leaveFieldMode).
 */
export async function endHandOverOnThisPhone(actor: Actor, isManagement: boolean): Promise<void> {
  await leaveFieldMode(isManagement, {
    readToken: readFieldToken,
    endByToken: async (token) => {
      await inTx((tx) => endFieldSessionByToken(tx, actor, token));
    },
    clearCookie: clearFieldCookie,
    log: (words) => console.error(words),
  });
}

/**
 * Ends the hand-over behind a token this action just made, for when the phone could not be signed out.
 * Returns false when even that failed. Never throws.
 */
export async function cancelNewHandOver(actor: Actor, token: string): Promise<boolean> {
  try {
    await inTx((tx) => endFieldSessionByToken(tx, actor, token));
    return true;
  } catch {
    console.error("A new hand-over could not be cancelled after a failed sign-out.");
    return false;
  }
}

/** Ends whatever hand-over this browser's cookie holds, before a new one replaces it. Never throws. */
export async function endPreviousHandOver(actor: Actor): Promise<void> {
  try {
    const token = await readFieldToken();
    if (token) await inTx((tx) => endFieldSessionByToken(tx, actor, token));
  } catch {
    console.error("An earlier hand-over on this phone could not be ended.");
  }
}
