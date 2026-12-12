// The day planner's simulation. Pure: no database, no clock, no randomness (the same input always gives the same
// plan). One bakkie carries every team; see the rules in the 7b plan and the spec.
import { BASE_NODE } from "./labels";

/** Seconds used for a drive that has no route, so the plan looks bad and is also reported. */
export const NO_ROUTE_SECONDS = 86_400;

export type PlanStop = {
  /** The visit id. */
  id: string;
  /** The place (a property id). */
  propertyId: string;
  onSiteMinutes: number;
  windowStartMinute: number | null;
  windowEndMinute: number | null;
  /** Every team works it together. */
  joint: boolean;
  /** The bakkie stays on site for the whole visit. */
  bakkieStays: boolean;
};

export type PlanInput = {
  dayStartMinute: number;
  dayLengthMinutes: number;
  stops: ReadonlyMap<string, PlanStop>;
  /** Seconds by bakkie between "base" or a property id and another, or null when there is no route. */
  driveSeconds: (from: string, to: string) => number | null;
  /** Seconds on foot between two property ids when the pair counts as walkable, else null. */
  walkSeconds: (from: string, to: string) => number | null;
};

/** One team's stops in order. A joint stop appears in the list of every team that works it. */
export type TeamOrder = { teamId: string; stopIds: readonly string[] };

export type PlanLegKind = "DROP" | "COLLECT" | "WALK" | "RETURN";

export type PlanLeg = {
  kind: PlanLegKind;
  teamIds: string[];
  /** DROP and WALK: the stop reached. COLLECT: the stop the teams are collected from. RETURN: null. */
  stopId: string | null;
  fromNode: string;
  toNode: string;
  departSec: number;
  /** For COLLECT this is the moment the teams get in. */
  arriveSec: number;
  /** Bakkie driving in this leg; 0 for a walk. */
  driveSeconds: number;
};

export type PlanVisit = {
  stopId: string;
  teamIds: string[];
  arriveSec: number;
  startSec: number;
  endSec: number;
};

export type InfeasibleReason = "after-window" | "no-route" | "stuck";
export type Infeasible = { stopId: string; reason: InfeasibleReason };

export type DayPlan = {
  orders: TeamOrder[];
  legs: PlanLeg[];
  visits: PlanVisit[];
  /** The bakkie back at the base, seconds after midnight. */
  finishSec: number;
  /** Total bakkie driving, seconds. */
  driveSeconds: number;
  /** Total team waiting, seconds. */
  waitSeconds: number;
  infeasible: Infeasible[];
  /** Finished later than the day start plus the working day length. */
  overDay: boolean;
};

type Team = {
  id: string;
  list: readonly string[];
  /** Index of the next stop in `list`. */
  next: number;
  mode: "ABOARD" | "WAITING" | "AT_JOINT";
  /** Where a WAITING or AT_JOINT team stands. */
  node: string;
  /** The stop it stands at (WAITING and AT_JOINT only). */
  stopId: string | null;
  /** WAITING: when it finished and needs the bakkie. AT_JOINT: when it arrived. */
  readyAt: number;
};

type Candidate = {
  kind: "DROP" | "COLLECT";
  /** The moment the action completes: arrival at the stop, or the teams getting in. */
  atSec: number;
  driveSeconds: number;
  /** The drive has no route; flagged against `stopId` only when this candidate is applied. */
  noRoute: boolean;
  node: string;
  stopId: string;
  teams: Team[];
  /** A drop that keeps the bakkie on site (not joint). */
  stays: boolean;
  rank: number;
};

