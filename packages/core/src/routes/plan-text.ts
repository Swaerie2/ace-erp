// A plan in words, and the links for it. Pure.
import { minutesToTime } from "./labels";
import type { DayPlan, PlanLeg } from "./plan";

/** "07:40" for 27600 seconds after midnight. */
export function clockOf(seconds: number): string {
  return minutesToTime(Math.round(seconds / 60));
}

/** The time window of a property in words, or null when it has none. */
export function windowText(start: number | null, end: number | null): string | null {
  if (start !== null && end !== null)
    return `Between ${minutesToTime(start)} and ${minutesToTime(end)}`;
  if (start !== null) return `Not before ${minutesToTime(start)}`;
  if (end !== null) return `Finished by ${minutesToTime(end)}`;
  return null;
}

export type PlanLabels = { stop: (stopId: string) => string; team: (teamId: string) => string };
export type TimelineLine = { atSec: number; text: string };

const minutesOf = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The legs in the order they happen. Walks are recorded when decided, so the list is not always in time order. */
function chronological(legs: readonly PlanLeg[]): PlanLeg[] {
  return legs
    .map((leg, index) => ({ leg, index }))
    .sort((a, b) => a.leg.departSec - b.leg.departSec || a.index - b.index)
    .map(({ leg }) => leg);
}

/** The day as lines in time order. The caller puts `clockOf(atSec)` in front. */
export function timelineLines(
  plan: DayPlan,
  labels: PlanLabels,
  dayStartMinute: number,
): TimelineLine[] {
  const lines: Array<TimelineLine & { rank: number; seq: number }> = [];
  let seq = 0;
  const add = (atSec: number, rank: number, text: string) =>
    lines.push({ atSec, rank, seq: seq++, text });
  const names = (ids: readonly string[]) => joinNames(ids.map((id) => labels.team(id)));

  if (plan.legs.length > 0) add(dayStartMinute * 60, -1, "Everyone leaves the base in the bakkie.");
  for (const leg of plan.legs) {
    const place = leg.stopId === null ? "" : labels.stop(leg.stopId);
    if (leg.kind === "DROP")
      add(leg.arriveSec, 0, `The bakkie drops ${names(leg.teamIds)} at ${place}.`);
    else if (leg.kind === "WALK") {
      add(
        leg.departSec,
        2,
        `${names(leg.teamIds)} walks to ${place}, about ${minutesOf(leg.arriveSec - leg.departSec)} min.`,
      );
    } else if (leg.kind === "COLLECT")
      add(leg.arriveSec, 3, `The bakkie collects ${names(leg.teamIds)} from ${place}.`);
    else add(leg.arriveSec, 4, "The bakkie is back at the base.");
  }
  for (const visit of plan.visits) {
    const wait = visit.startSec - visit.arriveSec;
    const waits = wait > 0 ? `, waits ${minutesOf(wait)} min` : "";
    const verb = visit.teamIds.length === 1 ? "works" : "work";
    add(
      visit.startSec,
      1,
      `${names(visit.teamIds)} ${verb} at ${labels.stop(visit.stopId)} until ${clockOf(visit.endSec)}${waits}.`,
    );
  }
  lines.sort((a, b) => a.atSec - b.atSec || a.rank - b.rank || a.seq - b.seq);
  return lines.map(({ atSec, text }) => ({ atSec, text }));
}

export type StepGuide = { kind: "WALK"; minutes: number } | { kind: "BAKKIE"; atSec: number };

/**
 * How a team gets from the stop it just finished to the next one: on foot, or collected by the bakkie where it
 * is. Null when the plan does not say.
 */
export function guideFor(
  plan: DayPlan,
  teamId: string,
  previousStopId: string,
  nextStopId: string,
): StepGuide | null {
  // Only a step the plan really has: the next stop must follow the previous one in this team's order.
  const order = plan.orders.find((o) => o.teamId === teamId)?.stopIds ?? [];
  const at = order.indexOf(previousStopId);
  if (at < 0 || order[at + 1] !== nextStopId) return null;
  const walk = plan.legs.find(
    (l) => l.kind === "WALK" && l.stopId === nextStopId && l.teamIds.includes(teamId),
  );
  if (walk) return { kind: "WALK", minutes: minutesOf(walk.arriveSec - walk.departSec) };
  const collect = plan.legs.find(
    (l) => l.kind === "COLLECT" && l.stopId === previousStopId && l.teamIds.includes(teamId),
  );
  return collect ? { kind: "BAKKIE", atSec: collect.arriveSec } : null;
}

export function guidanceText(guide: StepGuide): string {
  if (guide.kind === "WALK") {
    return `Walk, about ${guide.minutes} ${guide.minutes === 1 ? "minute" : "minutes"}`;
  }
  return `The bakkie collects you from here, planned about ${clockOf(guide.atSec)}`;
}

/** The stops the bakkie goes to, in order (drops and collections), without immediate repeats. */
export function bakkieStopIds(plan: DayPlan): string[] {
  const ids: string[] = [];
  for (const leg of chronological(plan.legs)) {
    if (
      (leg.kind === "DROP" || leg.kind === "COLLECT") &&
      leg.stopId !== null &&
      ids.at(-1) !== leg.stopId
    ) {
      ids.push(leg.stopId);
    }
  }
  return ids;
}

/** Google Maps allows 9 waypoints in a link. */
export const MAPS_TOUR_MAX_WAYPOINTS = 9;

/** A plain Maps directions link for the bakkie's tour: from the base, past the stops, back to the base. */
export function tourLink(
  baseAddress: string,
  addresses: readonly string[],
): { url: string; shown: number; total: number } {
  const shownStops = addresses.slice(0, MAPS_TOUR_MAX_WAYPOINTS);
  const params = new URLSearchParams({
    api: "1",
    origin: baseAddress,
    destination: baseAddress,
    travelmode: "driving",
  });
  if (shownStops.length > 0) params.set("waypoints", shownStops.join("|"));
  return {
    url: `https://www.google.com/maps/dir/?${params.toString()}`,
    shown: shownStops.length,
    total: addresses.length,
  };
}
