// What staff and teams type for jobs. Each schema checks the typed values (and accepts its own output, so a
// store function can check again); each `...FromForm` turns the strings a form posts into those values.

import { z } from "zod";
import { SPECIAL_CHARACTERS, isNoteText, isPlainText, type FormParse } from "../invoices/schemas";
import { isValidDateString } from "../quotes/reference";
import { NOT_DONE_REASONS, ROUND_FREQUENCIES, SITE_NO_SIGN_REASONS } from "./labels";
import { addMonthsToDate } from "./schedule";
import { signatureSchema } from "./signature";

/** Team, member and round names, and the name of the person who signs on site. */
export const JOB_NAME_MAX = 80;
export const UNIT_LABEL_MAX = 20;
export const JOB_ITEMS_MAX = 30;
export const JOB_ITEM_MAX = 200;
/** Why a line of work was not done, or why a unit has no full set of photos. */
export const JOB_REASON_MAX = 200;
export const NOT_DONE_NOTE_MAX = 200;
/** The note on a completed job, and a correction added in the office. */
export const JOB_NOTE_MAX = 1000;
export const DAY_POSITION_MAX = 50;
/** A round may start this many months before or after today. */
const ROUND_START_MONTHS = 24;
/** An extra visit may be booked this many months ahead. */
const EXTRA_VISIT_MONTHS = 12;
/** Far more than the largest allowed signature needs; longer text is not even read. */
const MAX_SIGNATURE_TEXT = 100_000;

const POSITION_MESSAGE = `Enter a position from 1 to ${DAY_POSITION_MAX}.`;
const DATE_MESSAGE = "Choose a valid date.";
const TEAM_MESSAGE = "Choose a team.";
const NO_ITEMS = "Add at least one line of work.";
const SITE_CHOICE = "Choose whether someone on site is signing.";
const DAMAGED = { ok: false as const, fieldErrors: { form: "Refresh the page and try again." } };

// --- building blocks --------------------------------------------------------------------------

const tooLong = (max: number) => `Keep this under ${max} characters.`;

/** One line of plain text that must be filled in. */
const line = (missing: string, max: number) =>
  z.string().trim().min(1, missing).max(max, tooLong(max)).refine(isPlainText, SPECIAL_CHARACTERS);

/** A browser posts a line break as CR LF; it is stored and counted as one character. */
const tidyNote = (value: string) => value.replace(/\r\n?/g, "\n").trim();

const noteText = (max: number) =>
  z.string().max(max, tooLong(max)).refine(isNoteText, SPECIAL_CHARACTERS);

/** A note that may be left out: blank becomes null. */
const optionalNote = (max: number) =>
  z
    .string()
    .nullable()
    .transform((v) => tidyNote(v ?? ""))
    .pipe(noteText(max))
    .transform((v) => (v === "" ? null : v));

const requiredNote = (missing: string, max: number) =>
  z.string().transform(tidyNote).pipe(noteText(max).min(1, missing));

const teamId = z.uuid(TEAM_MESSAGE);
const reasonLine = line("Say why in a few words.", JOB_REASON_MAX);

const workItems = z
  .array(
    z
      .string()
      .trim()
      .min(1, NO_ITEMS)
      .max(JOB_ITEM_MAX, `Keep each line of work to ${JOB_ITEM_MAX} characters or fewer.`)
      .refine(isPlainText, SPECIAL_CHARACTERS),
  )
  .min(1, NO_ITEMS)
  .max(JOB_ITEMS_MAX, `Keep the work to ${JOB_ITEMS_MAX} lines or fewer.`);

// --- form reading -----------------------------------------------------------------------------

type Values = Record<string, string>;

const read = (values: Values, name: string): string => (values[name] ?? "").trim();

/** The work box: one line of work per line, blank lines ignored. */
const itemLines = (text: string): string[] =>
  text
    .split(/\r\n|\r|\n/)
    .map((item) => item.trim())
    .filter((item) => item !== "");

/** Checks `value` and keys the first message for each box by the box's name. */
function checkForm<S extends z.ZodType>(
  schema: S,
  value: unknown,
  boxFor: (path: PropertyKey[]) => string = (path) => String(path[0] ?? "form"),
): FormParse<z.output<S>> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, input: parsed.data };
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    fieldErrors[boxFor(issue.path)] ??= issue.message;
  }
  return { ok: false, fieldErrors };
}

// --- teams, members, units --------------------------------------------------------------------

export const teamSchema = z.object({ name: line("Enter a team name.", JOB_NAME_MAX) });
export type TeamInput = z.output<typeof teamSchema>;

export function teamInputFromForm(values: Values): FormParse<TeamInput> {
  return checkForm(teamSchema, { name: read(values, "name") });
}