/** Simulates one day for the given order of every team's stops. */
export function simulateDay(input: PlanInput, orders: readonly TeamOrder[]): DayPlan {
  const dayStart = input.dayStartMinute * 60;
  const legs: PlanLeg[] = [];
  const visits: PlanVisit[] = [];
  const infeasible: Infeasible[] = [];
  const flagged = new Set<string>();
  let driveTotal = 0;
  let waitTotal = 0;

  const flag = (stopId: string, reason: InfeasibleReason): void => {
    const key = `${stopId}:${reason}`;
    if (flagged.has(key)) return;
    flagged.add(key);
    infeasible.push({ stopId, reason });
  };

  const stopOf = (id: string): PlanStop => {
    const found = input.stops.get(id);
    if (!found) throw new Error(`Unknown stop ${id}`);
    return found;
  };

  /** Side-effect free: a missing route is reported by the caller, and only when that drive is actually taken. */
  const drive = (from: string, to: string): { seconds: number; noRoute: boolean } => {
    if (from === to) return { seconds: 0, noRoute: false };
    const seconds = input.driveSeconds(from, to);
    if (seconds === null) return { seconds: NO_ROUTE_SECONDS, noRoute: true };
    return { seconds, noRoute: false };
  };

  const teams: Team[] = orders
    .filter((order) => order.stopIds.length > 0)
    .map((order) => ({
      id: order.teamId,
      list: order.stopIds,
      next: 0,
      mode: "ABOARD" as const,
      node: BASE_NODE,
      stopId: null,
      readyAt: dayStart,
    }));
  const bakkie: { node: string; stopId: string | null; free: number } = {
    node: BASE_NODE,
    stopId: null,
    free: dayStart,
  };

  /** A team works a stop that is not joint; returns when it is finished. */
  const work = (team: Team, stop: PlanStop, arrive: number): number => {
    const opens = stop.windowStartMinute === null ? 0 : stop.windowStartMinute * 60;
    const start = Math.max(arrive, opens);
    waitTotal += start - arrive;
    const end = start + stop.onSiteMinutes * 60;
    if (stop.windowEndMinute !== null && end > stop.windowEndMinute * 60)
      flag(stop.id, "after-window");
    visits.push({
      stopId: stop.id,
      teamIds: [team.id],
      arriveSec: arrive,
      startSec: start,
      endSec: end,
    });
    return end;
  };

  /**
   * A team has finished a job (or arrived) at `node` at `doneAt`: it walks on while its next stops are walkable,
   * and otherwise waits for the bakkie. A walk that reaches a joint stop leaves the team at it.
   */
  const runFrom = (team: Team, node: string, stopId: string, doneAt: number): void => {
    let at = node;
    let atStop = stopId;
    let done = doneAt;
    for (;;) {
      if (team.next >= team.list.length) break;
      const stop = stopOf(team.list[team.next]!);
      const walk = at === stop.propertyId ? 0 : input.walkSeconds(at, stop.propertyId);
      if (walk === null) break;
      if (walk > 0) {
        legs.push({
          kind: "WALK",
          teamIds: [team.id],
          stopId: stop.id,
          fromNode: at,
          toNode: stop.propertyId,
          departSec: done,
          arriveSec: done + walk,
          driveSeconds: 0,
        });
      }
      const arrive = done + walk;
      if (stop.joint) {
        team.mode = "AT_JOINT";
        team.node = stop.propertyId;
        team.stopId = stop.id;
        team.readyAt = arrive;
        return;
      }
      done = work(team, stop, arrive);
      team.next += 1;
      at = stop.propertyId;
      atStop = stop.id;
    }
    team.mode = "WAITING";
    team.node = at;
    team.stopId = atStop;
    team.readyAt = done;
  };

  const runJoint = (stopId: string, participants: Team[]): void => {
    const stop = stopOf(stopId);
    const arrived = Math.max(...participants.map((t) => t.readyAt));
    const opens = stop.windowStartMinute === null ? 0 : stop.windowStartMinute * 60;
    const start = Math.max(arrived, opens);
    for (const team of participants) waitTotal += start - team.readyAt;
    const end = start + stop.onSiteMinutes * 60;
    if (stop.windowEndMinute !== null && end > stop.windowEndMinute * 60)
      flag(stop.id, "after-window");
    visits.push({
      stopId,
      teamIds: participants.map((t) => t.id),
      arriveSec: arrived,
      startSec: start,
      endSec: end,
    });
    // Nothing else moves while the joint stop is on.
    bakkie.free = Math.max(bakkie.free, end);
    for (const team of participants) {
      team.next += 1;
      runFrom(team, stop.propertyId, stop.id, end);
    }
  };

  const settleJoints = (): void => {
    let progressed = true;
    while (progressed) {
      progressed = false;
      const heading = new Set(
        teams.filter((t) => t.mode === "AT_JOINT").map((t) => t.list[t.next]!),
      );
      for (const stopId of heading) {
        const participants = teams.filter((t) => t.list.includes(stopId));
        const ready = participants.every((t) => t.mode === "AT_JOINT" && t.list[t.next] === stopId);
        if (!ready) continue;
        runJoint(stopId, participants);
        progressed = true;
        break;
      }
    }
  };

  const candidates = (): Candidate[] => {
    const list: Candidate[] = [];
    const drops = new Map<string, Team[]>();
    for (const team of teams) {
      if (team.mode !== "ABOARD" || team.next >= team.list.length) continue;
      const id = team.list[team.next]!;
      drops.set(id, [...(drops.get(id) ?? []), team]);
    }
    for (const [stopId, group] of drops) {
      const stop = stopOf(stopId);
      const { seconds, noRoute } = drive(bakkie.node, stop.propertyId);
      list.push({
        kind: "DROP",
        atSec: bakkie.free + seconds,
        driveSeconds: seconds,
        noRoute,
        node: stop.propertyId,
        stopId,
        teams: group,
        stays: stop.bakkieStays && !stop.joint,
        rank: teams.indexOf(group[0]!),
      });
    }
    const waiting = new Map<string, Team[]>();
    for (const team of teams) {
      if (team.mode === "WAITING")
        waiting.set(team.node, [...(waiting.get(team.node) ?? []), team]);
    }
    for (const [node, group] of waiting) {
      const first = group.reduce((a, b) => (b.readyAt < a.readyAt ? b : a));
      const { seconds, noRoute } = drive(bakkie.node, node);
      const pickup = Math.max(bakkie.free + seconds, first.readyAt);
      list.push({
        kind: "COLLECT",
        atSec: pickup,
        driveSeconds: seconds,
        noRoute,
        node,
        stopId: first.stopId!,
        teams: group.filter((t) => t.readyAt <= pickup),
        stays: false,
        rank: teams.indexOf(first),
      });
    }
    return list;
  };

  const choose = (list: Candidate[]): Candidate | null => {
    const freeDrops = list.some((c) => c.kind === "DROP" && !c.stays);
    const pool = freeDrops ? list.filter((c) => !(c.kind === "DROP" && c.stays)) : list;
    const kindRank = (c: Candidate) => (c.kind === "DROP" ? 0 : 1);
    const sorted = [...pool].sort(
      (a, b) => a.atSec - b.atSec || kindRank(a) - kindRank(b) || a.rank - b.rank,
    );
    return sorted[0] ?? null;
  };

  const apply = (pick: Candidate): void => {
    if (pick.noRoute) flag(pick.stopId, "no-route");
    if (pick.kind === "DROP") {
      legs.push({
        kind: "DROP",
        teamIds: pick.teams.map((t) => t.id),
        stopId: pick.stopId,
        fromNode: bakkie.node,
        toNode: pick.node,
        departSec: bakkie.free,
        arriveSec: pick.atSec,
        driveSeconds: pick.driveSeconds,
      });
      driveTotal += pick.driveSeconds;
      bakkie.node = pick.node;
      bakkie.stopId = pick.stopId;
      bakkie.free = pick.atSec;
      const stop = stopOf(pick.stopId);
      let stayUntil = pick.atSec;
      for (const team of pick.teams) {
        if (stop.joint) {
          team.mode = "AT_JOINT";
          team.node = pick.node;
          team.stopId = pick.stopId;
          team.readyAt = pick.atSec;
        } else {
          const end = work(team, stop, pick.atSec);
          stayUntil = Math.max(stayUntil, end);
          team.next += 1;
          runFrom(team, pick.node, pick.stopId, end);
        }
      }
      if (stop.bakkieStays && !stop.joint) bakkie.free = Math.max(bakkie.free, stayUntil);
      return;
    }
    legs.push({
      kind: "COLLECT",
      teamIds: pick.teams.map((t) => t.id),
      stopId: pick.stopId,
      fromNode: bakkie.node,
      toNode: pick.node,
      departSec: bakkie.free,
      arriveSec: pick.atSec,
      driveSeconds: pick.driveSeconds,
    });
    driveTotal += pick.driveSeconds;
    bakkie.node = pick.node;
    bakkie.stopId = pick.stopId;
    bakkie.free = pick.atSec;
    for (const team of pick.teams) {
      waitTotal += pick.atSec - team.readyAt;
      team.mode = "ABOARD";
    }
  };

  let stuck = false;
  for (let guard = 0; ; guard += 1) {
    settleJoints();
    const open = teams.some((t) => t.mode !== "ABOARD" || t.next < t.list.length);
    if (!open) break;
    const pick = guard > 5_000 ? null : choose(candidates());
    if (!pick) {
      const blocked = teams.find((t) => t.mode !== "ABOARD" || t.next < t.list.length)!;
      flag(blocked.list[Math.min(blocked.next, blocked.list.length - 1)]!, "stuck");
      stuck = true;
      break;
    }
    apply(pick);
  }

  let finish = bakkie.free;
  if (!stuck && teams.length > 0) {
    const { seconds: home, noRoute } = drive(bakkie.node, BASE_NODE);
    if (noRoute) flag(bakkie.stopId ?? teams[0]!.list[0]!, "no-route");
    legs.push({
      kind: "RETURN",
      teamIds: teams.map((t) => t.id),
      stopId: null,
      fromNode: bakkie.node,
      toNode: BASE_NODE,
      departSec: bakkie.free,
      arriveSec: bakkie.free + home,
      driveSeconds: home,
    });
    driveTotal += home;
    finish = bakkie.free + home;
  }

  return {
    orders: orders.map((order) => ({ teamId: order.teamId, stopIds: [...order.stopIds] })),
    legs,
    visits,
    finishSec: finish,
    driveSeconds: driveTotal,
    waitSeconds: waitTotal,
    infeasible,
    overDay: finish - dayStart > input.dayLengthMinutes * 60,
  };
}
