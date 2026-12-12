// The fixed words of the plan page, as pure functions so they can be tested on their own.
import type { DayPlan, InfeasibleReason } from "@ace/core";

export const INFEASIBLE_WORDS: Record<InfeasibleReason, string> = {
  "after-window": "would finish after its time window",
  "no-route": "has no drive time between the places",
  stuck: "could not be fitted in",
};

const minutes = (seconds: number): number => Math.round(seconds / 60);

function difference(deltaSec: number, lower: string, higher: string): string {
  const m = minutes(Math.abs(deltaSec));
  if (m === 0) return "no change";
  return `${m} min ${deltaSec < 0 ? lower : higher}`;
}

/** What the suggested order changes against today's order: finish time, bakkie driving and team waiting. */
export function comparisonLine(current: DayPlan, suggested: DayPlan): string {
  const finish = difference(suggested.finishSec - current.finishSec, "earlier", "later");
  const driving = difference(suggested.driveSeconds - current.driveSeconds, "less", "more");
  const waiting = difference(suggested.waitSeconds - current.waitSeconds, "less", "more");
  return `Finish: ${finish}. Bakkie driving: ${driving}. Team waiting: ${waiting}.`;
}

/** The orders to post when applying: only teams with at least one stop. */
export function ordersToPost(plan: DayPlan): { teamId: string; stopIds: string[] }[] {
  return plan.orders
    .filter((order) => order.stopIds.length > 0)
    .map((order) => ({ teamId: order.teamId, stopIds: [...order.stopIds] }));
}
