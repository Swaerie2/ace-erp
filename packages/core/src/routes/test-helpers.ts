// Made-up rows for the route tests, written inside the test's rolled-back transaction.

import type { Prisma } from "../generated/prisma/client";
import { makeJobProperty, makeTeam, makeVisit, manager } from "../jobs/test-helpers";
import { toDateString } from "../quotes/reference";
import { weekdayName } from "./moves-score";
import type { RouteSettingsInput } from "./schemas";
import { ROUTE_SETTINGS_ID } from "./settings";

type Tx = Prisma.TransactionClient;

export const routeSettingsInput = (over: Partial<RouteSettingsInput> = {}): RouteSettingsInput => ({
  baseAddress: "1 Made Up Yard, Testville",
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  defaultOnSiteMinutes: 60,
  walkLimitMeters: 1000,
  maxMoveSuggestions: 10,
  geocodeCapPerMonth: 500,
  pairCapPerMonth: 20000,
  ...over,
});

/**
 * Route database tests empty shared tables and archive every other team and property, holding row locks until
 * they roll back. Two of them on different workers deadlock, so each takes this one lock first (it is released
 * when the test's transaction ends). Taking it again in the same transaction does nothing.
 */
export async function lockRouteTests(tx: Tx): Promise<void> {
  await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended('ace-route-db-tests', 0))`;
}

/** Leaves only these properties active, so other rows in the development database cannot change a result. */
export async function isolateProperties(tx: Tx, keep: readonly string[]): Promise<void> {
  await lockRouteTests(tx);
  await tx.property.updateMany({
    where: { id: { notIn: [...keep] }, archivedAt: null },
    data: { archivedAt: new Date() },
  });
}

/** Empties the route tables (inside the test's transaction only). */
export async function cleanRouteTables(tx: Tx): Promise<void> {
  await lockRouteTests(tx);
  await tx.walkOverride.deleteMany({});
  await tx.travelTime.deleteMany({});
  await tx.mapsUsage.deleteMany({});
  await tx.routeSettings.deleteMany({});
}

/** Gives a property a found position. */
export async function placeAt(
  tx: Tx,
  propertyId: string,
  lat: number,
  lng: number,
  locatedAt: Date = new Date("2099-06-01T08:00:00Z"),
): Promise<void> {
  await tx.property.update({
    where: { id: propertyId },
    data: { latitude: lat, longitude: lng, locationStatus: "FOUND", locatedAt },
    select: { id: true },
  });
}

/**
 * Fresh drive times (both ways) between the base and the named properties on a straight road. `positions` is
 * each name's distance from the base in minutes (the base is 0); time is distance x 60 seconds, meters
 * distance x 1000. Names come from `ids` (name to property id). Fetched after the 2099 positions `placeAt` and the
 * base use, so the times count as fresh.
 */
export async function seedTravel(
  tx: Tx,
  ids: Readonly<Record<string, string>>,
  positions: Readonly<Record<string, number>>,
): Promise<void> {
  const at = new Map<string, number>([["base", 0]]);
  for (const [name, id] of Object.entries(ids)) at.set(id, positions[name]!);
  const nodes = [...at.keys()];
  await tx.travelTime.createMany({
    data: nodes.flatMap((from) =>
      nodes
        .filter((to) => to !== from)
        .map((to) => {
          const distance = Math.abs(at.get(from)! - at.get(to)!);
          return {
            fromNode: from,
            toNode: to,
            mode: "DRIVE" as const,
            seconds: distance * 60,
            meters: distance * 1000,
            fetchedAt: new Date("2099-06-10T08:00:00.000Z"),
          };
        }),
    ),
  });
}

export const PLAN_DATE = "2099-06-16";
/** The day before PLAN_DATE, 10:00 in South Africa. */
export const PLAN_NOW = new Date("2099-06-15T08:00:00.000Z");

/**
 * One team and three made-up properties P, Q and R on a straight road (30, 10 and 20 minutes from the base),
 * located, with fresh drive times, a base, and one planned visit each on PLAN_DATE in the given order.
 * Every other team and property in the database is set aside inside the transaction.
 */
export async function makePlanDay(
  tx: Tx,
  order: string[] = ["P", "Q", "R"],
): Promise<{
  teamId: string;
  propertyIds: Record<string, string>;
  visitIds: Record<string, string>;
}> {
  await cleanRouteTables(tx);
  const teamId = await makeTeam(tx);
  await tx.team.updateMany({ where: { id: { not: teamId } }, data: { archivedAt: new Date() } });
  const minutes: Record<string, number> = { P: 30, Q: 10, R: 20 };
  const propertyIds: Record<string, string> = {};
  for (const name of Object.keys(minutes)) {
    const { propertyId } = await makeJobProperty(tx);
    propertyIds[name] = propertyId;
    await placeAt(tx, propertyId, -26.2 - minutes[name]! / 1000, 28.2);
  }
  await isolateProperties(tx, Object.values(propertyIds));
  await tx.routeSettings.create({
    data: {
      id: ROUTE_SETTINGS_ID,
      baseAddress: "1 Made Up Yard",
      baseLatitude: -26.2,
      baseLongitude: 28.2,
      baseLocatedAt: new Date("2099-06-01T08:00:00.000Z"),
    },
  });
  const nameOf = (node: string) => Object.keys(propertyIds).find((k) => propertyIds[k] === node);
  const at = (node: string) => (node === "base" ? 0 : minutes[nameOf(node)!]!);
  const nodes = ["base", ...Object.values(propertyIds)];
  await tx.travelTime.createMany({
    data: nodes.flatMap((from) =>
      nodes
        .filter((to) => to !== from)
        .map((to) => ({
          fromNode: from,
          toNode: to,
          mode: "DRIVE" as const,
          seconds: Math.abs(at(from) - at(to)) * 60,
          meters: 1000,
          fetchedAt: new Date("2099-06-10T08:00:00.000Z"),
        })),
    ),
  });
  const visitIds: Record<string, string> = {};
  for (const [index, name] of order.entries()) {
    visitIds[name] = await makeVisit(tx, {
      propertyId: propertyIds[name]!,
      teamId,
      date: PLAN_DATE,
      status: "PLANNED",
      position: index + 1,
    });
  }
  return { teamId, propertyIds, visitIds };
}

/**
 * A route move for a round, as if suggested now: from the round's own team and weekday, with a snapshot of the
 * round's current "last changed" time. By default it moves the round to Tuesday on the same team.
 */
export async function makeMove(
  tx: Tx,
  over: Partial<Prisma.RouteMoveUncheckedCreateInput> & { roundId: string },
) {
  const round = await tx.round.findUniqueOrThrow({
    where: { id: over.roundId },
    select: { teamId: true, startDate: true, updatedAt: true },
  });
  return tx.routeMove.create({
    data: {
      fromTeamId: round.teamId,
      fromWeekday: weekdayName(toDateString(round.startDate)),
      toTeamId: round.teamId,
      toWeekday: "Tuesday",
      savedMinutes: 10,
      scoreGain: 10,
      teamsBefore: [],
      teamsAfter: [],
      roundUpdatedAt: round.updatedAt,
      createdById: manager.id,
      ...over,
    },
  });
}
