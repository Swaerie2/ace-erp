"use server";

import {
  addUnits,
  archiveMember,
  archiveTeam,
  archiveUnit,
  cancelExtraVisit,
  createExtraVisit,
  createRound,
  DomainError,
  endFieldSession,
  endRound,
  extraVisitInputFromForm,
  getDb,
  inTx,
  isValidDateString,
  JOB_MESSAGES,
  listRounds,
  MANAGEMENT,
  markMissed,
  memberInputFromForm,
  mondayOf,
  moveVisit,
  notDoneInputFromForm,
  reorderVisit,
  rescheduleVisit,
  roundInputFromForm,
  roundWorkText,
  saveMember,
  saveTeam,
  setPropertyComplex,
  skipVisit,
  teamInputFromForm,
  todaySA,
  UNIT_LABEL_MAX,
  unitLabelSchema,
  unskipVisit,
  updateRound,
  visitMoveInputFromForm,
  type Actor,
} from "@ace/core";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { failure, formValues, type FormState } from "@/lib/form";
import { jobNoticeCode } from "./notices";

const idSchema = z.uuid();
const BAD_REQUEST = "Something went wrong. Refresh the page and try again.";
/**
 * The messages a single unit number can be refused with (blank, too long, special characters), read from
 * core's own rule so they stay in step. Any other refusal (the property or customer) goes on top of the form.
 */
const UNIT_LABEL_MESSAGES: ReadonlySet<string> = new Set(
  [" ", "x".repeat(UNIT_LABEL_MAX + 1), "1\n2"].flatMap(
    (sample) => unitLabelSchema.safeParse(sample).error?.issues.map((i) => i.message) ?? [],
  ),
);
/** More agreed-scope tick boxes than a round can hold are never read. */
const MAX_TICKED = 100;

type Tx = Parameters<Parameters<typeof inTx>[0]>[0];

function badRequest(): FormState {
  return { error: BAD_REQUEST, nonce: Date.now() };
}

/** A parser's messages: the one for the whole form on top, the rest beside their boxes. */
function invalid(errors: Record<string, string>, values: Record<string, string>): FormState {
  const { form, ...fieldErrors } = errors;
  return {
    error: form ?? "Check the boxes marked below.",
    fieldErrors,
    values,
    nonce: Date.now(),
  };
}

/** An id posted by a form, or null when it is missing or not an id. */
function postedId(formData: FormData, name: string): string | null {
  const parsed = idSchema.safeParse(formData.get(name));
  return parsed.success ? parsed.data : null;
}

/** The signed-in owner or manager, as core expects. Every action starts with this. */
async function managementActor(): Promise<Actor> {
  return toActor(await requireStaff(MANAGEMENT));
}

/**
 * Runs a change in a transaction and names the outcome for the address bar: `done`, or the refusal's fixed
 * code. No change (a damaged form) is "cannot".
 */
async function noticeAfter(
  change: ((tx: Tx) => Promise<unknown>) | null,
  done: string,
): Promise<string> {
  if (!change) return "cannot";
  try {
    await inTx(change);
    return done;
  } catch (error) {
    return jobNoticeCode(error);
  }
}

/** An optional id: empty is null; anything else must be an id (`false` when it is not). */
function optionalId(value: string | undefined): string | null | false {
  if (!value) return null;
  const parsed = idSchema.safeParse(value);
  return parsed.success ? parsed.data : false;
}

// --- the week board -------------------------------------------------------------------------------

/** The board for the week a form came from (its hidden `week`), with a fixed notice code. */
function boardHref(formData: FormData, code: string): string {
  const week = formData.get("week");
  const monday = typeof week === "string" && isValidDateString(week) ? mondayOf(week) : null;
  return `/jobs?${monday ? `week=${monday}&` : ""}notice=${code}`;
}

/** Move (date and team): the visit goes last in its new day; the board then shows the new day's week. */
export async function moveVisitAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const visitId = idSchema.safeParse(values.visitId);
  if (!visitId.success) return badRequest();
  const parsed = visitMoveInputFromForm(values, todaySA());
  if (!parsed.ok) return invalid(parsed.fieldErrors, values);
  try {
    await inTx((tx) => moveVisit(tx, actor, visitId.data, parsed.input));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`/jobs?week=${mondayOf(parsed.input.date)}&notice=moved`);
}

/** Up or Down in the team's day. */
export async function reorderVisitAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const id = postedId(formData, "visitId");
  const direction = formData.get("direction");
  const valid = id && (direction === "up" || direction === "down");
  const code = await noticeAfter(
    valid ? (tx) => reorderVisit(tx, actor, id, direction) : null,
    "reordered",
  );
  redirect(boardHref(formData, code));
}

