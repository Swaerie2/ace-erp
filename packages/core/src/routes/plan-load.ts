// Turns the database rows of one day into the planner's input. No role check here: planDay (plan-day.ts) checks
// the role, and the team's own phone reads its own day through stepGuidance (guide.ts). Not in the barrel.

import type { Db } from "../db";
import type { VisitStatusValue } from "../jobs/labels";
import { fromDateString, todaySA } from "../quotes/reference";
import { haversineMeters, isWalkable, walkSecondsEstimate } from "./geo";
import { BASE_NODE } from "./labels";
import { displayAddress } from "./locations";
import { readLearnedOnSite } from "./on-site";
import type { PlanInput, PlanStop, TeamOrder } from "./plan";
import { windowText } from "./plan-text";
import { readRouteSettings, type RouteSettingsValues } from "./settings";
import { UNREACHABLE_METERS, UNREACHABLE_SECONDS } from "./travel";
import { readWalkOverrides, walkKey } from "./walk";

export type PlanStore = Pick<
  Db,
  "team" | "visit" | "travelTime" | "walkOverride" | "routeSettings" | "$queryRaw"
>;

/** Visits that can be planned. */
export const PLAN_STATUSES: readonly VisitStatusValue[] = ["PLANNED"];
/** Visits that make up a day for the guidance on a team's phone (the whole day as planned in the morning). */
export const GUIDE_STATUSES: readonly VisitStatusValue[] = [
  "PLANNED",
  "IN_PROGRESS",
  "COMPLETED",
  "MISSED",
];

export type PlanStopInfo = {
  id: string;
  propertyId: string;
  label: string;
  customerName: string;
  address: string;
  leadTeamId: string;
  joint: boolean;
  position: number;
  windowText: string | null;
};

export type LeftOut = {
  visitId: string;
  label: string;
  customerName: string;
  reason: "no-location" | "no-travel-times";
};

export type PlanDay = {
  date: string;
  /** Why the day cannot be planned: a day before today, or today once a visit has started. */
  closed: "past" | "started" | null;
  baseReady: boolean;
  baseAddress: string | null;
  settings: RouteSettingsValues;
  teams: { id: string; name: string }[];
  input: PlanInput;
  /** One per team in `teams`; a joint stop is in every team's list. */
  orders: TeamOrder[];
  /** By visit id, only the stops that are in the plan. */
  stops: Map<string, PlanStopInfo>;
  leftOut: LeftOut[];
};

