import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, makeJobProperty, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { ROUTE_MESSAGES } from "./labels";
import { fakeMapsProvider, MAPS_MESSAGES, MapsError, type MapsProvider } from "./maps";
import { saveRouteSettings } from "./settings";
import { cleanRouteTables, isolateProperties, placeAt, routeSettingsInput } from "./test-helpers";
import { getTravelStatus, refreshTravelTimes, UNREACHABLE_SECONDS } from "./travel";
import { setWalkOverride } from "./walk";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];
const T0 = new Date("2099-06-01T08:00:00Z");
const T1 = new Date("2099-06-01T08:10:00Z");
const T2 = new Date("2099-06-01T08:20:00Z");
const T3 = new Date("2099-06-01T08:30:00Z");

/** The base, two properties 25 metres apart (A and B) and one 15 km away (C). */
async function world(tx: Tx, settings: Parameters<typeof routeSettingsInput>[0] = {}) {
  const a = (await makeJobProperty(tx)).propertyId;
  const b = (await makeJobProperty(tx)).propertyId;
  const c = (await makeJobProperty(tx)).propertyId;
  await isolateProperties(tx, [a, b, c]);
  await cleanRouteTables(tx);
  await saveRouteSettings(tx, owner, routeSettingsInput(settings));
  await tx.routeSettings.update({
    where: { id: "singleton" },
    data: { baseLatitude: -26.2, baseLongitude: 28.0, baseLocatedAt: T0 },
  });
  await placeAt(tx, a, -26.2001, 28.0001, T0);
  await placeAt(tx, b, -26.2002, 28.0003, T0);
  await placeAt(tx, c, -26.3, 28.1, T0);
  return { a, b, c };
}

const rowCount = (tx: Tx, mode: "DRIVE" | "WALK") => tx.travelTime.count({ where: { mode } });

