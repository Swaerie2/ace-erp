"use server";

import {
  addUnitOnSite,
  arrive,
  completeVisit,
  completionInputFromForm,
  DomainError,
  ForbiddenError,
  getDb,
  inTx,
  itemUpdateInputFromForm,
  JobIncompleteError,
  MANAGEMENT,
  markNotDone,
  notDoneInputFromForm,
  recordAudit,
  setItem,
  setUnitNote,
  startFieldSession,
  type JobActor,
} from "@ace/core";
import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { formValues } from "@/lib/form";
import {
  cancelNewHandOver,
  endPreviousHandOver,
  getJobActor,
  setFieldCookie,
} from "@/lib/job-actor";
import { deliverJobReportLater } from "@/lib/job-report";
import { requestContext } from "@/lib/request-context";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { HANDOVER_ENDED } from "./words";

// The day screens' changes. Each one works out who is asking itself (getJobActor: a handed-over phone's
// field cookie, else the staff sign-in) and core checks again that they may change this job today. Nothing
// here reads or returns prices, contacts, quotes or money.

export type DayActionState =
  | {
      error?: string;
      /** Everything still missing before the job can be completed. */
      problems?: string[];
      fieldErrors?: Record<string, string>;
      values?: Record<string, string>;
      /** The hand-over has ended: the screen offers a manager sign-in. */
      ended?: boolean;
      ok?: boolean;
      /** A unit just added on site, so the photo picker can select it. */
      unitId?: string;
      nonce?: number;
    }
  | undefined;

type Tx = Parameters<Parameters<typeof inTx>[0]>[0];

const idSchema = z.uuid();
const BAD_REQUEST = "Something went wrong. Refresh the page and try again.";

const stamp = () => Date.now();
const badRequest = (): DayActionState => ({ error: BAD_REQUEST, nonce: stamp() });
const ended = (): DayActionState => ({ error: HANDOVER_ENDED, ended: true, nonce: stamp() });

function postedId(formData: FormData, name: string): string | null {
  const parsed = idSchema.safeParse(formData.get(name));
  return parsed.success ? parsed.data : null;
}

/** A refusal the person can read, or the error thrown again when it is not one. */
function refusal(error: unknown, values?: Record<string, string>): DayActionState {
  if (error instanceof JobIncompleteError) {
    return {
      error: "This job cannot be completed yet.",
      problems: error.problems,
      ...(values ? { values } : {}),
      nonce: stamp(),
    };
  }
  if (error instanceof ForbiddenError) return { error: BAD_REQUEST, nonce: stamp() };
  if (error instanceof DomainError) {
    return { error: error.message, ...(values ? { values } : {}), nonce: stamp() };
  }
  throw error;
}

/**
 * Where the day screen is after a job is closed: this phone's own day, with a line saying what happened.
 * Owner and manager pick the team and day in the address, so they get the job's own team and day.
 */
async function dayAfter(who: JobActor, visitId: string, notice: string): Promise<string> {
  if (who.kind === "staff" && MANAGEMENT.includes(who.actor.role)) {
    try {
      const visit = await getDb().visit.findUnique({
        where: { id: visitId },
        select: { teamId: true, date: true },
      });
      if (visit) {
        const date = visit.date.toISOString().slice(0, 10);
        return `/day?team=${visit.teamId}&date=${date}&notice=${notice}`;
      }
    } catch {
      // The job is already saved; fall back to the plain day address below.
    }
  }
  return `/day?notice=${notice}`;
}

/** Runs one change to a job as the job actor, in a transaction, then shows the job again. */
async function changeJob(
  formData: FormData,
  change: (tx: Tx, who: JobActor, visitId: string) => Promise<unknown>,
  values?: Record<string, string>,
): Promise<DayActionState> {
  const who = await getJobActor();
  if (!who) return ended();
  const visitId = postedId(formData, "visitId");
  if (!visitId) return badRequest();
  try {
    await inTx((tx) => change(tx, who, visitId));
  } catch (error) {
    return refusal(error, values);
  }
  revalidatePath(`/day/${visitId}`);
  return { ok: true, nonce: stamp() };
}

// --- hand-over ------------------------------------------------------------------------------------

export type HandOverState = { error?: string; ok?: boolean; nonce?: number } | undefined;

/**
 * Hands this phone to a team member: makes the field session, signs this phone (only) out of the staff
 * sign-in, and stores the hand-over in the field cookie. If the phone cannot be signed out, the new
 * hand-over is ended again and nothing changes. The screen then opens the day with location.replace.
 */