export async function skipVisitAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const id = postedId(formData, "visitId");
  const code = await noticeAfter(id ? (tx) => skipVisit(tx, actor, id) : null, "skipped");
  redirect(boardHref(formData, code));
}

/** Put back: a skipped visit is planned again. */
export async function unskipVisitAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const id = postedId(formData, "visitId");
  const code = await noticeAfter(id ? (tx) => unskipVisit(tx, actor, id) : null, "put-back");
  redirect(boardHref(formData, code));
}

/** Cancel an extra or rescheduled job nobody has started (after "Yes, cancel this job"). */
export async function cancelVisitAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const id = postedId(formData, "visitId");
  const confirmed = formData.get("confirm") === "yes";
  const code = await noticeAfter(
    id && confirmed ? (tx) => cancelExtraVisit(tx, actor, id) : null,
    "cancelled",
  );
  redirect(boardHref(formData, code));
}

// --- adding a job ---------------------------------------------------------------------------------

/**
 * Add a job: one property, a team, a day and the work lines (1 to 30). With an accepted once-off quote the
 * screen fills the lines in from it; the lines are checked as sent.
 */
export async function createJobAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const quoteId = optionalId(values.sourceQuoteId);
  if (quoteId === false) return badRequest();
  const parsed = extraVisitInputFromForm(values, todaySA());
  if (!parsed.ok) return invalid(parsed.fieldErrors, values);
  try {
    await inTx((tx) => createExtraVisit(tx, actor, { ...parsed.input, sourceQuoteId: quoteId }));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`/jobs?week=${mondayOf(parsed.input.date)}&notice=job-added`);
}

// --- missed visits --------------------------------------------------------------------------------

/** Reschedule: a new job for the missed visit, on the team and day chosen. */
export async function rescheduleVisitAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const visitId = idSchema.safeParse(values.visitId);
  if (!visitId.success) return badRequest();
  const parsed = visitMoveInputFromForm(values, todaySA());
  if (!parsed.ok) return invalid(parsed.fieldErrors, values);
  try {
    await inTx((tx) => rescheduleVisit(tx, actor, visitId.data, parsed.input));
  } catch (error) {
    return failure(error, values);
  }
  redirect("/jobs/missed?notice=rescheduled");
}

/** Mark missed: records the reason (and a note) for a visit nobody recorded. */
export async function markMissedAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const visitId = idSchema.safeParse(values.visitId);
  if (!visitId.success) return badRequest();
  const parsed = notDoneInputFromForm(values);
  if (!parsed.ok) return invalid(parsed.fieldErrors, values);
  try {
    await inTx((tx) => markMissed(tx, actor, visitId.data, parsed.input));
  } catch (error) {
    return failure(error, values);
  }
  redirect("/jobs/missed?notice=marked-missed");
}

// --- teams and hand-overs -------------------------------------------------------------------------

/** Add a team (no `teamId`) or rename one. */
export async function saveTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const teamId = optionalId(values.teamId);
  if (teamId === false) return badRequest();
  const parsed = teamInputFromForm(values);
  if (!parsed.ok) return invalid(parsed.fieldErrors, values);
  try {
    await inTx((tx) => saveTeam(tx, actor, teamId, parsed.input));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`/jobs/teams?notice=${teamId ? "team-saved" : "team-added"}`);
}

/** A confirmed button on the teams page: runs the change and goes back with a notice. */
async function teamsButton(
  formData: FormData,
  name: string,
  change: (tx: Tx, actor: Actor, id: string) => Promise<void>,
  done: string,
): Promise<never> {
  const actor = await managementActor();
  const id = postedId(formData, name);
  const confirmed = formData.get("confirm") === "yes";
  const code = await noticeAfter(id && confirmed ? (tx) => change(tx, actor, id) : null, done);
  redirect(`/jobs/teams?notice=${code}`);
}

export async function archiveTeamAction(formData: FormData): Promise<void> {
  await teamsButton(
    formData,
    "teamId",
    (tx, actor, id) => archiveTeam(tx, actor, id),
    "team-archived",
  );
}

/** Add a member to a team (no `memberId`) or change one; a staff account may be linked. */
export async function saveMemberAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const teamId = idSchema.safeParse(values.teamId);
  const memberId = optionalId(values.memberId);
  if (!teamId.success || memberId === false) return badRequest();
  const parsed = memberInputFromForm(values);
  if (!parsed.ok) return invalid(parsed.fieldErrors, values);
  try {
    await inTx((tx) => saveMember(tx, actor, teamId.data, memberId, parsed.input));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`/jobs/teams?notice=${memberId ? "member-saved" : "member-added"}`);
}

/** Archive a member; a phone still handed over to them is ended too. */
export async function archiveMemberAction(formData: FormData): Promise<void> {
  await teamsButton(
    formData,
    "memberId",
    (tx, actor, id) => archiveMember(tx, actor, id),
    "member-archived",
  );
}

