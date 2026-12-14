import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { crew, makeRound, manager } from "../jobs/test-helpers";
import { applyDayOrder, planDay } from "./plan-day";
import { ROUTE_MESSAGES } from "./labels";
import { makePlanDay, PLAN_DATE, PLAN_NOW } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("planDay", () => {
  it("suggests a shorter order for the day", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx); // P, Q, R: 30 + 20 + 10 + 30 = 80 minutes of driving
      const result = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      expect(result.problem).toBeNull();
      expect(result.suggestion!.improved).toBe(true);
      expect(result.suggestion!.current.driveSeconds).toBe(80 * 60);
      expect(result.suggestion!.suggested.driveSeconds).toBe(60 * 60);
    });
  });

  it("is for owner and manager only", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx);
      await expect(planDay(tx, crew, PLAN_DATE, PLAN_NOW)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("says when the base is not on the map", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx);
      await tx.routeSettings.updateMany({ data: { baseLatitude: null, baseLongitude: null } });
      const result = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      expect(result.problem).toBe("no-base");
      expect(result.suggestion).toBeNull();
    });
  });

  it("does not plan a day that is past", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx);
      const result = await planDay(tx, manager, "2099-06-14", PLAN_NOW);
      expect(result.day.closed).toBe("past");
      expect(result.suggestion).toBeNull();
    });
  });

  it("refuses a date that is not a date", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx);
      await expect(planDay(tx, manager, "2099-13-45", PLAN_NOW)).rejects.toThrow(
        ROUTE_MESSAGES.planBadDate,
      );
    });
  });
});

describe.skipIf(!dbTestsEnabled)("applyDayOrder", () => {
  const positions = async (tx: Prisma.TransactionClient, ids: string[]) =>
    Object.fromEntries(
      (
        await tx.visit.findMany({
          where: { id: { in: ids } },
          select: { id: true, position: true },
        })
      ).map((v) => [v.id, v.position]),
    );

  it("renumbers the visits and the rounds, and logs it", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds, visitIds } = await makePlanDay(tx);
      const roundId = await makeRound(tx, { propertyId: propertyIds.P!, teamId, dayPosition: 1 });
      await tx.visitRound.create({
        data: { visitId: visitIds.P!, roundId, roundDate: fromDateString(PLAN_DATE) },
      });
      const { suggestion } = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      const orders = suggestion!.suggested.orders
        .filter((o) => o.stopIds.length > 0)
        .map((o) => ({ teamId: o.teamId, stopIds: [...o.stopIds] }));
      const result = await applyDayOrder(tx, manager, { date: PLAN_DATE, orders }, PLAN_NOW);
      expect(result.visits).toBeGreaterThan(0);
      const now = await positions(tx, Object.values(visitIds));
      const byPosition = Object.entries(now)
        .sort((a, b) => a[1] - b[1])
        .map(([id]) => id);
      expect(byPosition).toEqual(orders[0]!.stopIds);
      expect(Object.values(now).sort()).toEqual([1, 2, 3]);
      const round = await tx.round.findUniqueOrThrow({ where: { id: roundId } });
      expect(round.dayPosition).toBe(now[visitIds.P!]);
      const visit = await tx.visit.findUniqueOrThrow({ where: { id: visitIds.P! } });
      expect(visit.adjusted).toBe(false);
      const logged = await tx.auditLog.findFirst({
        where: { action: "route.plan_applied", entityId: PLAN_DATE },
      });
      expect(logged).not.toBeNull();
      expect(logged!.entityType).toBe("route_day_plan");
      expect(logged!.entityId).toBe(PLAN_DATE);
    });
  });

  it("leaves the standing position of a round alone when its visit was moved here from another day", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds, visitIds } = await makePlanDay(tx);
      const normalRound = await makeRound(tx, {
        propertyId: propertyIds.P!,
        teamId,
        dayPosition: 1,
      });
      await tx.visitRound.create({
        data: { visitId: visitIds.P!, roundId: normalRound, roundDate: fromDateString(PLAN_DATE) },
      });
      // Q's visit was moved onto this day by hand: it still links to its round with the round's own date.
      const movedRound = await makeRound(tx, {
        propertyId: propertyIds.Q!,
        teamId,
        dayPosition: 7,
      });
      await tx.visitRound.create({
        data: {
          visitId: visitIds.Q!,
          roundId: movedRound,
          roundDate: fromDateString("2099-06-09"),
        },
      });
      const { suggestion } = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      const orders = suggestion!.suggested.orders
        .filter((o) => o.stopIds.length > 0)
        .map((o) => ({ teamId: o.teamId, stopIds: [...o.stopIds] }));
      const result = await applyDayOrder(tx, manager, { date: PLAN_DATE, orders }, PLAN_NOW);
      const now = await positions(tx, Object.values(visitIds));
      expect(now[visitIds.P!]).not.toBe(1); // the visit moved, so the normal round follows it
      expect(result.rounds).toBe(1);
      expect((await tx.round.findUniqueOrThrow({ where: { id: normalRound } })).dayPosition).toBe(
        now[visitIds.P!],
      );
      expect((await tx.round.findUniqueOrThrow({ where: { id: movedRound } })).dayPosition).toBe(7);
    });
  });

  it("writes nothing when the current order is posted", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      const result = await applyDayOrder(
        tx,
        manager,
        { date: PLAN_DATE, orders: [{ teamId, stopIds: [visitIds.P!, visitIds.Q!, visitIds.R!] }] },
        PLAN_NOW,
      );
      expect(result).toEqual({ visits: 0, rounds: 0 });
      expect(
        await tx.auditLog.findFirst({
          where: { action: "route.plan_applied", entityId: PLAN_DATE },
        }),
      ).toBeNull();
    });
  });

  it("refuses an order that is not the plan for the day as it is now", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      const { suggestion } = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      const orders = suggestion!.suggested.orders.map((o) => ({
        teamId: o.teamId,
        stopIds: [...o.stopIds],
      }));
      // Someone cancels a visit after the plan was made.
      await tx.visit.update({
        where: { id: visitIds.R! },
        data: { status: "CANCELLED" },
        select: { id: true },
      });
      await expect(
        applyDayOrder(tx, manager, { date: PLAN_DATE, orders }, PLAN_NOW),
      ).rejects.toThrow(ROUTE_MESSAGES.planDayChanged);
      expect(teamId).toBeTruthy();
    });
  });

  it("is for owner and manager only", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      await expect(
        applyDayOrder(
          tx,
          crew,
          {
            date: PLAN_DATE,
            orders: [{ teamId, stopIds: [visitIds.Q!, visitIds.R!, visitIds.P!] }],
          },
          PLAN_NOW,
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("refuses a day that is past", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      await expect(
        applyDayOrder(
          tx,
          manager,
          { date: "2099-06-14", orders: [{ teamId, stopIds: [visitIds.P!] }] },
          PLAN_NOW,
        ),
      ).rejects.toThrow(ROUTE_MESSAGES.planClosed);
    });
  });
});
