// Turns the database rows of one day into the planner's input. No role check here: planDay (plan-day.ts) checks
// the role, and the team's own phone reads its own day through stepGuidance (guide.ts). Not in the barrel.

import type { Db } from "../db";
import type { VisitStatusValue } from "../jobs/labels";
import { fromDateString, todaySA } from "../quotes/reference";
import { displayAddress } from "./locations";
import { readLearnedOnSite } from "./on-site";
import type { PlanInput, PlanStop, TeamOrder } from "./plan";
import { windowText } from "./plan-text";
import { readRouteSettings, type RouteSettingsValues } from "./settings";
import { readTravelInput } from "./travel-input";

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

  const travel = await readTravelInput(
    store,
    settings,
    located.map((row) => ({
      id: row.propertyId,
      latitude: row.property.latitude!,
      longitude: row.property.longitude!,
      locatedAt: row.property.locatedAt,
    })),
  );
  const included = located.filter((row) => {
    const ok = travel.reachable.has(row.propertyId);
    if (!ok) out(row, "no-travel-times");
    return ok;
  });

  const learned = await readLearnedOnSite(store);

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
    driveSeconds: travel.driveSeconds,
    walkSeconds: travel.walkSeconds,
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