export async function handOverAction(
  _prev: HandOverState,
  formData: FormData,
): Promise<HandOverState> {
  const staff = await requireStaff(MANAGEMENT);
  const actor = await toActor(staff);
  const teamId = postedId(formData, "teamId");
  const memberId = postedId(formData, "memberId");
  if (!teamId) return { error: "Choose a team.", nonce: stamp() };
  if (!memberId) return { error: "Choose the team member who takes the phone.", nonce: stamp() };

  // A hand-over this phone may still hold from before is ended first: one phone, one hand-over.
  await endPreviousHandOver(actor);
  let session: { token: string; expiresAt: Date };
  try {
    session = await inTx((tx) => startFieldSession(tx, actor, { teamId, memberId }));
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, nonce: stamp() };
    throw error;
  }

  // Only this phone's sign-in ends; the manager stays signed in on their other devices.
  let signedOut = false;
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });
    signedOut = !error;
  } catch {
    signedOut = false;
  }
  if (!signedOut) {
    const cancelled = await cancelNewHandOver(actor, session.token);
    return {
      error: cancelled
        ? "This phone could not be signed out, so it was not handed over. Try again."
        : "This phone could not be signed out. End the hand-over from Jobs, Teams before trying again.",
      nonce: stamp(),
    };
  }

  await setFieldCookie(session.token, session.expiresAt);
  try {
    await recordAudit(getDb(), {
      actorType: "STAFF",
      actorId: staff.id,
      action: "staff.signed_out",
      after: { reason: "hand_over" },
      ...(await requestContext()),
    });
  } catch {
    console.error("A sign-out for a hand-over could not be written to the audit log.");
  }
  // Straight to the day from here: re-showing the hand-over page would send the signed-out phone to
  // the staff sign-in (that page starts with requireStaff). Replace keeps Back off the hand-over form.
  redirect("/day", RedirectType.replace);
}

// --- doing a job ----------------------------------------------------------------------------------

export async function arriveAction(
  _prev: DayActionState,
  formData: FormData,
): Promise<DayActionState> {
  return changeJob(formData, (tx, who, visitId) => arrive(tx, who, visitId));
}

/** One line of the work list: `done` is "yes", "no" (with `reason`) or "" to clear the tick. */
export async function setItemAction(
  _prev: DayActionState,
  formData: FormData,
): Promise<DayActionState> {
  const values = formValues(formData);
  const itemId = postedId(formData, "itemId");
  if (!itemId) return badRequest();
  const parsed = itemUpdateInputFromForm(values);
  if (!parsed.ok) {
    const { form, ...fieldErrors } = parsed.fieldErrors;
    return { error: form ?? fieldErrors.reason, fieldErrors, values, nonce: stamp() };
  }
  return changeJob(
    formData,
    (tx, who, visitId) => setItem(tx, who, visitId, itemId, parsed.input),
    values,
  );
}

/** Why a unit has no full set of photos. An empty `reason` removes the note. */
export async function setUnitNoteAction(
  _prev: DayActionState,
  formData: FormData,
): Promise<DayActionState> {
  const values = formValues(formData);
  const unitId = postedId(formData, "unitId");
  if (!unitId) return badRequest();
  const reason = (values.reason ?? "").trim();
  return changeJob(
    formData,
    (tx, who, visitId) => setUnitNote(tx, who, visitId, unitId, reason),
    values,
  );
}

/** Adds a unit number on site; the answer carries the unit so the photo picker can select it. */
export async function addUnitAction(
  _prev: DayActionState,
  formData: FormData,
): Promise<DayActionState> {
  const values = formValues(formData);
  const label = values.label ?? "";
  if (label.trim() === "") {
    return { fieldErrors: { label: "Enter a unit number." }, values, nonce: stamp() };
  }
  let unitId = "";
  const state = await changeJob(
    formData,
    async (tx, who, visitId) => {
      unitId = (await addUnitOnSite(tx, who, visitId, label)).unitId;
    },
    values,
  );
  return state?.ok ? { ...state, unitId } : state;
}

/** The job was not done: reason, note, and any photo uploaded before. It goes to the Missed list. */
export async function notDoneAction(
  _prev: DayActionState,
  formData: FormData,
): Promise<DayActionState> {
  const values = formValues(formData);
  const parsed = notDoneInputFromForm(values);
  if (!parsed.ok) {
    return {
      error: "Check the boxes marked below.",
      fieldErrors: parsed.fieldErrors,
      values,
      nonce: stamp(),
    };
  }
  const state = await changeJob(
    formData,
    (tx, who, visitId) => markNotDone(tx, who, visitId, parsed.input),
    values,
  );
  if (!state?.ok) return state;
  // Done with this job: back to the day, where the next stop is.
  const who = await getJobActor();
  const visitId = postedId(formData, "visitId");
  if (!who || !visitId) return state;
  redirect(await dayAfter(who, visitId, "not-done"), RedirectType.replace);
}

/**
 * Completes the job (sign-offs, note, times), then sends the report once the response has gone, as the
 * same job actor. A report that cannot be sent never undoes the completion.
 */
export async function completeAction(
  _prev: DayActionState,
  formData: FormData,
): Promise<DayActionState> {
  const values = formValues(formData);
  const who = await getJobActor();
  if (!who) return ended();
  const visitId = postedId(formData, "visitId");
  if (!visitId) return badRequest();
  const parsed = completionInputFromForm(values);
  if (!parsed.ok) {
    const { form, ...fieldErrors } = parsed.fieldErrors;
    return {
      error: form ?? "Check the boxes marked below.",
      fieldErrors,
      values,
      nonce: stamp(),
    };
  }
  try {
    await inTx((tx) => completeVisit(tx, who, visitId, parsed.input));
  } catch (error) {
    return refusal(error, values);
  }
  deliverJobReportLater(who, visitId);
  redirect(await dayAfter(who, visitId, "completed"), RedirectType.replace);
}
