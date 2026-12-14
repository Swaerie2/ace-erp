import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { JOB_MESSAGES } from "../jobs/store";
import { crew, makeJobProperty, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { findLocations, listPlaces, setManualLocation } from "./locations";
import { fakeMapsProvider, MAPS_MESSAGES, MapsError, type MapsProvider } from "./maps";
import { saveRouteSettings } from "./settings";
import { cleanRouteTables, isolateProperties, placeAt, routeSettingsInput } from "./test-helpers";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];
const NOT_FOUND_ADDRESS = "1 ZZ E2E Not Found Road";

async function many(tx: Tx, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) ids.push((await makeJobProperty(tx)).propertyId);
  await isolateProperties(tx, ids);
  await cleanRouteTables(tx);
  return ids;
}

describe.skipIf(!dbTestsEnabled)("places and finding locations", () => {
  it("lists active properties only, with counts, to owner and manager but not crew", async () => {
    await withRollback(async (tx) => {
      const live = await makeJobProperty(tx);
      const archived = await makeJobProperty(tx);
      const archivedCustomer = await makeJobProperty(tx, { status: "ARCHIVED" });
      const anonymised = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: archived.propertyId },
        data: { archivedAt: new Date() },
      });
      await tx.customer.update({
        where: { id: anonymised.customerId },
        data: { anonymisedAt: new Date() },
      });
      await isolateProperties(tx, [
        live.propertyId,
        archived.propertyId,
        archivedCustomer.propertyId,
        anonymised.propertyId,
      ]);
      const { places, counts } = await listPlaces(tx, manager);
      expect(places.map((p) => p.id)).toEqual([live.propertyId]);
      expect(counts).toEqual({ NONE: 1, FOUND: 0, NOT_FOUND: 0, MANUAL: 0 });
      expect(places[0]).toMatchObject({ locationStatus: "NONE", restrictions: null });
      await expect(listPlaces(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
      expect((await listPlaces(tx, owner)).places).toHaveLength(1);
    });
  });

  it("finds positions, counts each lookup, and writes an audit line without addresses", async () => {
    await withRollback(async (tx) => {
      const ids = await many(tx, 3);
      const result = await findLocations(tx, manager, { provider: fakeMapsProvider() });
      expect(result).toEqual({ found: 3, notFound: 0, remaining: 0, capReached: false });
      const rows = await tx.property.findMany({ where: { id: { in: ids } } });
      for (const row of rows) {
        expect(row.locationStatus).toBe("FOUND");
        expect(row.latitude).not.toBeNull();
        expect(row.locatedAt).not.toBeNull();
      }
      expect(await tx.mapsUsage.findFirst({ where: { kind: "GEOCODE" } })).toMatchObject({
        count: 3,
      });
      const line = await tx.auditLog.findFirst({
        where: { action: "route.locations_found" },
        orderBy: { at: "desc" },
      });
      expect(line?.after).toEqual({ found: 3, notFound: 0, capReached: false });
    });
  });

  it("marks an address the service cannot find, and only looks again when asked to retry", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      await tx.property.update({ where: { id: id! }, data: { addressLine1: NOT_FOUND_ADDRESS } });
      const first = await findLocations(tx, manager, { provider: fakeMapsProvider() });
      expect(first).toMatchObject({ found: 0, notFound: 1 });
      expect((await tx.property.findUniqueOrThrow({ where: { id: id! } })).locationStatus).toBe(
        "NOT_FOUND",
      );
      const second = await findLocations(tx, manager, { provider: fakeMapsProvider() });
      expect(second).toMatchObject({ found: 0, notFound: 0 });
      const retry = await findLocations(
        tx,
        manager,
        { provider: fakeMapsProvider() },
        { retryNotFound: true },
      );
      expect(retry).toMatchObject({ found: 0, notFound: 1 });
    });
  });

  it("does at most one batch per press and says how many are left", async () => {
    await withRollback(async (tx) => {
      await many(tx, 3);
      const first = await findLocations(
        tx,
        manager,
        { provider: fakeMapsProvider() },
        { limit: 2 },
      );
      expect(first).toEqual({ found: 2, notFound: 0, remaining: 1, capReached: false });
      const second = await findLocations(
        tx,
        manager,
        { provider: fakeMapsProvider() },
        { limit: 2 },
      );
      expect(second).toEqual({ found: 1, notFound: 0, remaining: 0, capReached: false });
    });
  });

  it("stops at the monthly cap and says so", async () => {
    await withRollback(async (tx) => {
      await many(tx, 3);
      await saveRouteSettings(tx, owner, routeSettingsInput({ geocodeCapPerMonth: 2 }));
      const result = await findLocations(tx, manager, { provider: fakeMapsProvider() });
      expect(result).toEqual({ found: 2, notFound: 0, remaining: 1, capReached: true });
    });
  });

  it("keeps what was found before the map service failed, and rethrows the failure", async () => {
    await withRollback(async (tx) => {
      const ids = await many(tx, 3);
      let calls = 0;
      const flaky: MapsProvider = {
        ...fakeMapsProvider(),
        async geocode(address) {
          calls += 1;
          if (calls === 2) throw new MapsError("FAILED", MAPS_MESSAGES.failed);
          return fakeMapsProvider().geocode(address);
        },
      };
      await expect(findLocations(tx, manager, { provider: flaky })).rejects.toBeInstanceOf(
        MapsError,
      );
      const rows = await tx.property.findMany({ where: { id: { in: ids } } });
      expect(rows.filter((r) => r.locationStatus === "FOUND")).toHaveLength(1);
    });
  });

  it("does not save a position for an address that was changed while it was being looked up", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      const racing: MapsProvider = {
        ...fakeMapsProvider(),
        async geocode(address) {
          await tx.property.update({
            where: { id: id! },
            data: { addressLine1: "99 Changed Street" },
          });
          return fakeMapsProvider().geocode(address);
        },
      };
      const result = await findLocations(tx, manager, { provider: racing });
      expect(result).toMatchObject({ found: 0, notFound: 0 });
      expect((await tx.property.findUniqueOrThrow({ where: { id: id! } })).locationStatus).toBe(
        "NONE",
      );
    });
  });

  it("finds one property again on request, but a failed search never wipes a hand-placed position", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      await setManualLocation(tx, manager, id!, "-26.2041, 28.0473");
      await tx.property.update({ where: { id: id! }, data: { addressLine1: NOT_FOUND_ADDRESS } });
      // The address changed in the database directly (no reset), so the position is still there.
      const result = await findLocations(
        tx,
        manager,
        { provider: fakeMapsProvider() },
        { propertyId: id! },
      );
      expect(result).toMatchObject({ found: 0, notFound: 1 });
      const row = await tx.property.findUniqueOrThrow({ where: { id: id! } });
      expect(row).toMatchObject({ locationStatus: "MANUAL", latitude: -26.2041 });
      await tx.property.update({ where: { id: id! }, data: { addressLine1: "12 Made Up Street" } });
      const again = await findLocations(
        tx,
        manager,
        { provider: fakeMapsProvider() },
        { propertyId: id! },
      );
      expect(again.found).toBe(1);
      expect((await tx.property.findUniqueOrThrow({ where: { id: id! } })).locationStatus).toBe(
        "FOUND",
      );
    });
  });

  it("keeps a position placed by hand while a find-again lookup was in flight", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      const racing: MapsProvider = {
        ...fakeMapsProvider(),
        async geocode(address) {
          await setManualLocation(tx, manager, id!, "-26.3, 28.1");
          return fakeMapsProvider().geocode(address);
        },
      };
      const result = await findLocations(tx, manager, { provider: racing }, { propertyId: id! });
      expect(result).toMatchObject({ found: 0, notFound: 0 });
      expect(await tx.property.findUniqueOrThrow({ where: { id: id! } })).toMatchObject({
        locationStatus: "MANUAL",
        latitude: -26.3,
        longitude: 28.1,
      });
    });
  });

  it("serves properties with no position first on a retry, then the not-found ones tried longest ago", async () => {
    await withRollback(async (tx) => {
      const ids = await many(tx, 5);
      const [newest, second, third, oldest, fresh] = ids as [
        string,
        string,
        string,
        string,
        string,
      ];
      const stamps = [
        [newest, "2020-01-04T08:00:00Z"],
        [second, "2020-01-03T08:00:00Z"],
        [third, "2020-01-02T08:00:00Z"],
        [oldest, "2020-01-01T08:00:00Z"],
      ] as const;
      for (const [propertyId, at] of stamps) {
        await tx.property.update({
          where: { id: propertyId },
          data: {
            addressLine1: NOT_FOUND_ADDRESS,
            locationStatus: "NOT_FOUND",
            locatedAt: new Date(at),
          },
        });
      }
      const now = new Date("2026-03-10T08:00:00Z");
      const provider = fakeMapsProvider();
      const first = await findLocations(
        tx,
        manager,
        { provider, now },
        { retryNotFound: true, limit: 2 },
      );
      expect(first).toEqual({ found: 1, notFound: 1, remaining: 0, capReached: false });
      const afterFirst = await tx.property.findMany({ where: { id: { in: ids } } });
      const byId = new Map(afterFirst.map((r) => [r.id, r]));
      expect(byId.get(fresh)!.locationStatus).toBe("FOUND");
      expect(byId.get(oldest)!.locatedAt).toEqual(now);

      const later = new Date("2026-03-10T09:00:00Z");
      const second2 = await findLocations(
        tx,
        manager,
        { provider, now: later },
        { retryNotFound: true, limit: 2 },
      );
      expect(second2).toEqual({ found: 0, notFound: 2, remaining: 0, capReached: false });
      const afterSecond = await tx.property.findMany({ where: { id: { in: ids } } });
      const at = new Map(afterSecond.map((r) => [r.id, r.locatedAt]));
      expect(at.get(third)).toEqual(later);
      expect(at.get(second)).toEqual(later);
      expect(at.get(newest)).toEqual(new Date("2020-01-04T08:00:00Z"));
      expect(at.get(oldest)).toEqual(now);
    });
  });

  it("refuses crew, and a property that is archived", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      await expect(
        findLocations(tx, crew, { provider: fakeMapsProvider() }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      await tx.property.update({ where: { id: id! }, data: { archivedAt: new Date() } });
      await expect(
        findLocations(tx, manager, { provider: fakeMapsProvider() }, { propertyId: id! }),
      ).rejects.toThrow(JOB_MESSAGES.propertyNotFound);
    });
  });

  it("places a property by hand from coordinates or a full link, and refuses anything else", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      await setManualLocation(
        tx,
        manager,
        id!,
        "https://www.google.com/maps/@-26.2041,28.0473,15z",
      );
      expect(await tx.property.findUniqueOrThrow({ where: { id: id! } })).toMatchObject({
        locationStatus: "MANUAL",
        latitude: -26.2041,
        longitude: 28.0473,
      });
      await expect(setManualLocation(tx, manager, id!, "not a place")).rejects.toThrow(
        MAPS_MESSAGES.coordinates,
      );
      await expect(setManualLocation(tx, crew, id!, "-26.2, 28.0")).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await tx.property.update({ where: { id: id! }, data: { archivedAt: new Date() } });
      await expect(setManualLocation(tx, manager, id!, "-26.2, 28.0")).rejects.toBeInstanceOf(
        DomainError,
      );
    });
  });

  it("keeps the position time when Find again gives back the same position, and sets it when the position moved", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      const T1 = new Date("2099-06-01T08:00:00Z");
      const T2 = new Date("2099-06-01T09:00:00Z");
      const T3 = new Date("2099-06-01T10:00:00Z");
      await findLocations(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      const first = await tx.property.findUniqueOrThrow({ where: { id: id! } });
      expect(first.locatedAt).toEqual(T1);
      // Same address, same answer: nothing moved, so nothing downstream goes stale.
      const again = await findLocations(
        tx,
        manager,
        { provider: fakeMapsProvider(), now: T2 },
        { propertyId: id },
      );
      expect(again.found).toBe(1);
      const second = await tx.property.findUniqueOrThrow({ where: { id: id! } });
      expect(second).toMatchObject({
        locationStatus: "FOUND",
        latitude: first.latitude,
        longitude: first.longitude,
      });
      expect(second.locatedAt).toEqual(T1);
      // The stored position is somewhere else: Find again moves it and stamps the time.
      await placeAt(tx, id!, -26.0, 28.0, T1);
      await findLocations(
        tx,
        manager,
        { provider: fakeMapsProvider(), now: T3 },
        { propertyId: id },
      );
      const third = await tx.property.findUniqueOrThrow({ where: { id: id! } });
      expect(third.latitude).toBe(first.latitude);
      expect(third.locatedAt).toEqual(T3);
    });
  });

  it("stamps the position time when it is written, not when the press began", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      const reads = [
        new Date("2099-06-01T08:00:00Z"),
        new Date("2099-06-01T08:00:30Z"),
        new Date("2099-06-01T08:01:00Z"),
      ];
      let next = 0;
      const clock = () => reads[Math.min(next++, reads.length - 1)]!;
      await findLocations(tx, manager, { provider: fakeMapsProvider(), now: clock });
      const row = await tx.property.findUniqueOrThrow({ where: { id: id! } });
      // The first read is the start of the press (the month for the count); the position time is a later read.
      expect(row.locatedAt!.getTime()).toBeGreaterThan(reads[0]!.getTime());
      const byHand = new Date("2099-06-01T11:00:00Z");
      await setManualLocation(tx, manager, id!, "-26.2, 28.0", () => byHand);
      expect((await tx.property.findUniqueOrThrow({ where: { id: id! } })).locatedAt).toEqual(
        byHand,
      );
    });
  });
});
