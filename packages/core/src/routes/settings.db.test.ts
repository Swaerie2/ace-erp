import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { crew, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { fakeMapsProvider, MAPS_MESSAGES, MapsError } from "./maps";
import type { RouteSettingsInput } from "./schemas";
import {
  findBase,
  getRouteSettings,
  getRouteUsage,
  saveRouteSettings,
  setBaseByHand,
} from "./settings";
import { lockRouteTests } from "./test-helpers";

const input = (over: Partial<RouteSettingsInput> = {}): RouteSettingsInput => ({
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

const clean = async (tx: Parameters<Parameters<typeof withRollback>[0]>[0]) => {
  await lockRouteTests(tx);
  await tx.routeSettings.deleteMany({});
  await tx.mapsUsage.deleteMany({});
};

describe.skipIf(!dbTestsEnabled)("route settings", () => {
  it("shows the defaults when nothing is saved, to the owner and a manager, not to crew", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      const seen = await getRouteSettings(tx, manager);
      expect(seen).toMatchObject({
        baseAddress: null,
        baseLatitude: null,
        dayStartMinute: 450,
        dayLengthMinutes: 480,
        defaultOnSiteMinutes: 60,
        walkLimitMeters: 1000,
      });
      expect(await getRouteSettings(tx, owner)).toEqual(seen);
      await expect(getRouteSettings(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("saves for the owner only, and writes an audit line with the changed names", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await expect(saveRouteSettings(tx, manager, input())).rejects.toBeInstanceOf(ForbiddenError);
      await saveRouteSettings(tx, owner, input({ walkLimitMeters: 800, defaultOnSiteMinutes: 45 }));
      const saved = await getRouteSettings(tx, owner);
      expect(saved).toMatchObject({
        baseAddress: "1 Made Up Yard, Testville",
        walkLimitMeters: 800,
        defaultOnSiteMinutes: 45,
      });
      const lines = await tx.auditLog.findMany({ where: { action: "route_settings.updated" } });
      expect(lines.length).toBeGreaterThan(0);
      const after = lines[lines.length - 1]!.after as { changed: string[] };
      expect(after.changed).toEqual(
        expect.arrayContaining(["walkLimitMeters", "defaultOnSiteMinutes"]),
      );
    });
  });

  it("writes nothing when a save changes nothing", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      const before = await tx.auditLog.count({ where: { action: "route_settings.updated" } });
      await saveRouteSettings(tx, owner, input());
      expect(await tx.auditLog.count({ where: { action: "route_settings.updated" } })).toBe(before);
    });
  });

  it("refuses values outside the allowed ranges", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await expect(
        saveRouteSettings(tx, owner, input({ dayLengthMinutes: 10 })),
      ).rejects.toBeInstanceOf(DomainError);
      await expect(
        saveRouteSettings(tx, owner, input({ walkLimitMeters: 9000 })),
      ).rejects.toBeInstanceOf(DomainError);
    });
  });

  it("forgets the base position when the base address changes", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      await setBaseByHand(tx, owner, "-26.2041, 28.0473");
      expect((await getRouteSettings(tx, owner)).baseLatitude).toBe(-26.2041);
      await saveRouteSettings(tx, owner, input({ baseAddress: "2 Made Up Yard, Testville" }));
      const after = await getRouteSettings(tx, owner);
      expect([after.baseLatitude, after.baseLongitude, after.baseLocatedAt]).toEqual([
        null,
        null,
        null,
      ]);
    });
  });

  it("finds the base with the map service and counts the lookup", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      const provider = fakeMapsProvider();
      expect(await findBase(tx, owner, { provider })).toBe("found");
      const base = await getRouteSettings(tx, owner);
      expect(base.baseLatitude).not.toBeNull();
      expect(base.baseLocatedAt).not.toBeNull();
      expect(await tx.mapsUsage.findFirst({ where: { kind: "GEOCODE" } })).toMatchObject({
        count: 1,
      });
      await expect(findBase(tx, manager, { provider })).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("says not found for an address the service cannot find, and keeps no position", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input({ baseAddress: "1 ZZ E2E Not Found Road" }));
      expect(await findBase(tx, owner, { provider: fakeMapsProvider() })).toBe("not-found");
      expect((await getRouteSettings(tx, owner)).baseLatitude).toBeNull();
    });
  });

  it("refuses to look up with no address, and stops at the monthly cap", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input({ baseAddress: null }));
      await expect(findBase(tx, owner, { provider: fakeMapsProvider() })).rejects.toThrow(
        "Enter the base address first.",
      );
      await saveRouteSettings(tx, owner, input({ geocodeCapPerMonth: 0 }));
      const error = await findBase(tx, owner, { provider: fakeMapsProvider() }).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(MapsError);
      expect((error as MapsError).code).toBe("CAP");
      expect((error as MapsError).message).toBe(MAPS_MESSAGES.cap);
    });
  });

  it("places the base by hand from coordinates or a full link, and refuses anything else", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      await setBaseByHand(tx, owner, "https://www.google.com/maps/@-26.2041,28.0473,15z");
      expect(await getRouteSettings(tx, owner)).toMatchObject({
        baseLatitude: -26.2041,
        baseLongitude: 28.0473,
      });
      await expect(setBaseByHand(tx, owner, "https://maps.app.goo.gl/AbCd")).rejects.toThrow(
        MAPS_MESSAGES.coordinates,
      );
      await expect(setBaseByHand(tx, manager, "-26.2, 28.0")).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });
  });

  it("shows this month's lookups with the caps, to owner and manager, not to crew", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input({ geocodeCapPerMonth: 40, pairCapPerMonth: 900 }));
      await findBase(tx, owner, {
        provider: fakeMapsProvider(),
        now: new Date("2099-06-15T10:00:00Z"),
      });
      const usage = await getRouteUsage(tx, manager, new Date("2099-06-15T10:00:00Z"));
      expect(usage).toEqual({ geocode: 1, routePairs: 0, caps: { geocode: 40, routePairs: 900 } });
      await expect(getRouteUsage(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("stamps the base position when it is written, not when the press began", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      const reads = [new Date("2099-06-15T10:00:00Z"), new Date("2099-06-15T10:00:45Z")];
      let next = 0;
      const clock = () => reads[Math.min(next++, reads.length - 1)]!;
      expect(await findBase(tx, owner, { provider: fakeMapsProvider(), now: clock })).toBe("found");
      const row = await tx.routeSettings.findUniqueOrThrow({ where: { id: "singleton" } });
      expect(row.baseLocatedAt).toEqual(reads[1]);
      const byHand = new Date("2099-06-15T11:00:00Z");
      await setBaseByHand(tx, owner, "-26.2041, 28.0473", () => byHand);
      expect(
        (await tx.routeSettings.findUniqueOrThrow({ where: { id: "singleton" } })).baseLocatedAt,
      ).toEqual(byHand);
    });
  });
});
