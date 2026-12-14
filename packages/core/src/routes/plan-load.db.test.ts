import { describe, expect, it } from "vitest";
import { makeVisit } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { PLAN_STATUSES, readPlanDay } from "./plan-load";
import { makePlanDay, PLAN_DATE, PLAN_NOW } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("readPlanDay", () => {
  it("puts the day's planned visits in the team's order, with the base and the drive times", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      const day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.closed).toBeNull();
      expect(day.baseReady).toBe(true);
      expect(day.leftOut).toEqual([]);
      expect(day.orders).toEqual([{ teamId, stopIds: [visitIds.P, visitIds.Q, visitIds.R] }]);
      const p = day.stops.get(visitIds.P!)!;
      expect(day.input.driveSeconds("base", p.propertyId)).toBe(30 * 60);
      expect(day.input.driveSeconds(p.propertyId, "base")).toBe(30 * 60);
    });
  });

  it("leaves out a property that has no position, and one with no travel times", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds, visitIds } = await makePlanDay(tx);
      await tx.property.update({
        where: { id: propertyIds.Q! },
        data: { latitude: null, longitude: null, locationStatus: "NONE" },
        select: { id: true },
      });
      await tx.travelTime.deleteMany({
        where: { OR: [{ fromNode: propertyIds.R! }, { toNode: propertyIds.R! }] },
      });
      const day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.orders).toEqual([{ teamId, stopIds: [visitIds.P] }]);
      expect(day.leftOut.map((l) => [l.visitId, l.reason]).sort()).toEqual(
        [
          [visitIds.Q, "no-location"],
          [visitIds.R, "no-travel-times"],
        ].sort(),
      );
    });
  });

  it("ignores a travel time older than the position of either end", async () => {
    await withRollback(async (tx) => {
      const { propertyIds, visitIds } = await makePlanDay(tx);
      await tx.property.update({
        where: { id: propertyIds.P! },
        data: { locatedAt: new Date("2099-06-12T08:00:00.000Z") },
        select: { id: true },
      });
      const day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.leftOut.map((l) => [l.visitId, l.reason])).toEqual([
        [visitIds.P, "no-travel-times"],
      ]);
    });
  });

  it("uses a walk only when the pair is walkable, and the override wins", async () => {
    await withRollback(async (tx) => {
      const { propertyIds, visitIds } = await makePlanDay(tx);
      const [q, r] = [propertyIds.Q!, propertyIds.R!];
      await tx.travelTime.createMany({
        data: [
          {
            fromNode: q,
            toNode: r,
            mode: "WALK",
            seconds: 480,
            meters: 600,
            fetchedAt: new Date("2099-06-10T08:00:00.000Z"),
          },
        ],
      });
      let day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.input.walkSeconds(q, r)).toBe(480); // 600 m is inside the default 1000 m limit
      expect(day.input.walkSeconds(r, q)).toBe(480); // the pair is looked at both ways
      expect(day.input.walkSeconds(q, propertyIds.P!)).toBeNull();
      const [low, high] = q < r ? [q, r] : [r, q];
      await tx.walkOverride.create({
        data: { propertyAId: low, propertyBId: high, walkable: false },
      });
      day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.input.walkSeconds(q, r)).toBeNull();
      expect(visitIds.Q).toBeTruthy();
    });
  });

  it("uses the usual time on site until a property has two finished visits", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds, visitIds } = await makePlanDay(tx);
      let day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.input.stops.get(visitIds.P!)!.onSiteMinutes).toBe(60);
      for (const date of ["2099-06-01", "2099-06-02"]) {
        const done = await makeVisit(tx, {
          propertyId: propertyIds.P!,
          teamId,
          date,
          status: "COMPLETED",
        });
        await tx.visit.update({
          where: { id: done },
          data: {
            arrivedAt: new Date(`${date}T06:00:00.000Z`),
            completedAt: new Date(`${date}T06:45:00.000Z`),
          },
          select: { id: true },
        });
      }
      day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.input.stops.get(visitIds.P!)!.onSiteMinutes).toBe(45);
    });
  });

  it("says why a day cannot be planned", async () => {
    await withRollback(async (tx) => {
      const { propertyIds, teamId } = await makePlanDay(tx);
      const past = await readPlanDay(tx, "2099-06-14", { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(past.closed).toBe("past");
      const started = await makeVisit(tx, {
        propertyId: propertyIds.P!,
        teamId,
        date: "2099-06-15",
        status: "IN_PROGRESS",
      });
      expect(started).toBeTruthy();
      const today = await readPlanDay(tx, "2099-06-15", { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(today.closed).toBe("started");
    });
  });

  it("puts a joint visit in every active team's list, once as one stop", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      const other = await tx.team.create({
        data: { name: "ZZ E2E Second team" },
        select: { id: true },
      });
      const visit = await tx.visit.findUniqueOrThrow({
        where: { id: visitIds.Q! },
        select: { propertyId: true },
      });
      const round = await tx.round.create({
        data: {
          propertyId: visit.propertyId,
          teamId,
          name: "ZZ E2E joint",
          frequency: "WEEKLY",
          startDate: new Date("2099-06-16T00:00:00.000Z"),
          createdById: "ZZ E2E",
          allTeams: true,
          bakkieStays: true,
        },
        select: { id: true },
      });
      await tx.visitRound.create({
        data: {
          visitId: visitIds.Q!,
          roundId: round.id,
          roundDate: new Date("2099-06-16T00:00:00.000Z"),
        },
      });
      const day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      const lists = Object.fromEntries(day.orders.map((o) => [o.teamId, o.stopIds]));
      expect(lists[teamId]).toEqual([visitIds.P, visitIds.Q, visitIds.R]);
      expect(lists[other.id]).toEqual([visitIds.Q]);
      const stop = day.input.stops.get(visitIds.Q!)!;
      expect(stop.joint).toBe(true);
      expect(stop.bakkieStays).toBe(true);
      expect(day.stops.get(visitIds.Q!)!.leadTeamId).toBe(teamId);
    });
  });
});
