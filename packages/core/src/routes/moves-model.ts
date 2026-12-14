// The standing-week model for route moves (stage 7c) and the search for moves that improve it. Pure: no database,
// no clock. Two model weeks (a fortnightly cycle) of weekday plans, each simulated with the 7b day planner.
import type { RoundFrequencyValue } from "../jobs/labels";
import { simulateDay, type DayPlan, type PlanInput, type PlanStop, type TeamOrder } from "./plan";
import { numberDay } from "./plan-search";
import {
  allowedTargets,
  cycleWeek,
  isLongCycle,
  MIN_IMPROVEMENT_MINUTES,
  scoreOf,
  targetKey,
  weekdayName,
  WEEKLY_WEIGHT,
  type Target,
  type TeamLoad,
} from "./moves-score";

/** The most day simulations one search may run before it stops and reports `capped`. */
export const MAX_SIMULATIONS = 60_000;

export type ModelRound = {
  id: string;
  propertyId: string;
  teamId: string;
  frequency: RoundFrequencyValue;
  startDate: string;
  dayPosition: number;
  allTeams: boolean;
  bakkieStays: boolean;
  createdAt: string;
  onSiteMinutes: number;
  windowStartMinute: number | null;
  windowEndMinute: number | null;
  allowedWeekdays: readonly string[];
};

export type ModelInput = {
  rounds: readonly ModelRound[];
  teamIds: readonly string[];
  plan: Pick<PlanInput, "dayStartMinute" | "dayLengthMinutes" | "driveSeconds" | "walkSeconds">;
};

type DayMetrics = {
  driveMinutes: number;
  minutes: Map<string, number>;
  gardens: Map<string, number>;
};
type Day = { key: string; rounds: ModelRound[]; plan: DayPlan; metrics: DayMetrics };

export type Model = {
  readonly input: ModelInput;
  readonly rounds: Map<string, ModelRound>;
  /** Keyed `${week}:${weekday}`, week 0 or 1. Only days with at least one round. */
  readonly days: Map<string, Day>;
  /** Long-cycle rounds: no day, only a constant load. */
  readonly extras: ModelRound[];
  /** Real (uncached) day simulations run so far. */
  simulations: number;
  cache: Map<string, DayPlan>;
};

export type MoveEvaluation = {
  roundId: string;
  from: Target;
  to: Target;
  drivingBefore: number;
  drivingAfter: number;
  savedMinutes: number;
  loadsBefore: TeamLoad[];
  loadsAfter: TeamLoad[];
  scoreGain: number;
  newPosition: number | null;
};

type Totals = { driving: number; minutes: Map<string, number>; gardens: Map<string, number> };

const dayKey = (week: number, weekday: string): string => `${week}:${weekday}`;

/** The cycle weeks a round runs in: both for weekly, its own for fortnightly, none for long-cycle. */
function weeksOf(round: ModelRound): number[] {
  if (round.frequency === "WEEKLY") return [0, 1];
  if (round.frequency === "FORTNIGHTLY") return [cycleWeek(round.startDate)];
  return [];
}

/** The model day keys a round is in. */
function daysOf(round: ModelRound): string[] {
  const weekday = weekdayName(round.startDate);
  return weeksOf(round).map((week) => dayKey(week, weekday));
}

