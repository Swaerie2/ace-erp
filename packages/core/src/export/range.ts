// The date range of an accountant's export. Pure, no database. Dates are South African dates, "YYYY-MM-DD".

import { addMonths, firstDayOf, lastDayOf, monthOf } from "../invoices/dates";
import { addDays, fromDateString, isValidDateString } from "../quotes/reference";

/** The longest range, counting both ends: a whole leap year fits. */
export const MAX_EXPORT_DAYS = 366;

export type ExportRange = { from: string; to: string };

export const EXPORT_KINDS = ["invoices", "payments", "wages", "commission"] as const;
export type ExportKind = (typeof EXPORT_KINDS)[number];

/** The previous full calendar month. */
export function defaultExportRange(today: string): ExportRange {
  const month = addMonths(monthOf(today), -1);
  return { from: firstDayOf(month), to: lastDayOf(month) };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Days in the range, counting both ends. */
export function exportRangeDays(range: ExportRange): number {
  return (
    Math.round(
      (fromDateString(range.to).getTime() - fromDateString(range.from).getTime()) / DAY_MS,
    ) + 1
  );
}

const readable = (value: string | null | undefined): value is string =>
  typeof value === "string" && isValidDateString(value) && value >= "2000-01-01";

/** A range typed in the address bar, checked. `problem` is a plain sentence saying what is wrong. */
export function checkExportRange(
  from: string | null | undefined,
  to: string | null | undefined,
  today: string,
): { ok: true; range: ExportRange } | { ok: false; problem: string } {
  if (!readable(from) || !readable(to)) {
    return { ok: false, problem: "The dates could not be read." };
  }
  if (to > today) return { ok: false, problem: "The To date cannot be after today." };
  if (from > to) return { ok: false, problem: "The From date was after the To date." };
  if (exportRangeDays({ from, to }) > MAX_EXPORT_DAYS) {
    return { ok: false, problem: `The range can be at most ${MAX_EXPORT_DAYS} days.` };
  }
  return { ok: true, range: { from, to } };
}

/**
 * For the export page: the range asked for when it is good, otherwise last month with a plain message.
 * Nothing asked for (both empty) gives last month with no message.
 */
export function pickExportRange(
  from: string | null | undefined,
  to: string | null | undefined,
  today: string,
): { range: ExportRange; message: string | null } {
  if (!from && !to) return { range: defaultExportRange(today), message: null };
  const checked = checkExportRange(from, to, today);
  if (checked.ok) return { range: checked.range, message: null };
  return {
    range: defaultExportRange(today),
    message: `${checked.problem} Showing last month instead.`,
  };
}

/** For date columns (stored as midnight UTC): From up to, not including, the day after To. */
export function exportDateRange(range: ExportRange): { gte: Date; lt: Date } {
  return { gte: fromDateString(range.from), lt: fromDateString(addDays(range.to, 1)) };
}

/** Midnight in South Africa (always two hours ahead of UTC, no summer time) on this date. */
const saMidnight = (date: string): Date => new Date(`${date}T00:00:00+02:00`);

/** For moments (such as when an invoice was issued): South African midnight on From up to midnight after To. */
export function exportInstantRange(range: ExportRange): { gte: Date; lt: Date } {
  return { gte: saMidnight(range.from), lt: saMidnight(addDays(range.to, 1)) };
}

/** "ace-invoices-2099-11-01-to-2099-11-30.csv". */
export function exportFilename(kind: ExportKind, range: ExportRange): string {
  return `ace-${kind}-${range.from}-to-${range.to}.csv`;
}