export const memberSchema = z.object({
  name: line("Enter a name.", JOB_NAME_MAX),
  /** The staff account this member signs in with, if any. */
  staffUserId: z.uuid("Choose a staff account from the list.").nullable(),
});
export type MemberInput = z.output<typeof memberSchema>;

/** Boxes `name` and `staffUserId` (empty for a member who never signs in). */
export function memberInputFromForm(values: Values): FormParse<MemberInput> {
  return checkForm(memberSchema, {
    name: read(values, "name"),
    staffUserId: read(values, "staffUserId") || null,
  });
}

export const unitLabelSchema = line("Enter a unit number.", UNIT_LABEL_MAX);
const unitSchema = z.object({ label: unitLabelSchema });
export type UnitLabelInput = z.output<typeof unitSchema>;

export function unitLabelInputFromForm(values: Values): FormParse<UnitLabelInput> {
  return checkForm(unitSchema, { label: read(values, "label") });
}

// --- rounds and extra visits ------------------------------------------------------------------

/** A round. `today` is today's date in South Africa. */
export function roundSchema(today: string) {
  const earliest = addMonthsToDate(today, -ROUND_START_MONTHS);
  const latest = addMonthsToDate(today, ROUND_START_MONTHS);
  return z.object({
    name: line("Enter a name for the round.", JOB_NAME_MAX),
    teamId,
    frequency: z.enum(ROUND_FREQUENCIES, "Choose how often."),
    startDate: z
      .string()
      .refine(isValidDateString, { message: DATE_MESSAGE, abort: true })
      .refine((v) => v >= earliest && v <= latest, "Choose a date within 2 years of today."),
    dayPosition: z
      .number({ error: POSITION_MESSAGE })
      .int(POSITION_MESSAGE)
      .min(1, POSITION_MESSAGE)
      .max(DAY_POSITION_MAX, POSITION_MESSAGE),
    allTeams: z.boolean().optional(),
    bakkieStays: z.boolean().optional(),
    items: workItems,
  });
}
export type RoundInput = z.output<ReturnType<typeof roundSchema>>;

/**
 * Boxes `name`, `teamId`, `frequency`, `startDate`, `dayPosition`, `allTeams`, `bakkieStays` (a tick sends
 * "on") and `items` (one line of work per line).
 * When editing, `storedStart` is the round's start date as saved: sent back unchanged it is kept even when it
 * is more than 2 years old (as `updateRound` does); only a new or changed start date must be within 2 years.
 */
export function roundInputFromForm(
  values: Values,
  today: string,
  storedStart?: string,
): FormParse<RoundInput> {
  const position = read(values, "dayPosition");
  const startDate = read(values, "startDate");
  const unchanged = storedStart !== undefined && startDate === storedStart;
  const parsed = checkForm(roundSchema(today), {
    name: read(values, "name"),
    teamId: read(values, "teamId"),
    frequency: read(values, "frequency"),
    // Every other value is checked as usual; the stored start date is put back afterwards.
    startDate: unchanged ? today : startDate,
    dayPosition: /^\d+$/.test(position) ? Number(position) : null,
    allTeams: read(values, "allTeams") === "on",
    bakkieStays: read(values, "bakkieStays") === "on",
    items: itemLines(values.items ?? ""),
  });
  return parsed.ok && unchanged ? { ok: true, input: { ...parsed.input, startDate } } : parsed;
}

/** A day for a visit: today or later, within the next year. `today` is today's date in South Africa. */
function visitDate(today: string) {
  const latest = addMonthsToDate(today, EXTRA_VISIT_MONTHS);
  return z
    .string()
    .refine(isValidDateString, { message: DATE_MESSAGE, abort: true })
    .refine((v) => v >= today, { message: "Choose today or a later date.", abort: true })
    .refine((v) => v <= latest, "Choose a date within the next year.");
}

/** A single job added by hand. `today` is today's date in South Africa. */
export function extraVisitSchema(today: string) {
  return z.object({
    propertyId: z.uuid(),
    teamId,
    date: visitDate(today),
    items: workItems,
  });
}
export type ExtraVisitInput = z.output<ReturnType<typeof extraVisitSchema>>;

/** Boxes `propertyId` (hidden), `teamId`, `date` and `items` (one line of work per line). */
export function extraVisitInputFromForm(values: Values, today: string): FormParse<ExtraVisitInput> {
  const propertyId = read(values, "propertyId");
  if (!z.uuid().safeParse(propertyId).success) return DAMAGED;
  return checkForm(extraVisitSchema(today), {
    propertyId,
    teamId: read(values, "teamId"),
    date: read(values, "date"),
    items: itemLines(values.items ?? ""),
  });
}

/** Where a visit goes when it is moved, or when a missed one is rescheduled. */
export function visitMoveSchema(today: string) {
  return z.object({ teamId, date: visitDate(today) });
}
export type VisitMoveInput = z.output<ReturnType<typeof visitMoveSchema>>;

