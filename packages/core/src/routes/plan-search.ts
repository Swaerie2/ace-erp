// Looking for a better order, numbering a day, and the size limits. Pure and deterministic.
import { DAY_POSITION_MAX } from "../jobs/schemas";
import { simulateDay, type DayPlan, type PlanInput, type TeamOrder } from "./plan";

export const MAX_PLAN_TEAMS = 6;
export const MAX_PLAN_STOPS_PER_TEAM = 20;
export const MAX_EVALUATIONS = 20_000;
export const MAX_ROUNDS = 200;

export type PlanSizeProblem = "too-many-teams" | "too-many-stops";

/** A day is planned for at most 6 teams and 20 stops per team; a team with no stops does not count. */
export function planSizeProblem(orders: readonly TeamOrder[]): PlanSizeProblem | null {
  const inPlay = orders.filter((order) => order.stopIds.length > 0);
  if (inPlay.length > MAX_PLAN_TEAMS) return "too-many-teams";
  if (inPlay.some((order) => order.stopIds.length > MAX_PLAN_STOPS_PER_TEAM))
    return "too-many-stops";
  return null;
}

/** True when numbering the day (see `numberDay`) would pass the highest position a visit can hold. */
export function positionsTooMany(
  orders: readonly TeamOrder[],
  isJoint: (stopId: string) => boolean,
): boolean {
  return Math.max(0, ...numberDay(orders, isJoint).values()) > DAY_POSITION_MAX;
}

export type Suggestion = {
  current: DayPlan;
  /** The same object as `current` when nothing is strictly better. */
  suggested: DayPlan;
  improved: boolean;
  evaluations: number;
  /** Stopped because the evaluation cap was reached. */
  capped: boolean;
};

type Key = [number, number, number, number];
const keyOf = (plan: DayPlan): Key => [
  plan.infeasible.length,
  plan.finishSec,
  plan.driveSeconds,
  plan.waitSeconds,
];
const better = (a: Key, b: Key): boolean => {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]! < b[i]!) return true;
    if (a[i]! > b[i]!) return false;
  }
  return false;
};

function withList(orders: readonly TeamOrder[], index: number, stopIds: string[]): TeamOrder[] {
  return orders.map((order, i) => (i === index ? { teamId: order.teamId, stopIds } : order));
}

/** Every order one move or one swap of own stops away, never across a joint stop. */
function* neighbours(
  orders: readonly TeamOrder[],
  isJoint: (id: string) => boolean,
): Generator<TeamOrder[]> {
  for (let t = 0; t < orders.length; t += 1) {
    const list = orders[t]!.stopIds;
    const free = (lo: number, hi: number) => !list.slice(lo, hi + 1).some(isJoint);
    for (let i = 0; i < list.length; i += 1) {
      if (isJoint(list[i]!)) continue;
      for (let j = 0; j < list.length; j += 1) {
        if (i === j || !free(Math.min(i, j), Math.max(i, j))) continue;
        const moved = [...list];
        const [item] = moved.splice(i, 1);
        moved.splice(j, 0, item!);
        yield withList(orders, t, moved);
      }
    }
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 2; j < list.length; j += 1) {
        if (!free(i, j)) continue;
        const swapped = [...list];
        [swapped[i], swapped[j]] = [swapped[j]!, swapped[i]!];
        yield withList(orders, t, swapped);
      }
    }
  }
}

/**
 * The current order's plan and the best order found by moving and swapping stops within each team. The
 * suggestion is never worse than the current order and equals it when nothing is strictly better.
 */
export function improveDay(input: PlanInput, orders: readonly TeamOrder[]): Suggestion {
  const isJoint = (id: string) => input.stops.get(id)?.joint === true;
  const current = simulateDay(input, orders);
  let best = current;
  let bestOrders: readonly TeamOrder[] = orders;
  let evaluations = 0;
  let capped = false;
  for (let round = 0; round < MAX_ROUNDS && !capped; round += 1) {
    let roundBest: { plan: DayPlan; orders: TeamOrder[] } | null = null;
    for (const candidate of neighbours(bestOrders, isJoint)) {
      if (evaluations >= MAX_EVALUATIONS) {
        capped = true;
        break;
      }
      evaluations += 1;
      const plan = simulateDay(input, candidate);
      if (better(keyOf(plan), keyOf(roundBest ? roundBest.plan : best)))
        roundBest = { plan, orders: candidate };
    }
    if (!roundBest) break;
    best = roundBest.plan;
    bestOrders = roundBest.orders;
  }
  return { current, suggested: best, improved: best !== current, evaluations, capped };
}

/**
 * The position number for every stop of a day, so all teams sort the day the same way. A joint stop gets one
 * number; each team's own stops are numbered around it (see the 7b plan, ruling 2). A day with no joint stop
 * numbers every team from 1.
 */
export function numberDay(
  orders: readonly TeamOrder[],
  isJoint: (stopId: string) => boolean,
): Map<string, number> {
  const jointOrder: string[] = [];
  for (const order of orders) {
    for (const id of order.stopIds)
      if (isJoint(id) && !jointOrder.includes(id)) jointOrder.push(id);
  }
  // Own stops of each team, by segment (segment k is after the k-th joint stop).
  const segments = orders.map((order) => {
    const bySegment: string[][] = Array.from({ length: jointOrder.length + 1 }, () => []);
    let segment = 0;
    for (const id of order.stopIds) {
      if (isJoint(id)) segment = jointOrder.indexOf(id) + 1;
      else bySegment[segment]!.push(id);
    }
    return bySegment;
  });
  const numbers = new Map<string, number>();
  let start = 0;
  for (let s = 0; s <= jointOrder.length; s += 1) {
    const widest = Math.max(0, ...segments.map((bySegment) => bySegment[s]!.length));
    for (const bySegment of segments) {
      bySegment[s]!.forEach((id, index) => numbers.set(id, start + index + 1));
    }
    if (s < jointOrder.length) {
      start = start + widest + 1;
      numbers.set(jointOrder[s]!, start);
    }
  }
  return numbers;
}
