// Pure rules for expenses: litres, dates, slips and "logged today". No database.

import { addDays, isValidDateString, todaySA } from "../quotes/reference";
import { MANAGER_DAYS_BACK, MAX_LITRES_MILLI } from "./config";
import { EXPENSE_MESSAGES as E } from "./labels";

/**
 * Litres as typed ("45.5", "45,5" or "45") in thousandths of a litre. Null for an empty box. Undefined for
 * anything else: not a plain number, more than three decimals, zero, or more than 2,000 litres.
 */
export function parseLitres(text: string): number | null | undefined {
  const cleaned = text.trim().replace(",", ".");
  if (cleaned === "") return null;
  const match = /^(\d{1,4})(?:\.(\d{1,3}))?$/.exec(cleaned);
  if (!match) return undefined;
  const milli = Number(match[1]) * 1000 + Number((match[2] ?? "").padEnd(3, "0"));
  return milli >= 1 && milli <= MAX_LITRES_MILLI ? milli : undefined;
}

/** 45500 gives "45.5"; 40000 gives "40". */
export function formatLitres(milli: number): string {
  const whole = Math.floor(milli / 1000);
  const rest = String(milli % 1000)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return rest === "" ? String(whole) : `${whole}.${rest}`;
}

/** 123450 cents as "1234.50", for a form box. */
export function amountText(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/**
 * Why a new entry may not have this date, or null. Never in the future; the manager at most 60 days back; the
 * owner any past date.
 */
export function spentOnProblem(date: string, today: string, owner: boolean): string | null {
  if (!isValidDateString(date)) return E.dateRule;
  if (date > today) return E.futureDate;
  if (!owner && date < addDays(today, -MANAGER_DAYS_BACK)) return E.tooFarBack;
  return null;
}

/** The manager fixing his own entry: the date stays as it was (`current`) or becomes today. */
export function fixDateProblem(date: string, current: string, today: string): string | null {
  if (!isValidDateString(date)) return E.dateRule;
  if (date > today) return E.futureDate;
  return date === current || date === today ? null : E.fixDateRule;
}

/**
 * Why the slip rule refuses an entry, or null. A category that needs a slip must have one, except a monthly
 * row; only the owner may go without, and then the note must give the reason.
 */
export function slipProblem(input: {
  slipRequired: boolean;
  hasSlip: boolean;
  owner: boolean;
  note: string | null;
  monthly: boolean;
}): string | null {
  if (!input.slipRequired || input.hasSlip || input.monthly) return null;
  if (!input.owner) return E.slipNeeded;
  return input.note !== null && input.note.trim() !== "" ? null : E.slipReasonNeeded;
}

/** The litres to keep: needed in a litres category (not on a monthly row), dropped in any other. */
export function litresFor(input: {
  asksLitres: boolean;
  litresMilli: number | null;
  monthly: boolean;
}): { litresMilli: number | null } | { problem: string } {
  if (!input.asksLitres) return { litresMilli: null };
  if (input.litresMilli === null && !input.monthly) return { problem: E.litresNeeded };
  return { litresMilli: input.litresMilli };
}

/** True when `createdAt` falls on `today` in South Africa. */
export const loggedOn = (createdAt: Date, today: string): boolean => todaySA(createdAt) === today;

/** South African midnight at the start of `day` up to the next one (South Africa has no summer time). */
export function saDayRange(day: string): { from: Date; to: Date } {
  return {
    from: new Date(`${day}T00:00:00+02:00`),
    to: new Date(`${addDays(day, 1)}T00:00:00+02:00`),
  };
}