/** End hand-over: the phone's field session ends at once. */
export async function endHandOverAction(formData: FormData): Promise<void> {
  await teamsButton(
    formData,
    "sessionId",
    (tx, actor, id) => endFieldSession(tx, actor, id),
    "hand-over-ended",
  );
}

// --- a property's rounds and units ----------------------------------------------------------------

/** The property page with a fixed notice code. */
function propertyHref(propertyId: string, code: string, extra = ""): string {
  return `/jobs/properties/${propertyId}?notice=${code}${extra}`;
}

/** The complex switch. */
export async function setComplexAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const propertyId = postedId(formData, "propertyId");
  if (!propertyId) redirect("/jobs");
  const choice = formData.get("complex");
  const code = await noticeAfter(
    choice === "yes" || choice === "no"
      ? (tx) => setPropertyComplex(tx, actor, propertyId, choice === "yes")
      : null,
    choice === "yes" ? "complex-on" : "complex-off",
  );
  redirect(propertyHref(propertyId, code));
}

/** Adds the unit numbers typed into one box, separated by commas or new lines. */
export async function addUnitsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const propertyId = idSchema.safeParse(values.propertyId);
  if (!propertyId.success) return badRequest();
  const typed = values.units ?? "";
  if (typed.replace(/[\s,]/g, "") === "") {
    return invalid({ units: "Enter at least one unit number." }, values);
  }
  let result: { added: number; restored: number };
  try {
    result = await inTx((tx) => addUnits(tx, actor, propertyId.data, typed));
  } catch (error) {
    if (error instanceof DomainError && UNIT_LABEL_MESSAGES.has(error.message)) {
      // A unit number that is too long or has special characters: shown beside the box.
      return { fieldErrors: { units: error.message }, values, nonce: Date.now() };
    }
    return failure(error, values);
  }
  if (result.added + result.restored === 0) {
    redirect(propertyHref(propertyId.data, "units-unchanged"));
  }
  redirect(
    propertyHref(
      propertyId.data,
      "units-added",
      `&added=${result.added}&restored=${result.restored}`,
    ),
  );
}

export async function archiveUnitAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const propertyId = postedId(formData, "propertyId");
  if (!propertyId) redirect("/jobs");
  const unitId = postedId(formData, "unitId");
  const code = await noticeAfter(
    unitId ? (tx) => archiveUnit(tx, actor, unitId) : null,
    "unit-archived",
  );
  redirect(propertyHref(propertyId, code));
}

/**
 * Add a round (no `roundId`) or change one. The work is the ticked agreed-scope lines (`scope`, one box
 * each) plus the free lines box (`freeItems`). The start date box posts the stored date unless it is changed,
 * so an old round can still be saved.
 */
export async function saveRoundAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const propertyId = idSchema.safeParse(values.propertyId);
  const roundId = optionalId(values.roundId);
  if (!propertyId.success || roundId === false) return badRequest();
  const ticked = formData
    .getAll("scope")
    .slice(0, MAX_TICKED)
    .filter((v): v is string => typeof v === "string");
  // What was ticked, so a refused save shows the same ticks again.
  values.scope = ticked.join("\n");

  let previous: { items: string[]; startDate: string } | undefined;
  if (roundId) {
    try {
      const rounds = await listRounds(getDb(), actor, { propertyId: propertyId.data });
      const round = rounds.find((r) => r.id === roundId);
      if (!round) throw new DomainError(JOB_MESSAGES.roundNotFound);
      previous = { items: round.items, startDate: round.startDate };
    } catch (error) {
      return failure(error, values);
    }
  }
  const items = roundWorkText(ticked, values.freeItems ?? "", previous?.items);
  // An edit passes the stored start date: sent back unchanged, an old one is kept (Ruling R17).
  const parsed = roundInputFromForm({ ...values, items }, todaySA(), previous?.startDate);
  if (!parsed.ok) return invalid(parsed.fieldErrors, values);
  try {
    await inTx((tx) =>
      roundId
        ? updateRound(tx, actor, roundId, parsed.input)
        : createRound(tx, actor, propertyId.data, parsed.input),
    );
  } catch (error) {
    return failure(error, values);
  }
  redirect(propertyHref(propertyId.data, roundId ? "round-saved" : "round-added"));
}

/** End a round for good (after "Yes, end this round"): its visits from today on are removed. */
export async function endRoundAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const propertyId = postedId(formData, "propertyId");
  if (!propertyId) redirect("/jobs");
  const roundId = postedId(formData, "roundId");
  const confirmed = formData.get("confirm") === "yes";
  const code = await noticeAfter(
    roundId && confirmed ? (tx) => endRound(tx, actor, roundId) : null,
    "round-ended",
  );
  redirect(propertyHref(propertyId, code));
}
