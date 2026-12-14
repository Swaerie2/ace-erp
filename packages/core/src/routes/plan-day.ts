// Planning a day and applying the suggested order. See the 7b plan for the rules.
import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { DAY_POSITION_MAX } from "../jobs/schemas";
import { checked, lockProperties, lockTeams, lockVisits, logJobEvent } from "../jobs/store";
import { fromDateString, isValidDateString } from "../quotes/reference";
import { ROUTE_MESSAGES } from "./labels";
import type { TeamOrder } from "./plan";
import {
  improveDay,
  MAX_PLAN_STOPS_PER_TEAM,
  MAX_PLAN_TEAMS,
  numberDay,
  planSizeProblem,
  positionsTooMany,
  type PlanSizeProblem,
  type Suggestion,
} from "./plan-search";
import { PLAN_STATUSES, readPlanDay, type PlanDay, type PlanStore } from "./plan-load";

export type PlanResult = {
  day: PlanDay;
  suggestion: Suggestion | null;
  problem: PlanSizeProblem | "no-base" | "too-many-positions" | null;
};

async function computePlan(store: PlanStore, date: string, now: Date): Promise<PlanResult> {
  const day = await readPlanDay(store, date, { statuses: PLAN_STATUSES, now });
  if (day.closed) return { day, suggestion: null, problem: null };
  if (!day.baseReady) return { day, suggestion: null, problem: "no-base" };
  const problem = planSizeProblem(day.orders);
  if (problem) return { day, suggestion: null, problem };
  const suggestion = improveDay(day.input, day.orders);
  // Only the suggested order is ever written, and only when it is better than today's.
  const isJoint = (id: string) => day.stops.get(id)?.joint === true;
  if (suggestion.improved && positionsTooMany(suggestion.suggested.orders, isJoint)) {
    return { day, suggestion: null, problem: "too-many-positions" };
  }
  return { day, suggestion, problem: null };
}

/** The day's current order and the suggested one. Reads only; nothing is written. */
export async function planDay(
  store: PlanStore,
  actor: Actor,
  date: string,
  now: Date = new Date(),
): Promise<PlanResult> {
  assertRole(actor, MANAGEMENT);
  if (!isValidDateString(date)) throw new DomainError(ROUTE_MESSAGES.planBadDate);
  return computePlan(store, date, now);
}

export type ApplyStore = PlanStore & Pick<Db, "round" | "visitRound" | "auditLog" | "$executeRaw">;

const applySchema = z.object({
  date: z.string().refine(isValidDateString, ROUTE_MESSAGES.planBadDate),
  orders: z
    .array(
      z.object({
        teamId: z.uuid(ROUTE_MESSAGES.planDayChanged),
        stopIds: z.array(z.uuid(ROUTE_MESSAGES.planDayChanged)).max(MAX_PLAN_STOPS_PER_TEAM),
      }),
    )
    .max(MAX_PLAN_TEAMS),
});
export type ApplyInput = z.input<typeof applySchema>;

/** Orders as a comparable string: teams with stops only, by team id. */
const normal = (orders: readonly TeamOrder[]): string =>
  JSON.stringify(
    orders
      .filter((order) => order.stopIds.length > 0)
      .map((order) => [order.teamId, [...order.stopIds]] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
  );

/**
 * Applies the suggested order of a day: renumbers the planned visits and sets the rounds' standing positions to
 * match. The posted order must still be the plan for the day as it is now, else the day is refused as changed.
 *
 * Run it in a transaction: it takes the property, team, round and visit locks (in that order) and writes rows.
 * It writes positions directly and never goes through `updateRound`, which would rebuild the visits.
 */
export async function applyDayOrder(
  store: ApplyStore,
  actor: Actor,
  input: ApplyInput,
  now: Date = new Date(),
): Promise<{ visits: number; rounds: number }> {
  assertRole(actor, MANAGEMENT);
  const data = checked(applySchema, input);
  const posted = normal(data.orders);

  const check = async () => {
    const result = await computePlan(store, data.date, now);
    if (result.day.closed) throw new DomainError(ROUTE_MESSAGES.planClosed);
    if (!result.suggestion) {
      throw new DomainError(
        result.problem === "no-base"
          ? ROUTE_MESSAGES.noBase
          : result.problem === "too-many-positions"
            ? ROUTE_MESSAGES.planPositions
            : ROUTE_MESSAGES.planTooLarge,
      );
    }
    const { suggested, current } = result.suggestion;
    const isCurrent = posted === normal(current.orders);
    if (!isCurrent && posted !== normal(suggested.orders)) {
      throw new DomainError(ROUTE_MESSAGES.planDayChanged);
    }
    return { ...result, suggestion: result.suggestion, isCurrent };
  };

  const first = await check();
  if (first.isCurrent) return { visits: 0, rounds: 0 };

  // Locks, in the order used everywhere: properties, teams, rounds (by id), visits (by id).
  const visitIds = [...first.day.stops.keys()];
  const propertyIds = [...new Set([...first.day.stops.values()].map((stop) => stop.propertyId))];
  await lockProperties(store, propertyIds);
  await lockTeams(
    store,
    first.day.teams.map((team) => team.id),
  );
  // Only the links made for this very date: a visit moved here by hand from another day keeps its round's own date.
  const roundDate = fromDateString(data.date);
  const links = await store.visitRound.findMany({
    where: { visitId: { in: visitIds }, roundDate, round: { endedAt: null } },
    select: { roundId: true },
  });
  for (const roundId of [...new Set(links.map((link) => link.roundId))].sort()) {
    await store.round.updateMany({ where: { id: roundId }, data: { updatedAt: new Date() } });
  }
  await lockVisits(store, visitIds);

  // The day may have changed while waiting for the locks: plan it again and compare again.
  const held = await check();
  if (held.isCurrent) return { visits: 0, rounds: 0 };

  const isJoint = (id: string) => held.day.stops.get(id)?.joint === true;
  const numbers = numberDay(held.suggestion.suggested.orders, isJoint);
  if (Math.max(0, ...numbers.values()) > DAY_POSITION_MAX) {
    throw new DomainError(ROUTE_MESSAGES.planPositions);
  }

  let visits = 0;
  for (const [id, position] of numbers) {
    const info = held.day.stops.get(id);
    if (!info || info.position === position) continue;
    await store.visit.update({ where: { id }, data: { position }, select: { id: true } });
    visits += 1;
  }
  let rounds = 0;
  const heldLinks = await store.visitRound.findMany({
    where: { visitId: { in: [...numbers.keys()] }, roundDate, round: { endedAt: null } },
    select: { visitId: true, roundId: true, round: { select: { dayPosition: true } } },
  });
  const written = new Set<string>();
  for (const link of heldLinks) {
    const position = numbers.get(link.visitId);
    // Each round is written once, however many of the day's visits link to it.
    if (position === undefined || written.has(link.roundId)) continue;
    written.add(link.roundId);
    if (link.round.dayPosition === position) continue;
    await store.round.update({
      where: { id: link.roundId },
      data: { dayPosition: position },
      select: { id: true },
    });
    rounds += 1;
  }
  await logJobEvent(store, actor, "route.plan_applied", "route_day_plan", data.date, {
    date: data.date,
    visits,
    rounds,
  });
  return { visits, rounds };
}