/** Boxes `teamId` and `date`. */
export function visitMoveInputFromForm(values: Values, today: string): FormParse<VisitMoveInput> {
  return checkForm(visitMoveSchema(today), {
    teamId: read(values, "teamId"),
    date: read(values, "date"),
  });
}

// --- doing a job------------------------------------------------------------------------------

export const completionSchema = z.object({
  note: optionalNote(JOB_NOTE_MAX),
  teamSignature: signatureSchema,
  site: z.discriminatedUnion(
    "signed",
    [
      z.object({
        signed: z.literal(true),
        name: line("Enter the name of the person who signed.", JOB_NAME_MAX),
        strokes: signatureSchema,
      }),
      z.object({
        signed: z.literal(false),
        reason: z.enum(SITE_NO_SIGN_REASONS, "Say why there is no site signature."),
      }),
    ],
    { error: SITE_CHOICE },
  ),
});
export type CompletionInput = z.output<typeof completionSchema>;

/** A signature box posts its strokes as JSON text. Nothing there is no strokes; nonsense is null. */
function strokesFrom(text: string): unknown {
  if (text === "") return [];
  if (text.length > MAX_SIGNATURE_TEXT) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const SITE_BOXES: Record<string, string> = {
  name: "siteName",
  strokes: "siteSignature",
  reason: "siteReason",
};

/**
 * Boxes `note`, `teamSignature`, `siteSigned` ("yes" or "no"), then `siteName` and `siteSignature` for yes,
 * or `siteReason` for no. Signature boxes hold the strokes as JSON.
 */
export function completionInputFromForm(values: Values): FormParse<CompletionInput> {
  const choice = read(values, "siteSigned");
  let site: unknown = {};
  if (choice === "yes") {
    site = {
      signed: true,
      name: read(values, "siteName"),
      strokes: strokesFrom(read(values, "siteSignature")),
    };
  } else if (choice === "no") {
    site = { signed: false, reason: read(values, "siteReason") };
  }
  return checkForm(
    completionSchema,
    {
      note: values.note ?? "",
      teamSignature: strokesFrom(read(values, "teamSignature")),
      site,
    },
    (path) => {
      if (path[0] !== "site") return String(path[0] ?? "form");
      return SITE_BOXES[String(path[1])] ?? "siteSigned";
    },
  );
}

export const notDoneSchema = z
  .object({
    reason: z.enum(NOT_DONE_REASONS, "Choose why the job was not done."),
    note: optionalNote(NOT_DONE_NOTE_MAX),
  })
  .refine((v) => v.reason !== "OTHER" || v.note !== null, {
    message: "Say what happened.",
    path: ["note"],
  });
export type NotDoneInput = z.output<typeof notDoneSchema>;

/** Boxes `reason` and `note`. */
export function notDoneInputFromForm(values: Values): FormParse<NotDoneInput> {
  return checkForm(notDoneSchema, { reason: read(values, "reason"), note: values.note ?? "" });
}

export const correctionSchema = z.object({
  text: requiredNote("Enter the correction.", JOB_NOTE_MAX),
});
export type CorrectionInput = z.output<typeof correctionSchema>;

export function correctionInputFromForm(values: Values): FormParse<CorrectionInput> {
  return checkForm(correctionSchema, { text: values.text ?? "" });
}

/** One line of the work list: done, not done with a reason, or not ticked either way. */
export const itemUpdateSchema = z.discriminatedUnion("done", [
  z.object({ done: z.literal(true) }),
  z.object({ done: z.literal(false), reason: reasonLine }),
  z.object({ done: z.literal(null) }),
]);
export type ItemUpdateInput = z.output<typeof itemUpdateSchema>;

/** Boxes `done` ("yes", "no" or empty to clear the tick) and, for no, `reason`. */
export function itemUpdateInputFromForm(values: Values): FormParse<ItemUpdateInput> {
  const done = values.done;
  if (done === "yes") return { ok: true, input: { done: true } };
  if (done === "") return { ok: true, input: { done: null } };
  if (done !== "no") return DAMAGED;
  return checkForm(itemUpdateSchema, { done: false, reason: read(values, "reason") });
}

/** Why a unit of a complex does not have both photos. */
export const unitNoteSchema = z.object({ reason: reasonLine });
export type UnitNoteInput = z.output<typeof unitNoteSchema>;

/** Box `reason`. An empty box means "remove the note" and comes back as an empty reason. */
export function unitNoteInputFromForm(values: Values): FormParse<{ reason: string }> {
  if (values.reason === undefined) return DAMAGED;
  if (read(values, "reason") === "") return { ok: true, input: { reason: "" } };
  return checkForm(unitNoteSchema, { reason: values.reason });
}
