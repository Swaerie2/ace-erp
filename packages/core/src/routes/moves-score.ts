// Pure rules and score arithmetic for route moves (stage 7c). No database, no clock. Browser-safe.

import { DomainError } from "../customers/access";
import { WEEKDAYS } from "../customers/schemas";
import type { RoundFrequencyValue } from "../jobs/labels";
import { mondayOf, nextWeekday, weekdayOf } from "../jobs/schedule";
import { addDays, fromDateString } from "../quotes/reference";

/** A move is kept only when the score improves by at least this many minutes a week. */
export const MIN_IMPROVEMENT_MINUTES = 10;
/** Score minutes per minute of spread between the teams' weekly work minutes. */
export const HOURS_SPREAD_WEIGHT = 0.25;
/** Score minutes per garden of spread between the teams' weekly garden counts. */
export const GARDENS_SPREAD_WEIGHT = 5;

/** How much of a standing week one run of a round is worth. */
export const WEEKLY_WEIGHT: Record<RoundFrequencyValue, number> = {
  WEEKLY: 1,
  FORTNIGHTLY: 0.5,
  MONTHLY: 12 / 52,
  QUARTERLY: 4 / 52,
  HALF_YEARLY: 2 / 52,
  YEARLY: 1 / 52,
};

export type TeamLoad = { teamId: string; minutes: number; gardens: number };

export function balancePenalty(loads: readonly TeamLoad[]): number {
  if (loads.length < 2) return 0;
  const minutes = loads.map((l) => l.minutes);
  const gardens = loads.map((l) => l.gardens);
  return (
    HOURS_SPREAD_WEIGHT * (Math.max(...minutes) - Math.min(...minutes)) +
    GARDENS_SPREAD_WEIGHT * (Math.max(...gardens) - Math.min(...gardens))
  );
}

/** The score a plan is judged by: weekly driving minutes plus the balance penalty. Lower is better. */
export const scoreOf = (drivingMinutes: number, loads: readonly TeamLoad[]): number =>
  drivingMinutes + balancePenalty(loads);

export type Target = { teamId: string; weekday: string };

export const weekdayName = (date: string): string => WEEKDAYS[weekdayOf(date)]!;

/** A Monday, so week numbers count from it. */
const REFERENCE_MONDAY = "2001-01-01";

/** 0 or 1: which week of a fortnightly cycle a date is in (weeks run Monday to Sunday). */
export function cycleWeek(date: string): 0 | 1 {
  const days = Math.round(
    (fromDateString(mondayOf(date)).getTime() - fromDateString(REFERENCE_MONDAY).getTime()) /
      86_400_000,
  );
  const weeks = Math.round(days / 7);
  return (((weeks % 2) + 2) % 2) as 0 | 1;
}

/** Monthly or less often: may change team but not weekday. */
export const isLongCycle = (frequency: RoundFrequencyValue): boolean =>
  frequency !== "WEEKLY" && frequency !== "FORTNIGHTLY";

export type TargetRound = {
  id: string;
  teamId: string;
  frequency: RoundFrequencyValue;
  startDate: string;
  allTeams: boolean;
};

/**
 * Every team and weekday the round may be moved to by the hard rules (never the place it is now).
 * `workingDays` are the weekdays on which a running round exists; `allowedWeekdays` is the property's own
 * limit (empty means any day). The round's current weekday is always allowed.
 */
export function allowedTargets(
  round: TargetRound,
  ctx: {
    teamIds: readonly string[];
    workingDays: readonly string[];
    allowedWeekdays: readonly string[];
  },
): Target[] {
  const current = weekdayName(round.startDate);
  const weekdays = isLongCycle(round.frequency)
    ? [current]
    : WEEKDAYS.filter(
        (day) =>
          day === current ||
          (ctx.workingDays.includes(day) &&
            (ctx.allowedWeekdays.length === 0 || ctx.allowedWeekdays.includes(day))),
      );
  const teams = round.allTeams ? [round.teamId] : ctx.teamIds;
  const targets: Target[] = [];
  for (const teamId of teams) {
    for (const weekday of weekdays) {
      if (teamId === round.teamId && weekday === current) continue;
      targets.push({ teamId, weekday });
    }
  }
  return targets;
}

export const targetKey = (roundId: string, target: Target): string =>
  `${roundId}|${target.teamId}|${target.weekday}`;

/**
 * The round's new start date. It changes only when the weekday changes: the first date on the new weekday on or
 * after `effective` and on or after the round's own start date (a round that has not started yet never starts
 * earlier than planned), in the same cycle week for a fortnightly round. A long-cycle round cannot change weekday.
 */
export function newStartDate(
  round: { startDate: string; frequency: RoundFrequencyValue },
  to: { weekday: string },
  effective: string,
): string {
  if (to.weekday === weekdayName(round.startDate)) return round.startDate;
  if (isLongCycle(round.frequency)) throw new DomainError("This round cannot change weekday.");
  const from = effective > round.startDate ? effective : round.startDate;
  let date = nextWeekday(from, to.weekday);
  if (round.frequency === "FORTNIGHTLY" && cycleWeek(date) !== cycleWeek(round.startDate)) {
    date = addDays(date, 7);
  }
  return date;
}
