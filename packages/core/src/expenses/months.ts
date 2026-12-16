// Pure month maths for monthly expenses. Months are "YYYY-MM", dates "YYYY-MM-DD" (South African dates).

import { addMonths, isMonthString, monthOf } from "../invoices/dates";
import { MAX_DAY_OF_MONTH, MONTHLY_START_RANGE } from "./config";

export type MonthlyPlan = {
  startsMonth: string;
  endsMonth: string | null;
  dayOfMonth: number;
  active: boolean;
};

/** The date the charge goes off in `month`: "2099-03" and 5 give "2099-03-05". */
export function chargeDate(month: string, dayOfMonth: number): string {
  return `${month}-${String(dayOfMonth).padStart(2, "0")}`;
}

/**
 * The months whose charge is due by `today`, oldest first: from the first month up to and including the last
 * month (or this month), and this month only once its charge day has come. A switched off plan gives none.
 */
export function dueMonths(plan: MonthlyPlan, today: string): string[] {
  if (!plan.active) return [];
  if (
    !Number.isInteger(plan.dayOfMonth) ||
    plan.dayOfMonth < 1 ||
    plan.dayOfMonth > MAX_DAY_OF_MONTH
  ) {
    return [];
  }
  const current = monthOf(today);
  let last = today >= chargeDate(current, plan.dayOfMonth) ? current : addMonths(current, -1);
  if (plan.endsMonth !== null && plan.endsMonth < last) last = plan.endsMonth;
  const out: string[] = [];
  for (let month = plan.startsMonth; month <= last; month = addMonths(month, 1)) out.push(month);
  return out;
}

/** True for a real month at most 12 months before or after the month of `today`. */
export function startMonthAllowed(month: string, today: string): boolean {
  if (!isMonthString(month)) return false;
  const current = monthOf(today);
  return (
    month >= addMonths(current, -MONTHLY_START_RANGE) &&
    month <= addMonths(current, MONTHLY_START_RANGE)
  );
}