function sortRounds(rounds: readonly ModelRound[]): ModelRound[] {
  return [...rounds].sort(
    (a, b) =>
      a.dayPosition - b.dayPosition ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}

/** Every team's list for a day: its own rounds plus every joint round, in the given order. */
function ordersOf(model: Model, rounds: readonly ModelRound[]): TeamOrder[] {
  return model.input.teamIds.map((teamId) => ({
    teamId,
    stopIds: rounds.filter((s) => s.teamId === teamId || s.allTeams).map((s) => s.id),
  }));
}

function stopsOf(rounds: readonly ModelRound[]): Map<string, PlanStop> {
  return new Map(
    rounds.map((round) => [
      round.id,
      {
        id: round.id,
        propertyId: round.propertyId,
        onSiteMinutes: round.onSiteMinutes,
        windowStartMinute: round.windowStartMinute,
        windowEndMinute: round.windowEndMinute,
        joint: round.allTeams,
        bakkieStays: round.bakkieStays,
      },
    ]),
  );
}

/** Simulates a day, cached by its orders (a stop id always means the same stop). */
function simulate(model: Model, rounds: readonly ModelRound[], orders: TeamOrder[]): DayPlan {
  const key = JSON.stringify(orders);
  const cached = model.cache.get(key);
  if (cached) return cached;
  model.simulations += 1;
  const plan = simulateDay({ ...model.input.plan, stops: stopsOf(rounds) }, orders);
  model.cache.set(key, plan);
  return plan;
}

function metricsOf(plan: DayPlan, teamIds: readonly string[]): DayMetrics {
  const minutes = new Map(teamIds.map((id) => [id, 0]));
  const gardens = new Map(teamIds.map((id) => [id, 0]));
  for (const visit of plan.visits) {
    for (const teamId of visit.teamIds) {
      minutes.set(teamId, (minutes.get(teamId) ?? 0) + (visit.endSec - visit.startSec) / 60);
      gardens.set(teamId, (gardens.get(teamId) ?? 0) + 1);
    }
  }
  return { driveMinutes: plan.driveSeconds / 60, minutes, gardens };
}

/**
 * A standing week: half of every model day (two weeks make a cycle) plus the long-cycle constants. `override`
 * replaces (or adds) days by key; `extras` replaces the long-cycle rounds.
 */
function weeklyTotals(
  model: Model,
  override: ReadonlyMap<string, DayMetrics> = new Map(),
  extras: readonly ModelRound[] = model.extras,
): Totals {
  const teamIds = model.input.teamIds;
  const totals: Totals = {
    driving: 0,
    minutes: new Map(teamIds.map((id) => [id, 0])),
    gardens: new Map(teamIds.map((id) => [id, 0])),
  };
  const add = (map: Map<string, number>, teamId: string, value: number) =>
    map.set(teamId, (map.get(teamId) ?? 0) + value);
  const keys = new Set([...model.days.keys(), ...override.keys()]);
  for (const key of keys) {
    const metrics = override.get(key) ?? model.days.get(key)!.metrics;
    totals.driving += 0.5 * metrics.driveMinutes;
    for (const [teamId, value] of metrics.minutes) add(totals.minutes, teamId, 0.5 * value);
    for (const [teamId, value] of metrics.gardens) add(totals.gardens, teamId, 0.5 * value);
  }
  for (const round of extras) {
    const weight = WEEKLY_WEIGHT[round.frequency];
    for (const teamId of round.allTeams ? teamIds : [round.teamId]) {
      add(totals.minutes, teamId, weight * round.onSiteMinutes);
      add(totals.gardens, teamId, weight);
    }
  }
  return totals;
}

const loadsFrom = (totals: Totals, teamIds: readonly string[]): TeamLoad[] =>
  teamIds.map((teamId) => ({
    teamId,
    minutes: totals.minutes.get(teamId) ?? 0,
    gardens: totals.gardens.get(teamId) ?? 0,
  }));

export function buildModel(input: ModelInput): Model {
  const model: Model = {
    input,
    rounds: new Map(input.rounds.map((round) => [round.id, round])),
    days: new Map(),
    extras: input.rounds.filter((round) => isLongCycle(round.frequency)),
    simulations: 0,
    cache: new Map(),
  };
  const byDay = new Map<string, ModelRound[]>();
  for (const round of input.rounds) {
    for (const key of daysOf(round)) byDay.set(key, [...(byDay.get(key) ?? []), round]);
  }
  for (const [key, unsorted] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    const rounds = sortRounds(unsorted);
    const plan = simulate(model, rounds, ordersOf(model, rounds));
    model.days.set(key, { key, rounds, plan, metrics: metricsOf(plan, input.teamIds) });
  }
  return model;
}

export function baselineOf(model: Model): {
  drivingMinutes: number;
  loads: TeamLoad[];
  score: number;
} {
  const totals = weeklyTotals(model);
  const loads = loadsFrom(totals, model.input.teamIds);
  return { drivingMinutes: totals.driving, loads, score: scoreOf(totals.driving, loads) };
}

type PlanKey = [number, number, number, number];
const planKey = (plan: DayPlan): PlanKey => [
  plan.infeasible.length,
  plan.overDay ? 1 : 0,
  plan.driveSeconds,
  plan.finishSec,
];
function lessThan(a: PlanKey, b: PlanKey): boolean {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]! !== b[i]!) return a[i]! < b[i]!;
  }
  return false;
}