/** No role check: callers check the role (planDay) or are the team's own phone (stepGuidance). */
export async function readPlanDay(
  store: PlanStore,
  date: string,
  opts: { statuses: readonly VisitStatusValue[]; now?: Date },
): Promise<PlanDay> {
  const now = opts.now ?? new Date();
  const today = todaySA(now);
  const dateValue = fromDateString(date);
  const settings = await readRouteSettings(store);

  let closed: PlanDay["closed"] = null;
  if (date < today) closed = "past";
  else if (date === today) {
    const started = await store.visit.count({
      where: {
        date: dateValue,
        OR: [
          { status: { in: ["IN_PROGRESS", "COMPLETED", "MISSED"] } },
          { arrivedAt: { not: null } },
        ],
      },
    });
    if (started > 0) closed = "started";
  }

  const rows = await store.visit.findMany({
    where: { date: dateValue, status: { in: [...opts.statuses] } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      teamId: true,
      propertyId: true,
      position: true,
      property: {
        select: {
          label: true,
          // Every field `displayAddress` reads.
          addressLine1: true,
          addressLine2: true,
          suburb: true,
          city: true,
          postalCode: true,
          latitude: true,
          longitude: true,
          locationStatus: true,
          locatedAt: true,
          windowStartMinute: true,
          windowEndMinute: true,
          customer: { select: { displayName: true } },
        },
      },
      rounds: { select: { round: { select: { allTeams: true, bakkieStays: true } } } },
    },
  });
  const teams = await store.team.findMany({
    where: { OR: [{ archivedAt: null }, { id: { in: [...new Set(rows.map((r) => r.teamId))] } }] },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });

  const baseReady = settings.baseLatitude !== null && settings.baseLongitude !== null;
  const leftOut: LeftOut[] = [];
  const out = (row: (typeof rows)[number], reason: LeftOut["reason"]) =>
    leftOut.push({
      visitId: row.id,
      label: row.property.label,
      customerName: row.property.customer.displayName,
      reason,
    });

  const located = rows.filter((row) => {
    const p = row.property;
    const ok =
      (p.locationStatus === "FOUND" || p.locationStatus === "MANUAL") &&
      p.latitude !== null &&
      p.longitude !== null;
    if (!ok) out(row, "no-location");
    return ok;
  });

  // Travel times: a row is stale when either end's position is newer than it (the base counts as an end).
  const stamp = new Map<string, number>([[BASE_NODE, settings.baseLocatedAt?.getTime() ?? 0]]);
  for (const row of located) stamp.set(row.propertyId, row.property.locatedAt?.getTime() ?? 0);
  const nodes = [...stamp.keys()];
  const driveRows = new Map<string, number>();
  const walkRows = new Map<string, { seconds: number; meters: number }>();
  if (baseReady && nodes.length > 1) {
    const travel = await store.travelTime.findMany({
      where: { fromNode: { in: nodes }, toNode: { in: nodes } },
      select: {
        fromNode: true,
        toNode: true,
        mode: true,
        seconds: true,
        meters: true,
        fetchedAt: true,
      },
    });
    for (const row of travel) {
      const newest = Math.max(stamp.get(row.fromNode) ?? 0, stamp.get(row.toNode) ?? 0);
      if (row.fetchedAt.getTime() < newest) continue;
      const key = `${row.fromNode}>${row.toNode}`;
      if (row.mode === "DRIVE") {
        if (row.seconds < UNREACHABLE_SECONDS) driveRows.set(key, row.seconds);
      } else {
        walkRows.set(key, { seconds: row.seconds, meters: row.meters });
      }
    }
  }
  const included = located.filter((row) => {
    const ok =
      baseReady &&
      driveRows.has(`${BASE_NODE}>${row.propertyId}`) &&
      driveRows.has(`${row.propertyId}>${BASE_NODE}`);
    if (!ok) out(row, "no-travel-times");
    return ok;
  });

  const overrides = await readWalkOverrides(store);
  const learned = await readLearnedOnSite(store);
  const coordinates = new Map(
    included.map((row) => [
      row.propertyId,
      { lat: row.property.latitude!, lng: row.property.longitude! },
    ]),
  );

  const stops = new Map<string, PlanStop>();
  const infos = new Map<string, PlanStopInfo>();
  for (const row of included) {
    const rounds = row.rounds.map((r) => r.round);
    const joint = rounds.some((r) => r.allTeams);
    stops.set(row.id, {
      id: row.id,
      propertyId: row.propertyId,
      onSiteMinutes: learned.get(row.propertyId) ?? settings.defaultOnSiteMinutes,
      windowStartMinute: row.property.windowStartMinute,
      windowEndMinute: row.property.windowEndMinute,
      joint,
      bakkieStays: rounds.some((r) => r.bakkieStays),
    });
    infos.set(row.id, {
      id: row.id,
      propertyId: row.propertyId,
      label: row.property.label,
      customerName: row.property.customer.displayName,
      address: displayAddress(row.property),
      leadTeamId: row.teamId,
      joint,
      position: row.position,
      windowText: windowText(row.property.windowStartMinute, row.property.windowEndMinute),
    });
  }

  const orders: TeamOrder[] = teams.map((team) => ({
    teamId: team.id,
    stopIds: included
      .filter((row) => row.teamId === team.id || infos.get(row.id)!.joint)
      .map((row) => row.id),
  }));

  const input: PlanInput = {
    dayStartMinute: settings.dayStartMinute,
    dayLengthMinutes: settings.dayLengthMinutes,
    stops,
    driveSeconds: (from, to) => (from === to ? 0 : (driveRows.get(`${from}>${to}`) ?? null)),
    walkSeconds: (from, to) => {
      if (from === to) return 0;
      const a = coordinates.get(from);
      const b = coordinates.get(to);
      if (!a || !b) return null;
      const found = walkRows.get(`${from}>${to}`) ?? walkRows.get(`${to}>${from}`);
      const walkMeters = found && found.meters < UNREACHABLE_METERS ? found.meters : null;
      const override = overrides.get(walkKey(from, to)) ?? null;
      if (!isWalkable({ walkMeters, limitMeters: settings.walkLimitMeters, override })) return null;
      return found && found.seconds < UNREACHABLE_SECONDS
        ? found.seconds
        : walkSecondsEstimate(haversineMeters(a, b));
    },
  };

  return {
    date,
    closed,
    baseReady,
    baseAddress: settings.baseAddress,
    settings,
    teams,
    input,
    orders,
    stops: infos,
    leftOut,
  };
}
