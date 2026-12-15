import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import {
  crew,
  makeJobProperty,
  makeMonthlyAgreement,
  makeRound,
  makeTeam,
  manager,
  owner,
} from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { findImprovements, listMoves } from "./moves";
import { ROUTE_SETTINGS_ID } from "./settings";
import { cleanRouteTables, isolateProperties, placeAt, seedTravel } from "./test-helpers";

type Tx = Prisma.TransactionClient;

const MON = "2099-01-05";
const TUE = "2099-01-06";
const WED = "2099-01-07";

/** Minutes from the base along a straight road: the Monday round sits next to Tuesday's two. */
const POSITIONS: Record<string, number> = { r10: 10, r11: 11, r12: 12, r50: 50 };

type World = {
  teamA: string;
  teamB: string;
  propertyIds: Record<string, string>;
  roundIds: Record<string, string>;
};

/**
 * A base, two teams (every other team is set aside) and four made-up weekly rounds on a straight road: r10 on
 * Monday and r11, r12 on Tuesday (team A, all close together), r50 on Wednesday (team B, far away). Moving r10 to
 * Tuesday saves driving.
 */
async function setUp(tx: Tx): Promise<World> {
  await cleanRouteTables(tx);
  const teamA = await makeTeam(tx, { name: "ZZ E2E Team A" });
  const teamB = await makeTeam(tx, { name: "ZZ E2E Team B" });
  await tx.team.updateMany({
    where: { id: { notIn: [teamA, teamB] } },
    data: { archivedAt: new Date() },
  });
  const propertyIds: Record<string, string> = {};
  for (const [name, minutes] of Object.entries(POSITIONS)) {
    const property = await makeJobProperty(tx);
    await makeMonthlyAgreement(tx, property);
    propertyIds[name] = property.propertyId;
    await placeAt(tx, property.propertyId, -26.2 - minutes / 1000, 28.2);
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
  await seedTravel(tx, propertyIds, POSITIONS);
  const round = (name: string, teamId: string, startDate: string, dayPosition: number) =>
    makeRound(tx, { propertyId: propertyIds[name]!, teamId, startDate, dayPosition });
  const roundIds = {
    r10: await round("r10", teamA, MON, 1),
    r11: await round("r11", teamA, TUE, 1),
    r12: await round("r12", teamA, TUE, 2),
    r50: await round("r50", teamB, WED, 1),
  };
  return { teamA, teamB, propertyIds, roundIds };
}

/** A move row for a round, as left by a person, with the round's current "last changed" time unless given. */
async function makeMove(
  tx: Tx,
  world: World,
  roundName: string,
  over: Partial<Prisma.RouteMoveUncheckedCreateInput> = {},
) {
  const roundId = world.roundIds[roundName]!;
  const round = await tx.round.findUniqueOrThrow({
    where: { id: roundId },
    select: { updatedAt: true },
  });
  return tx.routeMove.create({
    data: {
      roundId,
      fromTeamId: world.teamA,
      fromWeekday: "Monday",
      toTeamId: world.teamA,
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

describe.skipIf(!dbTestsEnabled)("findImprovements", () => {
  it("suggests the obvious move, with an audit of ids and words only", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const result = await findImprovements(tx, manager);
      if ("problem" in result) throw new Error(result.problem);
      expect(result.leftOut).toBe(0);
      expect(result.capped).toBe(false);
      const rows = await tx.routeMove.findMany({ where: { status: "SUGGESTED" } });
      expect(rows).toHaveLength(result.found);
      const move = rows.find((row) => row.roundId === world.roundIds.r10)!;
      expect(move).toMatchObject({
        fromTeamId: world.teamA,
        fromWeekday: "Monday",
        createdById: manager.id,
      });
      // The model picks the best place for the round, which here may also even out the teams.
      expect(move.toWeekday === "Monday" && move.toTeamId === world.teamA).toBe(false);
      expect(move.savedMinutes).toBeGreaterThan(0);
      expect(move.scoreGain).toBeGreaterThanOrEqual(10);
      expect(move.teamsBefore).toHaveLength(2);
      expect(move.teamsAfter).toHaveLength(2);
      const round = await tx.round.findUniqueOrThrow({
        where: { id: world.roundIds.r10 },
        select: { updatedAt: true },
      });
      expect(move.roundUpdatedAt.getTime()).toBe(round.updatedAt.getTime());

      const audit = await tx.auditLog.findMany({
        where: { action: "route.move.suggested", entityId: { in: rows.map((row) => row.id) } },
      });
      expect(audit).toHaveLength(rows.length);
      const mine = audit.find((a) => a.entityId === move.id)!;
      expect(mine.entityType).toBe("route_move");
      expect(mine.after).toEqual({
        roundId: world.roundIds.r10,
        toTeamId: move.toTeamId,
        toWeekday: move.toWeekday,
      });
    });
  });

  it("replaces the earlier suggestions on a second run", async () => {
    await withRollback(async (tx) => {
      await setUp(tx);
      const first = await findImprovements(tx, manager);
      if ("problem" in first) throw new Error(first.problem);
      const before = await tx.routeMove.findMany({ select: { id: true } });
      const second = await findImprovements(tx, owner);
      if ("problem" in second) throw new Error(second.problem);
      expect(second.found).toBe(first.found);
      const after = await tx.routeMove.findMany({ select: { id: true } });
      expect(after).toHaveLength(first.found);
      const kept = new Set(before.map((row) => row.id));
      expect(after.some((row) => kept.has(row.id))).toBe(false);
      const refreshed = await tx.auditLog.findMany({ where: { action: "route.move.refreshed" } });
      expect(refreshed).toHaveLength(1);
      expect(refreshed[0]!.after).toEqual({ count: first.found });
    });
  });

  it("skips a round that is in an open move, and a declined target", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const open = await makeMove(tx, world, "r10", { status: "TO_DISCUSS" });
      const first = await findImprovements(tx, manager);
      if ("problem" in first) throw new Error(first.problem);
      const suggested = await tx.routeMove.findMany({ where: { status: "SUGGESTED" } });
      expect(suggested.some((row) => row.roundId === world.roundIds.r10)).toBe(false);
      const stillOpen = await tx.routeMove.findUniqueOrThrow({ where: { id: open.id } });
      expect(stillOpen.status).toBe("TO_DISCUSS");

      // Without the open move, r10 is suggested again. Decline that target: it must not come back.
      await tx.routeMove.delete({ where: { id: open.id } });
      await findImprovements(tx, manager);
      const target = await tx.routeMove.findMany({
        where: { status: "SUGGESTED", roundId: world.roundIds.r10 },
      });
      expect(target).toHaveLength(1);
      const { toTeamId, toWeekday } = target[0]!;
      await tx.routeMove.deleteMany({ where: { status: "SUGGESTED" } });
      await makeMove(tx, world, "r10", { status: "DECLINED", toTeamId, toWeekday });
      await findImprovements(tx, manager);
      const again = await tx.routeMove.findMany({ where: { status: "SUGGESTED" } });
      expect(
        again.some(
          (row) =>
            row.roundId === world.roundIds.r10 &&
            row.toTeamId === toTeamId &&
            row.toWeekday === toWeekday,
        ),
      ).toBe(false);
    });
  });

  it("returns only as many suggestions as the setting allows", async () => {
    await withRollback(async (tx) => {
      await setUp(tx);
      const all = await findImprovements(tx, manager);
      if ("problem" in all) throw new Error(all.problem);
      expect(all.found).toBeGreaterThan(1);
      await tx.routeSettings.update({
        where: { id: ROUTE_SETTINGS_ID },
        data: { maxMoveSuggestions: 1 },
        select: { id: true },
      });
      const one = await findImprovements(tx, manager);
      if ("problem" in one) throw new Error(one.problem);
      expect(one.found).toBe(1);
      expect(await tx.routeMove.count({ where: { status: "SUGGESTED" } })).toBe(1);
    });
  });

  it("marks open moves whose round changed as out of date", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const old = new Date("2000-01-01T00:00:00.000Z");
      // Agreed while r10 was on team B: it is on team A now, so the move no longer holds.
      const stale = await makeMove(tx, world, "r10", {
        status: "AGREED",
        effectiveDate: new Date("2099-02-01"),
        fromTeamId: world.teamB,
        roundUpdatedAt: old,
      });
      // Only the round's "last changed" time moved (Plan a day renumbering it): a contacted move stands, a
      // suggestion goes out of date.
      const touched = await makeMove(tx, world, "r12", {
        status: "TO_DISCUSS",
        fromWeekday: "Tuesday",
        toWeekday: "Wednesday",
        roundUpdatedAt: old,
      });
      const suggestedOld = await makeMove(tx, world, "r11", {
        fromWeekday: "Tuesday",
        toWeekday: "Wednesday",
        roundUpdatedAt: old,
      });
      const fresh = await makeMove(tx, world, "r50", {
        status: "TO_DISCUSS",
        fromTeamId: world.teamB,
        fromWeekday: "Wednesday",
      });
      const declined = await makeMove(tx, world, "r11", {
        status: "DECLINED",
        roundUpdatedAt: old,
      });
      await findImprovements(tx, manager);
      const status = async (id: string) =>
        (await tx.routeMove.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
      expect(await status(stale.id)).toBe("OUT_OF_DATE");
      expect(await status(touched.id)).toBe("TO_DISCUSS");
      expect(await status(suggestedOld.id)).toBe("OUT_OF_DATE");
      expect(await status(fresh.id)).toBe("TO_DISCUSS");
      expect(await status(declined.id)).toBe("DECLINED");
      const audit = await tx.auditLog.findMany({
        where: { action: "route.move.out_of_date", entityId: stale.id },
      });
      expect(audit).toHaveLength(1);
      expect(audit[0]!.entityType).toBe("route_move");
      expect(audit[0]!.after).toEqual({ roundId: world.roundIds.r10, was: "AGREED" });
    });
  });

  it("says so when there is no base or no active team", async () => {
    await withRollback(async (tx) => {
      await setUp(tx);
      await tx.routeSettings.update({
        where: { id: ROUTE_SETTINGS_ID },
        data: { baseLatitude: null, baseLongitude: null },
        select: { id: true },
      });
      expect(await findImprovements(tx, manager)).toEqual({ problem: "no-base" });
    });
  });

  it("is for owner and manager only", async () => {
    await withRollback(async (tx) => {
      await setUp(tx);
      await expect(findImprovements(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(listMoves(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("listMoves", () => {
  it("shows names, newest first, and flags a stale open move without writing", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      await findImprovements(tx, manager);
      const stale = await makeMove(tx, world, "r50", {
        status: "AGREED",
        effectiveDate: new Date("2099-02-01"),
        fromTeamId: world.teamB,
        // r50 runs on Wednesday: agreed from Thursday, it no longer holds.
        fromWeekday: "Thursday",
        roundUpdatedAt: new Date("2000-01-01T00:00:00.000Z"),
        teamsBefore: [{ teamId: world.teamA, minutes: 60, gardens: 2 }],
        teamsAfter: [{ teamId: world.teamB, minutes: 30, gardens: 1 }],
        createdAt: new Date("2099-01-01T00:00:00.000Z"),
      });
      const rows = await listMoves(tx, manager);
      expect(rows.length).toBeGreaterThan(1);
      for (let i = 1; i < rows.length; i += 1) {
        expect(rows[i - 1]!.createdAt.getTime()).toBeGreaterThanOrEqual(
          rows[i]!.createdAt.getTime(),
        );
      }
      const suggested = rows.find((row) => row.status === "SUGGESTED")!;
      expect(suggested.stale).toBe(false);
      const nameOf = (id: string) => (id === world.teamA ? "ZZ E2E Team A" : "ZZ E2E Team B");
      expect(suggested.fromTeamName).toBe(nameOf(suggested.from.teamId));
      expect(suggested.toTeamName).toBe(nameOf(suggested.to.teamId));
      expect(suggested.customerName).toMatch(/^ZZ E2E Job /);
      expect(suggested.propertyLabel.length).toBeGreaterThan(0);
      expect(suggested.teamsBefore.map((t) => t.teamName).sort()).toEqual([
        "ZZ E2E Team A",
        "ZZ E2E Team B",
      ]);

      const old = rows.find((row) => row.id === stale.id)!;
      expect(old.stale).toBe(true);
      expect(old.status).toBe("OUT_OF_DATE");
      expect(old.from).toEqual({ teamId: world.teamB, weekday: "Thursday" });
      expect(old.teamsBefore).toEqual([
        { teamId: world.teamA, minutes: 60, gardens: 2, teamName: "ZZ E2E Team A" },
      ]);
      const stored = await tx.routeMove.findUniqueOrThrow({
        where: { id: stale.id },
        select: { status: true },
      });
      expect(stored.status).toBe("AGREED");
    });
  });
});