/**
 * The best place for `moved` on a model day. `dayRounds` are the rounds already on that day (without `moved`),
 * already sorted. Returns the best insertion's plan and orders, or null when the moved stop cannot be done there.
 */
function bestInsertion(
  model: Model,
  dayRounds: readonly ModelRound[],
  moved: ModelRound,
  targetTeamId: string,
): { plan: DayPlan; orders: TeamOrder[] } | null {
  const base = ordersOf(model, dayRounds);
  const into = (order: TeamOrder) => moved.allTeams || order.teamId === targetTeamId;
  const longest = Math.max(0, ...base.filter(into).map((order) => order.stopIds.length));
  const rounds = [...dayRounds, moved];
  let best: { plan: DayPlan; orders: TeamOrder[] } | null = null;
  for (let k = 0; k <= longest; k += 1) {
    const orders = base.map((order) => {
      if (!into(order)) return order;
      const stopIds = [...order.stopIds];
      stopIds.splice(Math.min(k, stopIds.length), 0, moved.id);
      return { teamId: order.teamId, stopIds };
    });
    const plan = simulate(model, rounds, orders);
    if (!best || lessThan(planKey(plan), planKey(best.plan))) best = { plan, orders };
  }
  if (!best || best.plan.infeasible.some((item) => item.stopId === moved.id)) return null;
  return best;
}

type MovePlan = {
  /** Replacement metrics for every model day the move touches. */
  override: Map<string, DayMetrics>;
  newPosition: number | null;
  /**
   * False when a new day gets more infeasible stops than its baseline, or when a team on it is newly over the
   * length of the day (see `newlyOver`).
   */
  feasible: boolean;
};

/** When each team on a day finishes its last garden, seconds after midnight. */
function teamFinishes(plan: DayPlan): Map<string, number> {
  const finish = new Map<string, number>();
  for (const visit of plan.visits) {
    for (const teamId of visit.teamIds) {
      finish.set(teamId, Math.max(finish.get(teamId) ?? 0, visit.endSec));
    }
  }
  return finish;
}

/**
 * Whether a team finishes its last garden after the end of the day (the day start plus the working day length)
 * in `after` when it did not in `before`, or finishes even later than it already did when it was over before.
 * Judged per team, so a day on which one team is already over cannot hide another team going over.
 */
function newlyOver(model: Model, before: DayPlan | undefined, after: DayPlan): boolean {
  const { dayStartMinute, dayLengthMinutes } = model.input.plan;
  const dayEnd = (dayStartMinute + dayLengthMinutes) * 60;
  const was = before ? teamFinishes(before) : new Map<string, number>();
  for (const [teamId, finish] of teamFinishes(after)) {
    if (finish <= dayEnd) continue;
    const prior = was.get(teamId);
    if (prior === undefined || prior <= dayEnd || finish > prior) return true;
  }
  return false;
}

/** Replans the days a (weekly or fortnightly) round leaves and joins. Null when it cannot be placed. */
function planMove(model: Model, round: ModelRound, to: Target): MovePlan | null {
  const teamIds = model.input.teamIds;
  const fromWeekday = weekdayName(round.startDate);
  const moved: ModelRound = { ...round, teamId: to.teamId };
  const isJoint = (id: string) => model.rounds.get(id)?.allTeams === true;
  const result: MovePlan = { override: new Map(), newPosition: null, feasible: true };
  let numbered = false;
  for (const week of weeksOf(round)) {
    const oldKey = dayKey(week, fromWeekday);
    const newKey = dayKey(week, to.weekday);
    const without = (model.days.get(oldKey)?.rounds ?? []).filter((x) => x.id !== round.id);
    let dayRounds = without;
    if (newKey !== oldKey) {
      const plan = simulate(model, without, ordersOf(model, without));
      result.override.set(oldKey, metricsOf(plan, teamIds));
      dayRounds = model.days.get(newKey)?.rounds ?? [];
    }
    const best = bestInsertion(model, dayRounds, moved, to.teamId);
    if (!best) return null;
    const baseline = model.days.get(newKey)?.plan;
    if (best.plan.infeasible.length > (baseline?.infeasible.length ?? 0)) result.feasible = false;
    if (newlyOver(model, baseline, best.plan)) result.feasible = false;
    result.override.set(newKey, metricsOf(best.plan, teamIds));
    if (!numbered) {
      result.newPosition = numberDay(best.orders, isJoint).get(round.id) ?? null;
      numbered = true;
    }
  }
  return result;
}

