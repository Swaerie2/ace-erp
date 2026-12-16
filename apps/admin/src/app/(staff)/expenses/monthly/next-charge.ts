import { addMonths, formatDayMonth } from "@ace/core";

type Plan = {
  active: boolean;
  dayOfMonth: number;
  startsMonth: string;
  endsMonth: string | null;
  lastAddedMonth: string | null;
};

/**
 * The words for the next month this monthly expense will be added ("5 Feb 2099"), or null when it is
 * switched off or has reached its last month. Months that are due are added when the owner opens the page,
 * so the next one is the month after the latest added month (or the first month when none was added).
 */
export function nextChargeText(plan: Plan): string | null {
  if (!plan.active) return null;
  const month = plan.lastAddedMonth === null ? plan.startsMonth : addMonths(plan.lastAddedMonth, 1);
  if (plan.endsMonth !== null && month > plan.endsMonth) return null;
  const day = `${month}-${String(plan.dayOfMonth).padStart(2, "0")}`;
  return `${formatDayMonth(day)} ${month.slice(0, 4)}`;
}
