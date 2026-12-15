import { z } from "zod";
import { isValidDateString } from "../quotes/reference";
import { NOTE_MAX, PLACE_MAX, REASON_MAX } from "./config";
import { ATTENDANCE_MESSAGES as M, DAY_PARTS, PIN_PATTERN, PIN_RULE } from "./labels";

export const pinSchema = z.string().regex(PIN_PATTERN, PIN_RULE);
export const jobTitleSchema = z.string().trim().min(1, M.jobTitleRule).max(60, M.jobTitleRule);

export const locationSchema = z.object(
  {
    lat: z.number().min(-90, M.badLocation).max(90, M.badLocation),
    lng: z.number().min(-180, M.badLocation).max(180, M.badLocation),
    accuracyMeters: z.number().min(0, M.badLocation).max(100_000, M.badLocation).nullable(),
  },
  { error: M.badLocation },
);
export type Location = z.output<typeof locationSchema>;

/** About one metre of precision, and a whole number of metres of accuracy: all that is worth keeping. */
export function normaliseLocation(location: Location): Location {
  return {
    lat: Math.round(location.lat * 1e5) / 1e5,
    lng: Math.round(location.lng * 1e5) / 1e5,
    accuracyMeters: location.accuracyMeters === null ? null : Math.round(location.accuracyMeters),
  };
}

export const checkInSchema = z.object({
  memberId: z.uuid({ error: M.workerNotFound }),
  pin: pinSchema,
  teamId: z.uuid({ error: M.teamNotFound }),
  location: locationSchema.nullable(),
});
export type CheckInInput = z.input<typeof checkInSchema>;

export const manualSignOutSchema = z.object({
  attendanceId: z.uuid({ error: M.dayNotFound }),
  /** Null means now. */
  at: z.date().nullable(),
  place: z.string().trim().min(1, M.placeNeeded).max(PLACE_MAX, M.placeNeeded),
  reason: z.string().trim().min(1, M.reasonNeeded).max(REASON_MAX, M.reasonNeeded),
  location: locationSchema.nullable(),
});
export type ManualSignOutInput = z.input<typeof manualSignOutSchema>;

const note = z.string().trim().min(1, M.noteNeeded).max(NOTE_MAX, M.noteNeeded);
const dayPart = z.enum(DAY_PARTS);

export const correctDaySchema = z
  .object({
    attendanceId: z.uuid({ error: M.dayNotFound }),
    dayPart: dayPart.nullable(),
    checkOutAt: z.date().nullable(),
    note,
  })
  .refine((v) => v.dayPart !== null || v.checkOutAt !== null, { error: M.nothingToChange });
export type CorrectDayInput = z.input<typeof correctDaySchema>;

const realDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, M.badDate)
  .refine(isValidDateString, M.badDate);

export const addDaySchema = z.object({
  memberId: z.uuid({ error: M.workerNotFound }),
  date: realDate,
  teamId: z.uuid({ error: M.teamNotFound }),
  dayPart,
  note,
});
export type AddDayInput = z.input<typeof addDaySchema>;