function roundOf(model: Model, roundId: string): ModelRound {
  const round = model.rounds.get(roundId);
  if (!round) throw new Error(`Unknown round ${roundId}`);
  return round;
}

/** The weekly effect of moving a round to a team and weekday, or null when the move is infeasible. */
export function evaluateMove(model: Model, roundId: string, to: Target): MoveEvaluation | null {
  const round = roundOf(model, roundId);
  const teamIds = model.input.teamIds;
  const before = baselineOf(model);
  let after: Totals;
  let newPosition: number | null = null;
  if (isLongCycle(round.frequency)) {
    if (to.weekday !== weekdayName(round.startDate)) return null;
    const extras = model.extras.map((x) => (x.id === roundId ? { ...x, teamId: to.teamId } : x));
    after = weeklyTotals(model, new Map(), extras);
  } else {
    const moved = planMove(model, round, to);
    if (!moved || !moved.feasible) return null;
    after = weeklyTotals(model, moved.override);
    newPosition = moved.newPosition;
  }
  const loadsAfter = loadsFrom(after, teamIds);
  return {
    roundId,
    from: { teamId: round.teamId, weekday: weekdayName(round.startDate) },
    to,
    drivingBefore: before.drivingMinutes,
    drivingAfter: after.driving,
    savedMinutes: before.drivingMinutes - after.driving,
    loadsBefore: before.loads,
    loadsAfter,
    scoreGain: before.score - scoreOf(after.driving, loadsAfter),
    newPosition,
  };
}

/**
 * The planner's position number for the round at its new place (the same search as `evaluateMove`), or null
 * when the move is infeasible there (the caller then uses its own fallback).
 */
export function positionIn(model: Model, roundId: string, to: Target): number | null {
  const round = roundOf(model, roundId);
  if (isLongCycle(round.frequency)) return null;
  const moved = planMove(model, round, to);
  return moved && moved.feasible ? moved.newPosition : null;
}

/**
 * The best move per round (at most one each) that improves the score by at least `MIN_IMPROVEMENT_MINUTES`,
 * best first, at most `max`. Rounds with an open move and declined targets are skipped. Stops early, with
 * `capped`, once the model has run `maxSimulations` simulations.
 */
export function findMoves(
  model: Model,
  opts: {
    openRoundIds: ReadonlySet<string>;
    declined: ReadonlySet<string>;
    max: number;
    maxSimulations?: number;
  },
): { moves: MoveEvaluation[]; capped: boolean } {
  const limit = opts.maxSimulations ?? MAX_SIMULATIONS;
  const workingDays = [...new Set([...model.days.keys()].map((key) => key.split(":")[1]!))];
  const rounds = [...model.rounds.values()]
    .filter((round) => !opts.openRoundIds.has(round.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  const found: MoveEvaluation[] = [];
  let capped = false;
  for (const round of rounds) {
    const targets = allowedTargets(round, {
      teamIds: model.input.teamIds,
      workingDays,
      allowedWeekdays: round.allowedWeekdays,
    }).filter((target) => !opts.declined.has(targetKey(round.id, target)));
    let best: MoveEvaluation | null = null;
    for (const target of targets) {
      if (model.simulations >= limit) {
        capped = true;
        break;
      }
      const move = evaluateMove(model, round.id, target);
      if (!move || move.scoreGain < MIN_IMPROVEMENT_MINUTES) continue;
      const tieWins =
        best !== null &&
        move.scoreGain === best.scoreGain &&
        targetKey(round.id, move.to) < targetKey(round.id, best.to);
      if (!best || move.scoreGain > best.scoreGain || tieWins) best = move;
    }
    if (best) found.push(best);
    if (capped) break;
  }
  found.sort(
    (a, b) =>
      b.scoreGain - a.scoreGain ||
      a.roundId.localeCompare(b.roundId) ||
      targetKey(a.roundId, a.to).localeCompare(targetKey(b.roundId, b.to)),
  );
  return { moves: found.slice(0, opts.max), capped };
}
