import { describe, expect, it } from "vitest";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { stepGuidance } from "./guide";
import { makePlanDay, PLAN_DATE, PLAN_NOW } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("stepGuidance", () => {
  it("says the bakkie collects the team when the next stop is not walkable", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx, ["Q", "R", "P"]);
      const text = await stepGuidance(tx, PLAN_DATE, teamId, visitIds.Q!, visitIds.R!, PLAN_NOW);
      // Q is dropped at 07:30 + 10 minutes and worked for 60 minutes, so the bakkie collects at 08:40.
      expect(text).toBe("The bakkie collects you from here, planned about 08:40");
    });
  });

  it("says walk when the pair is walkable", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds, visitIds } = await makePlanDay(tx, ["Q", "R", "P"]);
      await tx.travelTime.create({
        data: {
          fromNode: propertyIds.Q!,
          toNode: propertyIds.R!,
          mode: "WALK",
          seconds: 480,
          meters: 600,
          fetchedAt: new Date("2099-06-10T08:00:00.000Z"),
        },
      });
      expect(await stepGuidance(tx, PLAN_DATE, teamId, visitIds.Q!, visitIds.R!, PLAN_NOW)).toBe(
        "Walk, about 8 minutes",
      );
    });
  });

  it("says nothing when the base is not on the map", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      await tx.routeSettings.updateMany({ data: { baseLatitude: null, baseLongitude: null } });
      expect(
        await stepGuidance(tx, PLAN_DATE, teamId, visitIds.P!, visitIds.Q!, PLAN_NOW),
      ).toBeNull();
    });
  });

  it("says nothing when the next stop does not follow the previous one in the team's order", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx, ["P", "Q", "R"]);
      expect(
        await stepGuidance(tx, PLAN_DATE, teamId, visitIds.P!, visitIds.R!, PLAN_NOW),
      ).toBeNull();
    });
  });

  it("never throws: an unknown team or stop gives null", async () => {
    await withRollback(async (tx) => {
      const { visitIds } = await makePlanDay(tx);
      const nobody = "00000000-0000-4000-8000-000000000000";
      expect(
        await stepGuidance(tx, PLAN_DATE, nobody, visitIds.P!, visitIds.Q!, PLAN_NOW),
      ).toBeNull();
      expect(await stepGuidance(tx, "not a date", nobody, "x", "y", PLAN_NOW)).toBeNull();
    });
  });
});