describe.skipIf(!dbTestsEnabled)("travel times", () => {
  it("fetches every drive pair and only the walks that could be walkable, and counts the elements", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const result = await refreshTravelTimes(tx, manager, {
        provider: fakeMapsProvider(),
        now: T1,
      });
      expect(result).toEqual({ fetched: 14, remaining: 0, capReached: false });
      expect(await rowCount(tx, "DRIVE")).toBe(12);
      expect(await rowCount(tx, "WALK")).toBe(2);
      // One 4 by 4 rectangle for the drives (16) and one 2 by 2 rectangle for the two walks (4).
      expect(await tx.mapsUsage.findFirst({ where: { kind: "ROUTE_PAIRS" } })).toMatchObject({
        count: 20,
      });
      const line = await tx.auditLog.findFirst({
        where: { action: "route.travel_times_updated" },
        orderBy: { at: "desc" },
      });
      expect(line?.after).toEqual({ pairs: 14, capReached: false });
    });
  });

  it("fetches nothing the second time", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      const again = await refreshTravelTimes(tx, manager, {
        provider: fakeMapsProvider(),
        now: T2,
      });
      expect(again).toEqual({ fetched: 0, remaining: 0, capReached: false });
      expect(await tx.mapsUsage.findFirst({ where: { kind: "ROUTE_PAIRS" } })).toMatchObject({
        count: 20,
      });
    });
  });

  it("fetches again only the pairs of a property whose position changed", async () => {
    await withRollback(async (tx) => {
      const { a } = await world(tx);
      await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      await placeAt(tx, a, -26.2005, 28.0005, T2);
      const result = await refreshTravelTimes(tx, manager, {
        provider: fakeMapsProvider(),
        now: T3,
      });
      // A to and from base, B and C (6 drives) and A to and from B (2 walks).
      expect(result.fetched).toBe(8);
      const untouched = await tx.travelTime.findFirstOrThrow({
        where: { mode: "DRIVE", fromNode: { not: a }, toNode: { not: a } },
      });
      expect(untouched.fetchedAt.getTime()).toBe(T1.getTime());
      const touched = await tx.travelTime.findFirstOrThrow({
        where: { mode: "DRIVE", fromNode: a },
      });
      expect(touched.fetchedAt.getTime()).toBe(T3.getTime());
    });
  });

  it("stops at a limit per press and finishes on the next press", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const first = await refreshTravelTimes(
        tx,
        manager,
        { provider: fakeMapsProvider(), now: T1 },
        { maxElements: 16 },
      );
      expect(first).toEqual({ fetched: 12, remaining: 2, capReached: false });
      const second = await refreshTravelTimes(tx, manager, {
        provider: fakeMapsProvider(),
        now: T2,
      });
      expect(second).toEqual({ fetched: 2, remaining: 0, capReached: false });
    });
  });

  it("stops at a limit of requests per press, keeps what it fetched, and finishes on the next press", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const first = await refreshTravelTimes(
        tx,
        manager,
        { provider: fakeMapsProvider(), now: T1 },
        { maxRequests: 1 },
      );
      // The 4 by 4 drive rectangle is one request; the walks wait.
      expect(first).toEqual({ fetched: 12, remaining: 2, capReached: false });
      const line = await tx.auditLog.findFirst({
        where: { action: "route.travel_times_updated" },
        orderBy: { at: "desc" },
      });
      expect(line?.after).toEqual({ pairs: 12, capReached: false });
      const second = await refreshTravelTimes(tx, manager, {
        provider: fakeMapsProvider(),
        now: T2,
      });
      expect(second).toEqual({ fetched: 2, remaining: 0, capReached: false });
    });
  });

  it("does not fetch past the monthly cap", async () => {
    await withRollback(async (tx) => {
      await world(tx, { pairCapPerMonth: 5 });
      const result = await refreshTravelTimes(tx, manager, {
        provider: fakeMapsProvider(),
        now: T1,
      });
      expect(result).toEqual({ fetched: 0, remaining: 14, capReached: true });
      expect(await tx.travelTime.count()).toBe(0);
    });
  });

  it("saves 'no route' for a pair the service has no answer for, so it is not asked again", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const empty: MapsProvider = { ...fakeMapsProvider(), matrix: async () => [] };
      await refreshTravelTimes(tx, manager, { provider: empty, now: T1 });
      const row = await tx.travelTime.findFirstOrThrow({ where: { mode: "DRIVE" } });
      expect(row.seconds).toBe(UNREACHABLE_SECONDS);
      const again = await refreshTravelTimes(tx, manager, { provider: empty, now: T2 });
      expect(again.fetched).toBe(0);
    });
  });

  it("keeps what was fetched before a failure, and rethrows it", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const flaky: MapsProvider = {
        ...fakeMapsProvider(),
        async matrix(origins, destinations, mode) {
          if (mode === "WALK") throw new MapsError("FAILED", MAPS_MESSAGES.failed);
          return fakeMapsProvider().matrix(origins, destinations, mode);
        },
      };
      await expect(
        refreshTravelTimes(tx, manager, { provider: flaky, now: T1 }),
      ).rejects.toBeInstanceOf(MapsError);
      expect(await rowCount(tx, "DRIVE")).toBe(12);
      expect(await rowCount(tx, "WALK")).toBe(0);
    });
  });

  it("needs the base to be found first, and refuses crew", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      await tx.routeSettings.update({
        where: { id: "singleton" },
        data: { baseLatitude: null, baseLongitude: null, baseLocatedAt: null },
      });
      await expect(
        refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 }),
      ).rejects.toThrow(ROUTE_MESSAGES.noBase);
      await expect(
        refreshTravelTimes(tx, crew, { provider: fakeMapsProvider(), now: T1 }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("reports what is waiting, what is walkable, and this month's use", async () => {
    await withRollback(async (tx) => {
      const { a, c } = await world(tx);
      const before = await getTravelStatus(tx, manager, T1);
      expect(before).toMatchObject({
        baseReady: true,
        locatedCount: 3,
        drivePending: 12,
        walkPending: 2,
        walkablePairs: 0,
        lastFetchedAt: null,
      });
      await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      const after = await getTravelStatus(tx, manager, T1);
      expect(after).toMatchObject({ drivePending: 0, walkPending: 0, walkablePairs: 1 });
      expect(after.lastFetchedAt?.getTime()).toBe(T1.getTime());
      expect(after.usage.routePairs).toBe(20);
      expect(after.caps).toEqual({ geocode: 500, routePairs: 20000 });
      await setWalkOverride(tx, manager, a, c, true);
      expect((await getTravelStatus(tx, manager, T1)).walkablePairs).toBe(2);
      await expect(getTravelStatus(tx, crew, T1)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
