import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { auditFor } from "../invoices/test-helpers";
import { updateRound } from "../jobs/rounds";
import { syncVisits } from "../jobs/sync";
import {
  crew,
  makeJobProperty,
  makeMonthlyAgreement,
  makeRound,
  makeTeam,
  manager,
} from "../jobs/test-helpers";
import { fromDateString, toDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { ROUTE_MESSAGES } from "./labels";
import { applyMove, recordAgreed, recordDeclined, talkToClient } from "./moves";
import { readMoveModel } from "./moves-load";
import { buildModel, positionIn } from "./moves-model";
import { cycleWeek, weekdayName } from "./moves-score";
import { ROUTE_SETTINGS_ID } from "./settings";
import { cleanRouteTables, isolateProperties, makeMove, placeAt, seedTravel } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
/** 10 days after NOW: a Thursday. */
const EFFECTIVE = "2099-06-25";
const MON = "2099-01-05";
const TUE = "2099-01-06";
const WED = "2099-01-07";
const SUN = "2099-01-11";

/** Minutes from the base along a straight road: the Monday round sits next to Tuesday's two. */
const POSITIONS: Record<string, number> = { r10: 10, r11: 11, r12: 12, r50: 50 };

type World = {
  teamA: string;
  teamB: string;
  propertyIds: Record<string, string>;
  roundIds: Record<string, string>;
};

/**
 * The world of the move tests: a base, two teams (every other team is set aside) and four made-up weekly rounds
 * on a straight road, r10 on Monday and r11, r12 on Tuesday (team A), r50 on Wednesday (team B), with their
 * visits for the 28 days from NOW.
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
  await syncVisits(tx, { propertyIds: Object.values(propertyIds), now: NOW });
  return { teamA, teamB, propertyIds, roundIds };
}

/** r10 (Monday, team A) agreed to move to Tuesday from EFFECTIVE, unless told otherwise. */
const agreedMove = (
  tx: Tx,
  world: World,
  over: Partial<Prisma.RouteMoveUncheckedCreateInput> = {},
) =>
  makeMove(tx, {
    roundId: world.roundIds.r10!,
    status: "AGREED",
    effectiveDate: fromDateString(EFFECTIVE),
    ...over,
  });

async function visitsOf(tx: Tx, propertyId: string) {
  const rows = await tx.visit.findMany({
    where: { propertyId },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    include: { rounds: true },
  });
  return rows.map((visit) => ({
    id: visit.id,
    date: toDateString(visit.date),
    teamId: visit.teamId,
    position: visit.position,
    updatedAt: visit.updatedAt,
    roundIds: visit.rounds.map((link) => link.roundId),
  }));
}

const moveRow = (tx: Tx, id: string) => tx.routeMove.findUniqueOrThrow({ where: { id } });

const roundRow = (tx: Tx, id: string) => tx.round.findUniqueOrThrow({ where: { id } });

const allowedOf = async (tx: Tx, propertyId: string) =>
  (await tx.property.findUniqueOrThrow({ where: { id: propertyId } })).allowedWeekdays;

/** The transaction, except that the move is read as AGREED whatever its stored status: a reader that was late. */
function seesAgreed(tx: Tx): Tx {
  const moves = new Proxy(tx.routeMove, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (name !== "findUnique" || typeof value !== "function") {
        return typeof value === "function" ? value.bind(target) : value;
      }
      return async (args: unknown) => {
        const row = (await (value as (a: unknown) => Promise<unknown>).call(
          target,
          args,
        )) as Record<string, unknown> | null;
        return row ? { ...row, status: "AGREED" } : row;
      };
    },
  });
  return new Proxy(tx, {
    get(target, name) {
      if (name === "routeMove") return moves;
      const value: unknown = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe.skipIf(!dbTestsEnabled)("the move steps", () => {
  it("are for the owner and managers only", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const move = await makeMove(tx, { roundId: world.roundIds.r10! });
      for (const attempt of [
        () => talkToClient(tx, crew, move.id),
        () => recordAgreed(tx, crew, move.id, EFFECTIVE, NOW),
        () => recordDeclined(tx, crew, move.id, { reason: "ZZ E2E No" }),
        () => applyMove(tx, crew, move.id, NOW),
      ]) {
        await expect(attempt()).rejects.toBeInstanceOf(ForbiddenError);
      }
      expect((await moveRow(tx, move.id)).status).toBe("SUGGESTED");
    });
  });

  it("talkToClient: a suggestion becomes to discuss, with the note, once", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const move = await makeMove(tx, { roundId: world.roundIds.r10! });
      expect(await talkToClient(tx, manager, move.id, "  ZZ E2E Ask about Tuesdays  ")).toEqual({
        ok: true,
      });
      const row = await moveRow(tx, move.id);
      expect(row).toMatchObject({
        status: "TO_DISCUSS",
        note: "ZZ E2E Ask about Tuesdays",
        discussedById: manager.id,
      });
      expect(row.discussedAt).not.toBeNull();
      expect(await auditFor(tx, "route_move", move.id)).toEqual([
        {
          action: "route.move.to_discuss",
          after: { roundId: world.roundIds.r10 },
          actorId: manager.id,
        },
      ]);
      await expect(talkToClient(tx, manager, move.id)).rejects.toThrow(
        ROUTE_MESSAGES.moveWrongStep,
      );

      const plain = await makeMove(tx, { roundId: world.roundIds.r11!, toWeekday: "Wednesday" });
      await talkToClient(tx, manager, plain.id, "   ");
      expect((await moveRow(tx, plain.id)).note).toBeNull();
      await expect(
        talkToClient(tx, manager, "00000000-0000-4000-8000-000000000000"),
      ).rejects.toThrow(ROUTE_MESSAGES.moveNotFound);
    });
  });

  it("recordAgreed: to discuss becomes agreed with a date from today up to 28 days ahead", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const move = await makeMove(tx, { roundId: world.roundIds.r10!, status: "TO_DISCUSS" });
      for (const bad of ["2099-06-14", "2099-07-14", "not a date", "2099-02-30"]) {
        await expect(recordAgreed(tx, manager, move.id, bad, NOW), bad).rejects.toThrow(
          ROUTE_MESSAGES.moveBadDate,
        );
      }
      expect((await moveRow(tx, move.id)).status).toBe("TO_DISCUSS");
      expect(await recordAgreed(tx, manager, move.id, "2099-07-13", NOW)).toEqual({ ok: true });
      const row = await moveRow(tx, move.id);
      expect(row).toMatchObject({ status: "AGREED", agreedById: manager.id });
      expect(toDateString(row.effectiveDate!)).toBe("2099-07-13");
      expect(row.agreedAt).not.toBeNull();
      expect(await auditFor(tx, "route_move", move.id)).toEqual([
        {
          action: "route.move.agreed",
          after: { roundId: world.roundIds.r10, effectiveDate: "2099-07-13" },
          actorId: manager.id,
        },
      ]);

      const suggested = await makeMove(tx, {
        roundId: world.roundIds.r11!,
        toWeekday: "Wednesday",
      });
      await expect(recordAgreed(tx, manager, suggested.id, EFFECTIVE, NOW)).rejects.toThrow(
        ROUTE_MESSAGES.moveWrongStep,
      );
      // Today itself is allowed.
      await talkToClient(tx, manager, suggested.id);
      await recordAgreed(tx, manager, suggested.id, "2099-06-15", NOW);
      expect((await moveRow(tx, suggested.id)).status).toBe("AGREED");
    });
  });

  it("recordDeclined: needs a reason, keeps it as the note, and can limit the weekdays", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const move = await makeMove(tx, { roundId: world.roundIds.r10! });
      await expect(recordDeclined(tx, manager, move.id, { reason: "   " })).rejects.toThrow(
        ROUTE_MESSAGES.moveNoteNeeded,
      );
      expect(
        await recordDeclined(tx, manager, move.id, {
          reason: " ZZ E2E Not on Tuesdays ",
          addLimit: true,
        }),
      ).toEqual({ ok: true });
      const row = await moveRow(tx, move.id);
      expect(row).toMatchObject({
        status: "DECLINED",
        note: "ZZ E2E Not on Tuesdays",
        declinedById: manager.id,
      });
      expect(row.declinedAt).not.toBeNull();
      // From any day, the declined Tuesday is taken off: the other six remain.
      expect(await allowedOf(tx, world.propertyIds.r10!)).toEqual([
        "Monday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
        "Sunday",
      ]);
      expect(await auditFor(tx, "route_move", move.id)).toEqual([
        {
          action: "route.move.declined",
          after: { roundId: world.roundIds.r10, limitAdded: true },
          actorId: manager.id,
        },
      ]);
      await expect(
        recordDeclined(tx, manager, move.id, { reason: "ZZ E2E Again" }),
      ).rejects.toThrow(ROUTE_MESSAGES.moveWrongStep);

      // A limit that would leave no weekday is refused, and nothing is written.
      await tx.property.update({
        where: { id: world.propertyIds.r11! },
        data: { allowedWeekdays: ["Wednesday"] },
      });
      const last = await makeMove(tx, {
        roundId: world.roundIds.r11!,
        status: "TO_DISCUSS",
        toWeekday: "Wednesday",
      });
      await expect(
        recordDeclined(tx, manager, last.id, { reason: "ZZ E2E No", addLimit: true }),
      ).rejects.toThrow(ROUTE_MESSAGES.moveLimitNone);
      expect((await moveRow(tx, last.id)).status).toBe("TO_DISCUSS");
      expect(await allowedOf(tx, world.propertyIds.r11!)).toEqual(["Wednesday"]);

      // A team-only move has no weekday to limit: the tick is ignored.
      const teamOnly = await agreedMove(tx, world, {
        roundId: world.roundIds.r12!,
        toTeamId: world.teamB,
        toWeekday: "Tuesday",
      });
      await recordDeclined(tx, manager, teamOnly.id, {
        reason: "ZZ E2E Same crew",
        addLimit: true,
      });
      expect((await moveRow(tx, teamOnly.id)).status).toBe("DECLINED");
      expect(await allowedOf(tx, world.propertyIds.r12!)).toEqual([]);
      expect((await auditFor(tx, "route_move", teamOnly.id))[0]?.after).toEqual({
        roundId: world.roundIds.r12,
        limitAdded: false,
      });
    });
  });

  it("applyMove: the round moves to the new weekday from the agreed date, and the earlier visits stay", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const r10 = world.roundIds.r10!;
      const move = await agreedMove(tx, world);
      const load = await readMoveModel(tx);
      if ("problem" in load) throw new Error(load.problem);
      const planned = positionIn(buildModel(load.input), r10, {
        teamId: world.teamA,
        weekday: "Tuesday",
      });
      const before = await visitsOf(tx, world.propertyIds.r10!);
      expect(before.map((v) => v.date)).toEqual([
        "2099-06-15",
        "2099-06-22",
        "2099-06-29",
        "2099-07-06",
      ]);

      expect(await applyMove(tx, manager, move.id, NOW)).toEqual({ ok: true });

      const row = await moveRow(tx, move.id);
      expect(row).toMatchObject({ status: "APPLIED", appliedById: manager.id, appliedAt: NOW });
      const round = await roundRow(tx, r10);
      expect(toDateString(round.startDate)).toBe("2099-06-30");
      expect(round.teamId).toBe(world.teamA);
      // The planner's number, or one after Tuesday's last (2) when there is none.
      expect(round.dayPosition).toBe(planned ?? 3);

      const after = await visitsOf(tx, world.propertyIds.r10!);
      expect(after.map((v) => v.date)).toEqual([
        "2099-06-15",
        "2099-06-22",
        "2099-06-30",
        "2099-07-07",
      ]);
      expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
      for (const visit of after.slice(2)) {
        expect(weekdayName(visit.date)).toBe("Tuesday");
        expect(visit).toMatchObject({ teamId: world.teamA, roundIds: [r10] });
      }
      expect(await auditFor(tx, "route_move", move.id)).toEqual([
        {
          action: "route.move.applied",
          after: { roundId: r10, toTeamId: world.teamA, toWeekday: "Tuesday" },
          actorId: manager.id,
        },
      ]);
      expect((await auditFor(tx, "round", r10)).map((a) => a.action)).toContain("round.updated");
    });
  });

  it("applyMove: a fortnightly round keeps its cycle week", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const r10 = world.roundIds.r10!;
      await tx.round.update({ where: { id: r10 }, data: { frequency: "FORTNIGHTLY" } });
      const move = await agreedMove(tx, world);

      expect(await applyMove(tx, manager, move.id, NOW)).toEqual({ ok: true });

      const start = toDateString((await roundRow(tx, r10)).startDate);
      expect(weekdayName(start)).toBe("Tuesday");
      expect(cycleWeek(start)).toBe(cycleWeek(MON));
      expect(start >= EFFECTIVE).toBe(true);
      expect(start < "2099-07-09").toBe(true);
    });
  });

  it("applyMove: a team-only move keeps the start date, and the earlier visits keep the old team", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const r10 = world.roundIds.r10!;
      const move = await agreedMove(tx, world, { toTeamId: world.teamB, toWeekday: "Monday" });
      const before = await visitsOf(tx, world.propertyIds.r10!);

      expect(await applyMove(tx, manager, move.id, NOW)).toEqual({ ok: true });

      const round = await roundRow(tx, r10);
      expect(toDateString(round.startDate)).toBe(MON);
      expect(round.teamId).toBe(world.teamB);
      const after = await visitsOf(tx, world.propertyIds.r10!);
      expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
      expect(after.map((v) => [v.date, v.teamId])).toEqual([
        ["2099-06-15", world.teamA],
        ["2099-06-22", world.teamA],
        ["2099-06-29", world.teamB],
        ["2099-07-06", world.teamB],
      ]);
    });
  });

  it("marks an out-of-date move and returns out-of-date: round changed, ended, or target team archived", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const changed = await agreedMove(tx, world);
      const ended = await agreedMove(tx, world, {
        roundId: world.roundIds.r11!,
        toWeekday: "Wednesday",
      });
      const archived = await agreedMove(tx, world, {
        roundId: world.roundIds.r12!,
        toTeamId: world.teamB,
        toWeekday: "Tuesday",
      });
      const suggested = await makeMove(tx, { roundId: world.roundIds.r50!, toWeekday: "Thursday" });

      // Someone moved r10 to Sunday by hand: the move from Monday no longer holds.
      await tx.round.update({
        where: { id: world.roundIds.r10! },
        data: { startDate: fromDateString(SUN), updatedAt: new Date("2099-06-15T07:00:00.000Z") },
      });
      await tx.round.update({ where: { id: world.roundIds.r11! }, data: { endedAt: NOW } });
      await tx.team.update({ where: { id: world.teamB }, data: { archivedAt: NOW } });

      for (const [move, roundId] of [
        [changed, world.roundIds.r10!],
        [ended, world.roundIds.r11!],
        [archived, world.roundIds.r12!],
      ] as const) {
        expect(await applyMove(tx, manager, move.id, NOW)).toEqual({
          ok: false,
          reason: "out-of-date",
        });
        expect((await moveRow(tx, move.id)).status).toBe("OUT_OF_DATE");
        expect(await auditFor(tx, "route_move", move.id)).toEqual([
          {
            action: "route.move.out_of_date",
            after: { roundId, was: "AGREED" },
            actorId: manager.id,
          },
        ]);
      }
      expect(toDateString((await roundRow(tx, world.roundIds.r10!)).startDate)).toBe(SUN);
      expect((await roundRow(tx, world.roundIds.r12!)).teamId).toBe(world.teamA);

      // The other steps check the same way (r50's own team was archived).
      expect(await talkToClient(tx, manager, suggested.id)).toEqual({
        ok: false,
        reason: "out-of-date",
      });
      expect((await moveRow(tx, suggested.id)).status).toBe("OUT_OF_DATE");
      await expect(applyMove(tx, manager, changed.id, NOW)).rejects.toThrow(
        ROUTE_MESSAGES.moveWrongStep,
      );
    });
  });

  it("applyMove: refuses a move that is not agreed", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const move = await makeMove(tx, { roundId: world.roundIds.r10! });
      await expect(applyMove(tx, manager, move.id, NOW)).rejects.toThrow(
        ROUTE_MESSAGES.moveWrongStep,
      );
      expect((await moveRow(tx, move.id)).status).toBe("SUGGESTED");
    });
  });

  it("applyMove: an agreed date that has passed is applied from today", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const r10 = world.roundIds.r10!;
      // Agreed from Sunday 14 June, the day before NOW; applied on Monday 15 June.
      const late = await agreedMove(tx, world, { effectiveDate: fromDateString("2099-06-14") });

      expect(await applyMove(tx, manager, late.id, NOW)).toEqual({ ok: true });

      expect((await moveRow(tx, late.id)).status).toBe("APPLIED");
      expect(toDateString((await roundRow(tx, r10)).startDate)).toBe("2099-06-16");
      expect((await visitsOf(tx, world.propertyIds.r10!)).map((v) => v.date)).toEqual([
        "2099-06-16",
        "2099-06-23",
        "2099-06-30",
        "2099-07-07",
      ]);
    });
  });

  it("applyMove: applies once; a second try, even one that read the old status, writes nothing", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const move = await agreedMove(tx, world);
      await applyMove(tx, manager, move.id, NOW);
      const round = await roundRow(tx, world.roundIds.r10!);

      await expect(applyMove(tx, manager, move.id, NOW)).rejects.toThrow(
        ROUTE_MESSAGES.moveWrongStep,
      );
      await expect(applyMove(seesAgreed(tx), manager, move.id, NOW)).rejects.toThrow(
        ROUTE_MESSAGES.moveWrongStep,
      );

      expect((await moveRow(tx, move.id)).status).toBe("APPLIED");
      expect(await roundRow(tx, world.roundIds.r10!)).toEqual(round);
      const actions = (await auditFor(tx, "route_move", move.id)).map((a) => a.action);
      expect(actions).toEqual(["route.move.applied"]);
    });
  });

  it("applyMove: the round can be taken back to its old weekday afterwards", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const r10 = world.roundIds.r10!;
      const move = await agreedMove(tx, world);
      await applyMove(tx, manager, move.id, NOW);
      const moved = await tx.round.findUniqueOrThrow({
        where: { id: r10 },
        include: { items: { orderBy: { sortOrder: "asc" } } },
      });

      await updateRound(
        tx,
        manager,
        r10,
        {
          name: moved.name,
          teamId: moved.teamId,
          frequency: moved.frequency,
          startDate: MON,
          dayPosition: 1,
          items: moved.items.map((item) => item.description),
        },
        NOW,
      );

      expect(toDateString((await roundRow(tx, r10)).startDate)).toBe(MON);
      expect((await visitsOf(tx, world.propertyIds.r10!)).map((v) => v.date)).toEqual([
        "2099-06-15",
        "2099-06-22",
        "2099-06-29",
        "2099-07-06",
      ]);
    });
  });
  /** The dates of a round's visits after applying a move of it to `toWeekday` agreed from `effective`. */
  async function datesAfterApply(
    tx: Tx,
    world: World,
    round: "r10" | "r11",
    toWeekday: string,
    effective: string,
  ): Promise<string[]> {
    const move = await makeMove(tx, {
      roundId: world.roundIds[round]!,
      status: "AGREED",
      toWeekday,
      effectiveDate: fromDateString(effective),
    });
    expect(await applyMove(tx, manager, move.id, NOW)).toEqual({ ok: true });
    return (await visitsOf(tx, world.propertyIds[round]!)).map((v) => v.date);
  }

  // The change-over week has exactly one visit, on the new weekday, wherever in the week the agreed date falls.
  // The weeks start on Mondays 15, 22, 29 June and 6 July.
  it.each([
    ["on the old weekday (Monday 22 June)", "2099-06-22", ["2099-06-15", "2099-06-23"]],
    ["on the new weekday (Tuesday 23 June)", "2099-06-23", ["2099-06-15", "2099-06-23"]],
    ["mid-week (Thursday 25 June)", "2099-06-25", ["2099-06-15", "2099-06-22", "2099-06-30"]],
  ])("applyMove Monday to Tuesday, agreed %s: one visit a week", async (_name, effective, head) => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const dates = await datesAfterApply(tx, world, "r10", "Tuesday", effective);
      const tuesdays = ["2099-06-23", "2099-06-30", "2099-07-07"].filter((d) => d > head.at(-1)!);
      expect(dates).toEqual([...head, ...tuesdays]);
    });
  });

  it.each([
    ["on the old weekday (Tuesday 23 June)", "2099-06-23", ["2099-06-16", "2099-06-23"]],
    ["on the new weekday (Monday 22 June)", "2099-06-22", ["2099-06-16", "2099-06-22"]],
    ["mid-week (Thursday 25 June)", "2099-06-25", ["2099-06-16", "2099-06-23"]],
  ])("applyMove Tuesday to Monday, agreed %s: one visit a week", async (_name, effective, head) => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const dates = await datesAfterApply(tx, world, "r11", "Monday", effective);
      const mondays = ["2099-06-22", "2099-06-29", "2099-07-06"].filter((d) => d > head.at(-1)!);
      expect(dates).toEqual([...head, ...mondays]);
    });
  });

  it("applyMove: a fortnightly round has exactly one visit in its change-over week", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const r10 = world.roundIds.r10!;
      const row = await tx.round.findUniqueOrThrow({
        where: { id: r10 },
        include: { items: { orderBy: { sortOrder: "asc" } } },
      });
      await updateRound(
        tx,
        manager,
        r10,
        {
          name: row.name,
          teamId: row.teamId,
          frequency: "FORTNIGHTLY",
          startDate: MON,
          dayPosition: row.dayPosition,
          items: row.items.map((item) => item.description),
        },
        NOW,
      );
      // Its weeks are those of Mondays 22 June and 6 July.
      expect((await visitsOf(tx, world.propertyIds.r10!)).map((v) => v.date)).toEqual([
        "2099-06-22",
        "2099-07-06",
      ]);

      // Agreed from Tuesday 23 June: the Monday of that week goes, the Tuesday comes.
      const dates = await datesAfterApply(tx, world, "r10", "Tuesday", "2099-06-23");
      expect(dates).toEqual(["2099-06-23", "2099-07-07"]);
    });
  });

  it("a move the client is involved in survives Plan a day renumbering its round; a suggestion does not", async () => {
    await withRollback(async (tx) => {
      const world = await setUp(tx);
      const agreed = await agreedMove(tx, world);
      const talking = await makeMove(tx, {
        roundId: world.roundIds.r11!,
        status: "TO_DISCUSS",
        toWeekday: "Wednesday",
      });
      const suggested = await makeMove(tx, {
        roundId: world.roundIds.r12!,
        toWeekday: "Wednesday",
      });
      // What Plan a day writes: a new position, and so a new "last changed" time, on every round of the day.
      for (const roundId of [world.roundIds.r10!, world.roundIds.r11!, world.roundIds.r12!]) {
        await tx.round.update({
          where: { id: roundId },
          data: { dayPosition: 5, updatedAt: new Date("2099-06-15T09:00:00.000Z") },
        });
      }

      expect(await recordAgreed(tx, manager, talking.id, EFFECTIVE, NOW)).toEqual({ ok: true });
      expect(await applyMove(tx, manager, agreed.id, NOW)).toEqual({ ok: true });
      expect(await talkToClient(tx, manager, suggested.id)).toEqual({
        ok: false,
        reason: "out-of-date",
      });
      expect((await moveRow(tx, suggested.id)).status).toBe("OUT_OF_DATE");
    });
  });
});
