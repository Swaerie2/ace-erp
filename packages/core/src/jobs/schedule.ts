// Pure date rules for rounds and visits. Dates are "YYYY-MM-DD" strings, which also sort as text.
// Browser-safe.

import { DomainError } from "../customers/access";
import { WEEKDAYS } from "../customers/schemas";
import { addDays, fromDateString, toDateString, todaySA } from "../quotes/reference";
import type { RoundFrequencyValue } from "./labels";

/** How many days ahead, today included, the app keeps visits for. */
export const VISIT_HORIZON_DAYS = 28;

const DAY_MS = 86_400_000;
const SA_OFFSET_MS = 2 * 3_600_000;

const STEPS: Record<RoundFrequencyValue, { unit: "days" | "months"; size: number }> = {
  WEEKLY: { unit: "days", size: 7 },
  FORTNIGHTLY: { unit: "days", size: 14 },
  MONTHLY: { unit: "months", size: 1 },
  QUARTERLY: { unit: "months", size: 3 },
  HALF_YEARLY: { unit: "months", size: 6 },
  YEARLY: { unit: "months", size: 12 },
};

const daysBetween = (a: string, b: string): number =>
  Math.round((fromDateString(b).getTime() - fromDateString(a).getTime()) / DAY_MS);

/** 0 for Monday to 6 for Sunday, the order of WEEKDAYS. */
export const weekdayOf = (date: string): number => (fromDateString(date).getUTCDay() + 6) % 7;

const dayOfMonth = (date: string): number => Number(date.slice(8, 10));

/** Months counted from year 0, so that adding months is plain addition. */
const monthIndex = (date: string): number =>
  Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

function dayInMonth(index: number, day: number): string {
  return toDateString(new Date(Date.UTC(Math.floor(index / 12), index % 12, day)));
}

const monthLength = (index: number): number =>
  new Date(Date.UTC(Math.floor(index / 12), (index % 12) + 1, 0)).getUTCDate();

/** The first to fourth such weekday of a month. Position 5 means the last one, fourth or fifth. */
function weekdayInMonth(index: number, weekday: number, position: number): string {
  const first = 1 + ((weekday - weekdayOf(dayInMonth(index, 1)) + 7) % 7);
  let day = first + (position - 1) * 7;
  if (day > monthLength(index)) day -= 7;
  return dayInMonth(index, day);
}

/**
 * The dates a round falls on from `from` to `to`, both included, never before its start date. Weekly and
 * fortnightly rounds count days from the start date. Monthly and longer ones count months from the start
 * month and keep the start date's weekday position (for example the first Tuesday).
 */
export function occurrences(
  startDate: string,
  frequency: RoundFrequencyValue,
  from: string,
  to: string,
): string[] {
  const earliest = from > startDate ? from : startDate;
  if (earliest > to) return [];
  const { unit, size } = STEPS[frequency];
  const dates: string[] = [];
  if (unit === "days") {
    const first = addDays(startDate, Math.ceil(daysBetween(startDate, earliest) / size) * size);
    for (let date = first; date <= to; date = addDays(date, size)) dates.push(date);
    return dates;
  }
  const startMonth = monthIndex(startDate);
  const weekday = weekdayOf(startDate);
  const position = Math.ceil(dayOfMonth(startDate) / 7);
  for (let step = Math.floor((monthIndex(earliest) - startMonth) / size); ; step += 1) {
    const date = weekdayInMonth(startMonth + step * size, weekday, position);
    if (date > to) return dates;
    if (date >= earliest) dates.push(date);
  }
}

/** The first date on or after `from` that falls on the named day, e.g. "Tuesday". */
export function nextWeekday(from: string, weekdayName: string): string {
  const wanted = (WEEKDAYS as readonly string[]).indexOf(weekdayName);
  if (wanted < 0) throw new DomainError("Choose a day of the week.");
  return addDays(from, (wanted - weekdayOf(from) + 7) % 7);
}

/** The Monday of the week (Monday to Sunday) that holds `date`. */
export function mondayOf(date: string): string {
  return addDays(date, -weekdayOf(date));
}

/** `n` months later (earlier when negative). A day the target month lacks becomes its last day. */
export function addMonthsToDate(date: string, n: number): string {
  const index = monthIndex(date) + n;
  return dayInMonth(index, Math.min(dayOfMonth(date), monthLength(index)));
}

/** The first midnight in South Africa after `now`. The country is UTC+2 all year. */
export function nextMidnightSA(now: Date): Date {
  return new Date(fromDateString(addDays(todaySA(now), 1)).getTime() - SA_OFFSET_MS);
}
