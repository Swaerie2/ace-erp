// The line on a team's phone that says how to get to the next stop. The plan is simulated from the day's
// current order each time; nothing is saved. No role check here by design: it is only called from
// `getDayList` (jobs/work.ts) after that has checked who is asking, and it never throws.
import { simulateDay } from "./plan";
import { GUIDE_STATUSES, readPlanDay, type PlanStore } from "./plan-load";
import { guidanceText, guideFor } from "./plan-text";

/**
 * "Walk, about 8 minutes", "The bakkie collects you from here, planned about 10:40", or null when the plan
 * does not say (no base, a stop that is not on the map, or two stops that do not follow each other).
 * Never throws: guidance must never make the phone fail.
 */
export async function stepGuidance(
  store: PlanStore,
  date: string,
  teamId: string,
  previousStopId: string,
  nextStopId: string,
  now: Date = new Date(),
): Promise<string | null> {
  try {
    const day = await readPlanDay(store, date, { statuses: GUIDE_STATUSES, now });
    if (!day.baseReady) return null;
    const guide = guideFor(simulateDay(day.input, day.orders), teamId, previousStopId, nextStopId);
    return guide ? guidanceText(guide) : null;
  } catch {
    return null;
  }
}
