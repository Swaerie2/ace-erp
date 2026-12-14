import { describe, expect, it } from "vitest";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { lockRouteTests } from "./test-helpers";
import { getUsage, reserveLookups } from "./usage";

const JUNE = new Date("2099-06-15T10:00:00Z");
const JULY = new Date("2099-07-15T10:00:00Z");

describe.skipIf(!dbTestsEnabled)("monthly lookup cap", () => {
  it("counts lookups up to the cap and refuses the one that would pass it", async () => {
    await withRollback(async (tx) => {
      await lockRouteTests(tx);
      await tx.mapsUsage.deleteMany({});
      expect(await reserveLookups(tx, "GEOCODE", 3, 5, JUNE)).toBe(true);
      expect(await reserveLookups(tx, "GEOCODE", 2, 5, JUNE)).toBe(true);
      expect(await reserveLookups(tx, "GEOCODE", 1, 5, JUNE)).toBe(false);
      expect((await getUsage(tx, JUNE)).geocode).toBe(5);
    });
  });

  it("refuses a first request that is already over the cap, and writes nothing", async () => {
    await withRollback(async (tx) => {
      await lockRouteTests(tx);
      await tx.mapsUsage.deleteMany({});
      expect(await reserveLookups(tx, "ROUTE_PAIRS", 10, 5, JUNE)).toBe(false);
      expect(await reserveLookups(tx, "GEOCODE", 1, 0, JUNE)).toBe(false);
      expect(await tx.mapsUsage.count()).toBe(0);
    });
  });

  it("counts each month and each kind separately", async () => {
    await withRollback(async (tx) => {
      await lockRouteTests(tx);
      await tx.mapsUsage.deleteMany({});
      expect(await reserveLookups(tx, "GEOCODE", 5, 5, JUNE)).toBe(true);
      expect(await reserveLookups(tx, "GEOCODE", 5, 5, JULY)).toBe(true);
      expect(await reserveLookups(tx, "ROUTE_PAIRS", 5, 5, JUNE)).toBe(true);
      expect(await getUsage(tx, JUNE)).toEqual({ geocode: 5, routePairs: 5 });
      expect(await getUsage(tx, JULY)).toEqual({ geocode: 5, routePairs: 0 });
    });
  });

  it("refuses an amount that is not a whole number of at least one", async () => {
    await withRollback(async (tx) => {
      expect(await reserveLookups(tx, "GEOCODE", 0, 5, JUNE)).toBe(false);
      expect(await reserveLookups(tx, "GEOCODE", 1.5, 5, JUNE)).toBe(false);
    });
  });
});
