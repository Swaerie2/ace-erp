// The order of a team's day: which stops come before a visit, and whether they are finished.
import type { JobActor } from "./access";
import type { JobStore } from "./store";

/** A visit linked to a round that every team works together. Use inside a visit `where`. */
export const JOINT_VISIT = { rounds: { some: { round: { allTeams: true } } } } as const;

/** A handed-over phone or a crew sign-in: the people the order of the day binds. */
export function isTeamActor(who: JobActor): boolean {
  return who.kind === "field" || who.actor.role === "CREW";
}

/** A job that is completed or recorded as Not done. */
export function isDone(status: string): boolean {
  return status === "COMPLETED" || status === "MISSED";
}

/**
 * True when a stop before this visit in its team's day (the team's own visits and every joint visit, in the
 * order of the board) is not yet completed or recorded as Not done. Skipped and cancelled visits are not stops.
 */
export async function earlierStopUnfinished(
  store: Pick<JobStore, "visit">,
  visitId: string,
): Promise<boolean> {
  const visit = await store.visit.findUnique({
    where: { id: visitId },
    select: { teamId: true, date: true },
  });
  if (!visit) return false;
  const day = await store.visit.findMany({
    where: {
      date: visit.date,
      status: { notIn: ["CANCELLED", "SKIPPED"] },
      OR: [{ teamId: visit.teamId }, JOINT_VISIT],
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, status: true },
  });
  const at = day.findIndex((stop) => stop.id === visitId);
  return day.slice(0, Math.max(at, 0)).some((stop) => !isDone(stop.status));
}
