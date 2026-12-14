import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { makeJobProperty } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { lockRouteTests } from "./test-helpers";

// Database protections for Module 7 stage 7a. These need the 20261211120000_route_places migration applied.

const TABLES = ["route_settings", "travel_times", "walk_overrides", "maps_usage"];
const NEW_PROPERTY_COLUMNS = [
  "latitude",
  "longitude",
  "locationStatus",
  "locatedAt",
  "allowedWeekdays",
  "windowStartMinute",
  "windowEndMinute",
];

type Tx = Prisma.TransactionClient;

/** The write is refused by the database rule with this name. */
async function refusedBy(name: string, run: (tx: Tx) => Promise<unknown>) {
  await expect(
    withRollback(async (tx) => {
      await run(tx);
    }),
  ).rejects.toThrow(name);
}

describe.skipIf(!dbTestsEnabled)("route places database protections", () => {
  it("has row level security on for every route table", async () => {
    await withRollback(async (tx) => {
      const rls = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
        select relname, relrowsecurity from pg_class
        where relnamespace = 'public'::regnamespace and relname in (${Prisma.join(TABLES)})`;
      expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
      for (const row of rls) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("gives the public roles and the portal login nothing on the route tables or the new property columns", async () => {
    await withRollback(async (tx) => {
      for (const role of ["anon", "authenticated", "ace_portal"]) {
        for (const table of TABLES) {
          for (const p of ["select", "insert", "update", "delete"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_table_privilege(${role}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on ${table}`).toBe(false);
          }
          for (const p of ["select", "insert", "update"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_any_column_privilege(${role}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on a column of ${table}`).toBe(false);
          }
        }
        for (const column of NEW_PROPERTY_COLUMNS) {
          const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
            select has_column_privilege(${role}, 'properties', ${column}, 'select') as allowed`;
          expect(row?.allowed, `${role} select on properties.${column}`).toBe(false);
        }
      }
    });
  });

  it("keeps the route settings to one row with sane ranges", async () => {
    await refusedBy("route_settings_singleton", (tx) =>
      tx.routeSettings.create({ data: { id: "other" } }),
    );
    await refusedBy("route_settings_ranges", (tx) =>
      tx.routeSettings.create({ data: { id: "singleton", dayLengthMinutes: 10 } }),
    );
    await refusedBy("route_settings_base_pair", (tx) =>
      tx.routeSettings.create({ data: { id: "singleton", baseLatitude: -26.2 } }),
    );
    await withRollback(async (tx) => {
      await lockRouteTests(tx);
      await tx.routeSettings.deleteMany({});
      const row = await tx.routeSettings.create({ data: { id: "singleton" } });
      expect(row).toMatchObject({
        dayStartMinute: 450,
        dayLengthMinutes: 480,
        defaultOnSiteMinutes: 60,
        walkLimitMeters: 1000,
        maxMoveSuggestions: 10,
        geocodeCapPerMonth: 500,
        pairCapPerMonth: 20000,
      });
    });
  });

  it("refuses a position that is half given or out of range, and a status that does not match", async () => {
    await refusedBy("properties_location_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({ where: { id: propertyId }, data: { latitude: -26.2 } });
    });
    await refusedBy("properties_location_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: propertyId },
        data: { latitude: 95, longitude: 28.1, locationStatus: "FOUND" },
      });
    });
    await refusedBy("properties_location_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: propertyId },
        data: { latitude: -26.2, longitude: 28.1 },
      });
    });
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      const row = await tx.property.update({
        where: { id: propertyId },
        data: { latitude: -26.2, longitude: 28.1, locationStatus: "MANUAL", locatedAt: new Date() },
      });
      expect(row.locationStatus).toBe("MANUAL");
    });
  });

  it("refuses a time window with one end, a backwards window, and unknown weekdays", async () => {
    await refusedBy("properties_window_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({ where: { id: propertyId }, data: { windowStartMinute: 840 } });
    });
    await refusedBy("properties_window_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: propertyId },
        data: { windowStartMinute: 900, windowEndMinute: 840 },
      });
    });
    await refusedBy("properties_allowed_weekdays", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: propertyId },
        data: { allowedWeekdays: ["Funday"] },
      });
    });
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      const row = await tx.property.update({
        where: { id: propertyId },
        data: {
          allowedWeekdays: ["Tuesday", "Thursday"],
          windowStartMinute: 840,
          windowEndMinute: 1020,
        },
      });
      expect(row.allowedWeekdays).toEqual(["Tuesday", "Thursday"]);
    });
  });

  it("keeps walk overrides in id order and travel times and usage non-negative", async () => {
    await refusedBy("walk_overrides_order", async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      const [low, high] = [a.propertyId, b.propertyId].sort();
      await tx.walkOverride.create({
        data: { propertyAId: high!, propertyBId: low!, walkable: true },
      });
    });
    await refusedBy("travel_times_non_negative", (tx) =>
      tx.travelTime.create({
        data: {
          fromNode: "base",
          toNode: "x",
          mode: "DRIVE",
          seconds: -1,
          meters: 0,
          fetchedAt: new Date(),
        },
      }),
    );
    await refusedBy("maps_usage_non_negative", (tx) =>
      tx.mapsUsage.create({ data: { month: "2099-06", kind: "GEOCODE", count: -1 } }),
    );
  });
});
