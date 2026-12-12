import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import {
  addProperty,
  auditFor,
  makeAcceptedQuote,
  onceOffQuoteLine,
  serviceLine,
} from "../invoices/test-helpers";
import { fromDateString, toDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import type { NotDoneInput } from "./schemas";
import { JOB_MESSAGES } from "./store";
import { syncVisits } from "./sync";
import {
  crew,
  makeJobProperty,
  makeMonthlyAgreement,
  makeRound,
  makeTeam,
  makeVisit,
  manager,
  owner,
  UNTOUCHED,
} from "./test-helpers";
import {
  cancelExtraVisit,
  createExtraVisit,
  getWeekBoard,
  listMissed,
  listOnceOffChoices,
  markMissed,
  moveVisit,
  reorderVisit,
  rescheduleVisit,
  skipVisit,
  unskipVisit,
  WEEK_BOARD_TIMEOUT_MS,
} from "./visits";

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
const A_WEEK_LATER = new Date("2099-06-22T08:00:00.000Z");
const TODAY = "2099-06-15";
const YESTERDAY = "2099-06-14";
const TOMORROW = "2099-06-16";
const RAIN: NotDoneInput = { reason: "RAIN", note: null };

/**
 * A made-up property with an accepted monthly agreement and a weekly Monday round, refreshed: visits on the
 * four Mondays from today. The round's "last changed" time is old, so a test can tell it was never written.
 */
async function setUp(tx: Tx) {
  const teamId = await makeTeam(tx);
  const property = await makeJobProperty(tx);
  await makeMonthlyAgreement(tx, property);
  const roundId = await makeRound(tx, {
    propertyId: property.propertyId,
    teamId,
    items: ["ZZ E2E Mow", "ZZ E2E Edge"],
  });
  await syncVisits(tx, { propertyIds: [property.propertyId], now: NOW });
  await tx.round.update({ where: { id: roundId }, data: { updatedAt: UNTOUCHED } });
  const rows = await tx.visit.findMany({
    where: { propertyId: property.propertyId },
    select: { id: true, date: true },
  });
  const on = (date: string) => {
    const found = rows.find((row) => toDateString(row.date) === date);
    if (!found) throw new Error(`No visit on ${date}.`);
    return found.id;
  };
  return { ...property, teamId, roundId, on };
}

/** Everything about a round that changing one of its visits must leave alone. */
async function roundState(tx: Tx, roundId: string) {
  const round = await tx.round.findUniqueOrThrow({
    where: { id: roundId },
    include: { items: { orderBy: { sortOrder: "asc" } } },
  });
  const links = await tx.visitRound.findMany({
    where: { roundId },
    orderBy: { roundDate: "asc" },
    select: { visitId: true, roundDate: true },
  });
  return { round, links };
}

async function visit(tx: Tx, id: string) {
  const row = await tx.visit.findUniqueOrThrow({
    where: { id },
    include: { items: { orderBy: { sortOrder: "asc" } }, rounds: true },
  });
  return { ...row, date: toDateString(row.date) };
}

const setVisit = (tx: Tx, id: string, data: Prisma.VisitUncheckedUpdateInput) =>
  tx.visit.update({ where: { id }, data });

/** Makes the "last changed" times old, so a test can tell whether anything is written afterwards. */
async function age(tx: Tx, visitIds: string[], teamIds: string[] = []) {
  await tx.visit.updateMany({ where: { id: { in: visitIds } }, data: { updatedAt: UNTOUCHED } });
  await tx.team.updateMany({ where: { id: { in: teamIds } }, data: { updatedAt: UNTOUCHED } });
}

async function untouched(tx: Tx, visitIds: string[], teamIds: string[] = []) {
  const visits = await tx.visit.findMany({ where: { id: { in: visitIds } } });
  expect(visits.map((v) => v.updatedAt)).toEqual(visitIds.map(() => UNTOUCHED));
  const teams = await tx.team.findMany({ where: { id: { in: teamIds } } });
  expect(teams.map((t) => t.updatedAt)).toEqual(teamIds.map(() => UNTOUCHED));
}

async function datesOf(tx: Tx, propertyId: string) {
  const rows = await tx.visit.findMany({
    where: { propertyId, status: { not: "CANCELLED" } },
    orderBy: { date: "asc" },
    select: { date: true },
  });
  return rows.map((row) => toDateString(row.date));
}

const addPhoto = (tx: Tx, visitId: string) =>
  tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      phase: "NOT_DONE",
      byteSize: 1000,
      thumbSize: 100,
      width: 10,
      height: 10,
    },
  });

const actions = (tx: Tx, id: string) => auditFor(tx, "visit", id);

describe.skipIf(!dbTestsEnabled)("visits", () => {
  it("are for the owner and managers only", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const v = s.on("2099-06-22");
      const where = { date: "2099-06-23", teamId: s.teamId };
      for (const attempt of [
        () => getWeekBoard(tx, crew, TODAY, NOW),
        () => moveVisit(tx, crew, v, where, NOW),
        () => reorderVisit(tx, crew, v, "down", NOW),
        () => skipVisit(tx, crew, v, NOW),
        () => unskipVisit(tx, crew, v, NOW),
        () =>
          createExtraVisit(
            tx,
            crew,
            { propertyId: s.propertyId, teamId: s.teamId, date: TODAY, items: ["ZZ E2E"] },
            NOW,
          ),
        () => listOnceOffChoices(tx, crew, s.propertyId),
        () => cancelExtraVisit(tx, crew, v, NOW),
        () => listMissed(tx, crew, { now: NOW }),
        () => markMissed(tx, crew, v, RAIN, NOW),
        () => rescheduleVisit(tx, crew, v, where, NOW),
      ]) {
        await expect(attempt()).rejects.toBeInstanceOf(ForbiddenError);
      }
      expect(await visit(tx, v)).toMatchObject({
        date: "2099-06-22",
        status: "PLANNED",
        adjusted: false,
      });
      expect(await tx.visit.count({ where: { propertyId: s.propertyId } })).toBe(4);
      expect(await actions(tx, v)).toEqual([]);
    });
  });

  it("show each team's week after refreshing the visits", async () => {
    await withRollback(async (tx) => {
      expect(WEEK_BOARD_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
      const teamId = await makeTeam(tx);
      const property = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: property.propertyId },
        data: { suburb: "ZZ E2E Suburb" },
      });
      await makeMonthlyAgreement(tx, property);
      await makeRound(tx, { propertyId: property.propertyId, teamId, dayPosition: 2 });
      const other = await makeJobProperty(tx);
      const add = (date: string, position: number, status: "PLANNED" | "CANCELLED" = "PLANNED") =>
        makeVisit(tx, { propertyId: other.propertyId, teamId, date, position, status });
      const first = await add(TODAY, 1);
      const secondAtTwo = await add(TODAY, 2);
      await add(TODAY, 1, "CANCELLED");
      const sunday = await add("2099-06-21", 1);
      await add("2099-06-22", 1);
      await add(YESTERDAY, 1);
      const quietTeam = await makeTeam(tx);
      const archivedQuiet = await makeTeam(tx, { archived: true });
      const archivedBusy = await makeTeam(tx, { archived: true });
      const skipped = await makeVisit(tx, {
        propertyId: other.propertyId,
        teamId: archivedBusy,
        date: TOMORROW,
        status: "SKIPPED",
      });

      // Any day of the week shows that week, Monday to Sunday.
      const board = await getWeekBoard(tx, manager, "2099-06-17", NOW);
      expect(board.days).toEqual([
        "2099-06-15",
        "2099-06-16",
        "2099-06-17",
        "2099-06-18",
        "2099-06-19",
        "2099-06-20",
        "2099-06-21",
      ]);
      const roundVisit = await tx.visit.findFirstOrThrow({
        where: { propertyId: property.propertyId, date: fromDateString(TODAY) },
      });
      const mine = board.teams.find((team) => team.id === teamId);
      expect(mine?.name).toMatch(/^ZZ E2E Team/);
      expect(Object.keys(mine!.days)).toEqual(board.days);
      // By position, then by when they were made: the round visit was made by the refresh, so it is last.
      expect(mine!.days[TODAY]!.map((card) => card.id)).toEqual([
        first,
        secondAtTwo,
        roundVisit.id,
      ]);
      expect(mine!.days["2099-06-21"]!.map((card) => card.id)).toEqual([sunday]);
      expect(mine!.days[TOMORROW]).toEqual([]);
      const names = await tx.property.findUniqueOrThrow({
        where: { id: property.propertyId },
        select: { label: true, customer: { select: { displayName: true } } },
      });
      expect(mine!.days[TODAY]![2]).toEqual({
        id: roundVisit.id,
        date: TODAY,
        position: 2,
        status: "PLANNED",
        source: "ROUND",
        adjusted: false,
        propertyLabel: names.label,
        customerName: names.customer.displayName,
        suburb: "ZZ E2E Suburb",
        itemCount: 1,
        joint: null,
        leadTeamName: null,
      });
      expect(mine!.days[TODAY]![0]!.suburb).toBeNull();

      const quiet = board.teams.find((team) => team.id === quietTeam);
      expect(quiet && Object.values(quiet.days).flat()).toEqual([]);
      expect(board.teams.find((team) => team.id === archivedQuiet)).toBeUndefined();
      const busy = board.teams.find((team) => team.id === archivedBusy);
      expect(busy?.days[TOMORROW]?.map((card) => card.id)).toEqual([skipped]);

      await expect(getWeekBoard(tx, owner, "2099-02-30", NOW)).rejects.toThrow(
        "Choose a valid date.",
      );
    });
  });

  it("shows a joint visit in every active team's column", async () => {
    await withRollback(async (tx) => {
      const lead = await makeTeam(tx, { name: "ZZ E2E Lead" });
      const other = await makeTeam(tx, { name: "ZZ E2E Other" });
      const gone = await makeTeam(tx, { name: "ZZ E2E Gone", archived: true });
      // An agreement and a Tuesday round, so the refresh keeps the round's link to the Tuesday visit.
      const property = await makeJobProperty(tx);
      const { propertyId } = property;
      await makeMonthlyAgreement(tx, property);
      const date = "2099-06-16";
      const visitId = await makeVisit(tx, {
        propertyId,
        teamId: lead,
        date,
        status: "PLANNED",
        position: 1,
      });
      const roundId = await makeRound(tx, { propertyId, teamId: lead, dayPosition: 2 });
      await tx.round.update({
        where: { id: roundId },
        data: { allTeams: true },
        select: { id: true },
      });
      await tx.visitRound.create({ data: { visitId, roundId, roundDate: fromDateString(date) } });

      const board = await getWeekBoard(tx, manager, "2099-06-15", NOW);
      const cardsOf = (teamId: string) =>
        board.teams.find((t) => t.id === teamId)?.days[date] ?? [];
      expect(cardsOf(lead).map((c) => [c.id, c.joint, c.leadTeamName])).toEqual([
        [visitId, "LEAD", "ZZ E2E Lead"],
      ]);
      expect(cardsOf(other).map((c) => [c.id, c.joint, c.leadTeamName])).toEqual([
        [visitId, "OTHER", "ZZ E2E Lead"],
      ]);
      expect(cardsOf(gone)).toEqual([]);
      expect(Object.keys(board.teams.find((t) => t.id === other)!)).toEqual(["id", "name", "days"]);
    });
  });

  it("orders a team's own visits and a joint copy together by position, then when they were made", async () => {
    await withRollback(async (tx) => {
      const lead = await makeTeam(tx, { name: "ZZ E2E Lead" });
      const other = await makeTeam(tx, { name: "ZZ E2E Other" });
      const date = "2099-06-17";
      const joint = await makeJobProperty(tx);
      await makeMonthlyAgreement(tx, joint);
      const jointId = await makeVisit(tx, {
        propertyId: joint.propertyId,
        teamId: lead,
        date,
        position: 2,
      });
      const roundId = await makeRound(tx, {
        propertyId: joint.propertyId,
        teamId: lead,
        dayPosition: 3,
      });
      await tx.round.update({
        where: { id: roundId },
        data: { allTeams: true },
        select: { id: true },
      });
      await tx.visitRound.create({
        data: { visitId: jointId, roundId, roundDate: fromDateString(date) },
      });
      const { propertyId } = await makeJobProperty(tx);
      const own = (position: number) =>
        makeVisit(tx, { propertyId, teamId: other, date, position });
      const last = await own(3);
      const second = await own(1);
      const older = await own(1);
      // The same position as `second`, but made long before it, so it comes first.
      await tx.visit.update({ where: { id: older }, data: { createdAt: UNTOUCHED } });

      const board = await getWeekBoard(tx, manager, TODAY, NOW);
      const column = board.teams.find((t) => t.id === other)!.days[date]!;
      expect(column.map((c) => [c.id, c.position, c.joint])).toEqual([
        [older, 1, null],
        [second, 1, null],
        [jointId, 2, "OTHER"],
        [last, 3, null],
      ]);
    });
  });

  it("marks an ordinary visit as not joint", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const { propertyId } = await makeJobProperty(tx);
      const visitId = await makeVisit(tx, {
        propertyId,
        teamId,
        date: TOMORROW,
        status: "PLANNED",
      });
      const board = await getWeekBoard(tx, manager, TODAY, NOW);
      const card = board.teams
        .find((t) => t.id === teamId)!
        .days[TOMORROW]!.find((c) => c.id === visitId)!;
      expect(card.joint).toBeNull();
      expect(card.leadTeamName).toBeNull();
    });
  });

  it("move a visit to another day and team without changing its round, and keep it there", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const otherTeam = await makeTeam(tx);
      const other = await makeJobProperty(tx);
      await makeVisit(tx, {
        propertyId: other.propertyId,
        teamId: otherTeam,
        date: "2099-06-24",
        position: 4,
      });
      const v = s.on("2099-06-22");
      const before = await roundState(tx, s.roundId);

      await moveVisit(tx, manager, v, { date: "2099-06-24", teamId: otherTeam }, NOW);
      expect(await visit(tx, v)).toMatchObject({
        date: "2099-06-24",
        teamId: otherTeam,
        position: 5,
        status: "PLANNED",
        adjusted: true,
      });
      expect(await roundState(tx, s.roundId)).toEqual(before);
      expect(await actions(tx, v)).toEqual([
        expect.objectContaining({
          action: "visit.moved",
          after: { propertyId: s.propertyId, teamId: otherTeam },
        }),
      ]);

      // The round's date is not made again, today or a week later.
      await syncVisits(tx, { propertyIds: [s.propertyId], now: NOW });
      expect(await datesOf(tx, s.propertyId)).toEqual([
        "2099-06-15",
        "2099-06-24",
        "2099-06-29",
        "2099-07-06",
      ]);
      await syncVisits(tx, { propertyIds: [s.propertyId], now: A_WEEK_LATER });
      expect(await datesOf(tx, s.propertyId)).toEqual([
        "2099-06-15",
        "2099-06-24",
        "2099-06-29",
        "2099-07-06",
        "2099-07-13",
      ]);
      expect(await visit(tx, v)).toMatchObject({ date: "2099-06-24", teamId: otherTeam });
    });
  });

  it("move a skipped visit as it is, and write nothing when it stays where it is", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const v = s.on("2099-06-22");
      await setVisit(tx, v, { status: "SKIPPED" });
      await moveVisit(tx, manager, v, { date: "2099-06-23", teamId: s.teamId }, NOW);
      expect(await visit(tx, v)).toMatchObject({
        date: "2099-06-23",
        status: "SKIPPED",
        adjusted: true,
        position: 1,
      });

      await age(tx, [v], [s.teamId]);
      const audits = (await actions(tx, v)).length;
      await moveVisit(tx, manager, v, { date: "2099-06-23", teamId: s.teamId }, NOW);
      await untouched(tx, [v], [s.teamId]);
      expect(await actions(tx, v)).toHaveLength(audits);
    });
  });

  it("refuse to move a visit that is past, started or finished, or to an archived team", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const archived = await makeTeam(tx, { archived: true });
      const where = { date: "2099-06-23", teamId: s.teamId };
      const make = (date: string, status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED") =>
        makeVisit(tx, { propertyId: s.propertyId, teamId: s.teamId, date, status });
      const arrived = await make(TODAY, "PLANNED");
      await setVisit(tx, arrived, { arrivedAt: NOW });
      const photographed = await make(TODAY, "PLANNED");
      await addPhoto(tx, photographed);
      const refused = [
        await make(YESTERDAY, "PLANNED"),
        await make(TODAY, "IN_PROGRESS"),
        await make(TOMORROW, "COMPLETED"),
        await make(TOMORROW, "CANCELLED"),
        arrived,
        photographed,
      ];
      await age(tx, refused);
      for (const id of refused) {
        await expect(moveVisit(tx, manager, id, where, NOW)).rejects.toThrow(
          JOB_MESSAGES.visitNotOpen,
        );
      }
      await untouched(tx, refused);

      const v = s.on("2099-06-22");
      await expect(
        moveVisit(tx, manager, v, { date: "2099-06-23", teamId: archived }, NOW),
      ).rejects.toThrow(JOB_MESSAGES.teamArchived);
      await expect(
        moveVisit(tx, manager, v, { date: YESTERDAY, teamId: s.teamId }, NOW),
      ).rejects.toThrow("Choose today or a later date.");
      await expect(moveVisit(tx, manager, randomUUID(), where, NOW)).rejects.toThrow(
        JOB_MESSAGES.visitNotFound,
      );
      expect(await visit(tx, v)).toMatchObject({ date: "2099-06-22", adjusted: false });
    });
  });

  it("reorder a team's day, numbering it again, without changing the round", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const day = "2099-06-22";
      const r = s.on(day);
      const other = await makeJobProperty(tx);
      const add = (position: number, status: "PLANNED" | "CANCELLED" = "PLANNED") =>
        makeVisit(tx, {
          propertyId: other.propertyId,
          teamId: s.teamId,
          date: day,
          position,
          status,
        });
      const x1 = await add(2);
      const cancelled = await add(3, "CANCELLED");
      const x2 = await add(5);
      const before = await roundState(tx, s.roundId);
      const order = async () => {
        const rows = await tx.visit.findMany({
          where: { teamId: s.teamId, date: fromDateString(day), status: { not: "CANCELLED" } },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
          select: { id: true, position: true },
        });
        return rows.map((row) => [row.id, row.position]);
      };

      await reorderVisit(tx, manager, x2, "up", NOW);
      expect(await order()).toEqual([
        [r, 1],
        [x2, 2],
        [x1, 3],
      ]);
      expect(await actions(tx, x2)).toEqual([
        expect.objectContaining({ action: "visit.reordered", after: { teamId: s.teamId } }),
      ]);

      // Already first or last: nothing to write.
      await age(tx, [r, x1, x2, cancelled], [s.teamId]);
      await reorderVisit(tx, manager, r, "up", NOW);
      await reorderVisit(tx, manager, x1, "down", NOW);
      await untouched(tx, [r, x1, x2, cancelled], [s.teamId]);

      await reorderVisit(tx, manager, r, "down", NOW);
      expect(await order()).toEqual([
        [x2, 1],
        [r, 2],
        [x1, 3],
      ]);
      expect((await visit(tx, cancelled)).position).toBe(3);
      expect((await visit(tx, r)).adjusted).toBe(false);
      expect(await roundState(tx, s.roundId)).toEqual(before);

      const past = await makeVisit(tx, {
        propertyId: s.propertyId,
        teamId: s.teamId,
        date: YESTERDAY,
      });
      await expect(reorderVisit(tx, manager, past, "up", NOW)).rejects.toThrow(
        JOB_MESSAGES.dayPast,
      );
      await expect(reorderVisit(tx, manager, cancelled, "up", NOW)).rejects.toThrow(
        JOB_MESSAGES.visitNotOpen,
      );
    });
  });

  it("skip a visit and put it back without changing the round", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const v = s.on("2099-06-22");
      const before = await roundState(tx, s.roundId);

      await skipVisit(tx, manager, v, NOW);
      expect(await visit(tx, v)).toMatchObject({ status: "SKIPPED", adjusted: true });
      await age(tx, [v]);
      await skipVisit(tx, manager, v, NOW);
      await untouched(tx, [v]);

      // The refresh leaves a skipped visit alone and does not make its date again.
      await syncVisits(tx, { propertyIds: [s.propertyId], now: NOW });
      expect(await datesOf(tx, s.propertyId)).toEqual([
        "2099-06-15",
        "2099-06-22",
        "2099-06-29",
        "2099-07-06",
      ]);

      await unskipVisit(tx, manager, v, NOW);
      expect(await visit(tx, v)).toMatchObject({ status: "PLANNED", adjusted: true });
      await age(tx, [v]);
      await unskipVisit(tx, manager, v, NOW);
      await untouched(tx, [v]);
      expect((await actions(tx, v)).map((a) => a.action)).toEqual([
        "visit.skipped",
        "visit.unskipped",
      ]);
      expect(await roundState(tx, s.roundId)).toEqual(before);

      const past = await makeVisit(tx, {
        propertyId: s.propertyId,
        teamId: s.teamId,
        date: YESTERDAY,
      });
      const started = await makeVisit(tx, {
        propertyId: s.propertyId,
        teamId: s.teamId,
        date: TODAY,
        status: "IN_PROGRESS",
      });
      const pastSkipped = await makeVisit(tx, {
        propertyId: s.propertyId,
        teamId: s.teamId,
        date: YESTERDAY,
        status: "SKIPPED",
      });
      await expect(skipVisit(tx, manager, past, NOW)).rejects.toThrow(JOB_MESSAGES.visitNotOpen);
      await expect(skipVisit(tx, manager, started, NOW)).rejects.toThrow(JOB_MESSAGES.visitNotOpen);
      await expect(unskipVisit(tx, manager, pastSkipped, NOW)).rejects.toThrow(
        JOB_MESSAGES.visitNotOpen,
      );
    });
  });

  it("add an extra job by hand, last in the team's day", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const property = await makeJobProperty(tx, { status: "PAUSED" });
      const other = await makeJobProperty(tx);
      await makeVisit(tx, { propertyId: other.propertyId, teamId, date: TOMORROW, position: 3 });
      const input = {
        propertyId: property.propertyId,
        teamId,
        date: TOMORROW,
        items: ["ZZ E2E Remove the stump", "ZZ E2E Clear the path"],
      };
      const { id } = await createExtraVisit(tx, manager, input, NOW);
      const row = await visit(tx, id);
      expect(row).toMatchObject({
        propertyId: property.propertyId,
        teamId,
        date: TOMORROW,
        position: 4,
        status: "PLANNED",
        source: "EXTRA",
        adjusted: false,
        sourceQuoteId: null,
        rescheduledFromId: null,
        createdById: manager.id,
      });
      expect(row.rounds).toEqual([]);
      expect(row.items.map((i) => [i.sortOrder, i.description, i.roundId, i.done])).toEqual([
        [1, "ZZ E2E Remove the stump", null, null],
        [2, "ZZ E2E Clear the path", null, null],
      ]);
      const audit = await actions(tx, id);
      expect(audit).toEqual([
        expect.objectContaining({
          action: "visit.created",
          after: { propertyId: property.propertyId, teamId, items: 2, sourceQuoteId: null },
        }),
      ]);
      expect(JSON.stringify(audit)).not.toContain("stump");
    });
  });

  it("refuse an extra job for an archived or anonymised customer, an archived property or team, or a past day", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const archivedTeam = await makeTeam(tx, { archived: true });
      const fine = await makeJobProperty(tx);
      const archivedCustomer = await makeJobProperty(tx, { status: "ARCHIVED" });
      const anonymised = await makeJobProperty(tx);
      await tx.customer.update({
        where: { id: anonymised.customerId },
        data: { anonymisedAt: NOW },
      });
      const archivedProperty = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: archivedProperty.propertyId },
        data: { archivedAt: NOW },
      });
      const extra = (propertyId: string, over: { teamId?: string; date?: string } = {}) =>
        createExtraVisit(
          tx,
          manager,
          { propertyId, teamId, date: TOMORROW, items: ["ZZ E2E work"], ...over },
          NOW,
        );
      await expect(extra(archivedCustomer.propertyId)).rejects.toThrow(
        JOB_MESSAGES.customerArchived,
      );
      await expect(extra(anonymised.propertyId)).rejects.toThrow(JOB_MESSAGES.customerAnonymised);
      await expect(extra(archivedProperty.propertyId)).rejects.toThrow(
        JOB_MESSAGES.propertyArchived,
      );
      await expect(extra(fine.propertyId, { teamId: archivedTeam })).rejects.toThrow(
        JOB_MESSAGES.teamArchived,
      );
      await expect(extra(fine.propertyId, { date: YESTERDAY })).rejects.toThrow(
        "Choose today or a later date.",
      );
      await expect(extra(randomUUID())).rejects.toThrow(JOB_MESSAGES.propertyNotFound);
      const ids = [fine, archivedCustomer, anonymised, archivedProperty].map((p) => p.propertyId);
      expect(await tx.visit.count({ where: { propertyId: { in: ids } } })).toBe(0);
    });
  });

  it("add a job from an accepted once-off quote, keeping the work typed", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const property = await makeJobProperty(tx);
      const { quoteId } = await makeAcceptedQuote(tx, {
        ...property,
        startDate: null,
        lines: [onceOffQuoteLine(50000, "ZZ E2E Clean-up")],
      });
      const input = (sourceQuoteId: string) => ({
        propertyId: property.propertyId,
        teamId,
        date: TOMORROW,
        items: ["ZZ E2E Clean-up, front only"],
        sourceQuoteId,
      });
      const { id } = await createExtraVisit(tx, manager, input(quoteId), NOW);
      const row = await visit(tx, id);
      expect(row.sourceQuoteId).toBe(quoteId);
      expect(row.items.map((i) => i.description)).toEqual(["ZZ E2E Clean-up, front only"]);
      expect((await actions(tx, id))[0]?.after).toEqual({
        propertyId: property.propertyId,
        teamId,
        items: 1,
        sourceQuoteId: quoteId,
      });

      const elsewhere = await addProperty(tx, property.customerId);
      const otherProperty = await makeAcceptedQuote(tx, {
        customerId: property.customerId,
        propertyId: elsewhere,
        startDate: null,
        lines: [onceOffQuoteLine(50000)],
      });
      const monthlyOnly = await makeMonthlyAgreement(tx, property);
      const notAccepted = await makeAcceptedQuote(tx, {
        ...property,
        startDate: null,
        lines: [onceOffQuoteLine(50000)],
      });
      await tx.quote.update({
        where: { id: notAccepted.quoteId },
        data: { status: "ISSUED", acceptedAt: null },
      });
      for (const bad of [
        otherProperty.quoteId,
        monthlyOnly.quoteId,
        notAccepted.quoteId,
        randomUUID(),
        "not an id",
      ]) {
        await expect(createExtraVisit(tx, manager, input(bad), NOW)).rejects.toThrow(
          JOB_MESSAGES.quoteNotOnceOff,
        );
      }
      expect(await tx.visit.count({ where: { propertyId: property.propertyId } })).toBe(1);
    });
  });

  it("offer the accepted once-off quotes of a property, with their once-off work", async () => {
    await withRollback(async (tx) => {
      const property = await makeJobProperty(tx);
      await makeMonthlyAgreement(tx, property);
      const onceOffOptional = (description: string, chosen: boolean) => ({
        lineKind: "OPTIONAL" as const,
        billing: "ONCE_OFF" as const,
        frequency: null,
        description,
        amountCents: 1000,
        chosen,
      });
      const { quoteId } = await makeAcceptedQuote(tx, {
        ...property,
        startDate: null,
        lines: [
          onceOffQuoteLine(1000, "ZZ E2E  Clean-up\nback"),
          serviceLine(1000, "ZZ E2E Monthly mow"),
          onceOffOptional("ZZ E2E Chosen extra", true),
          onceOffOptional("ZZ E2E Not chosen", false),
          onceOffQuoteLine(1000, "zz e2e clean-up back"),
        ],
      });
      const issued = await makeAcceptedQuote(tx, {
        ...property,
        startDate: null,
        lines: [onceOffQuoteLine(1000)],
      });
      await tx.quote.update({ where: { id: issued.quoteId }, data: { status: "ISSUED" } });
      const elsewhere = await addProperty(tx, property.customerId);
      await makeAcceptedQuote(tx, {
        customerId: property.customerId,
        propertyId: elsewhere,
        startDate: null,
        lines: [onceOffQuoteLine(1000)],
      });

      const choices = await listOnceOffChoices(tx, manager, property.propertyId);
      expect(choices).toEqual([
        {
          quoteId,
          reference: expect.stringMatching(/^QUO-2099-\d{4,}$/),
          acceptedAt: expect.any(Date),
          lines: ["ZZ E2E Clean-up back", "ZZ E2E Chosen extra"],
        },
      ]);
      await expect(listOnceOffChoices(tx, manager, randomUUID())).rejects.toThrow(
        JOB_MESSAGES.propertyNotFound,
      );
    });
  });

  it("cancel an extra job that has not started, and only such a job", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const make = (date: string, status: "PLANNED" | "IN_PROGRESS" = "PLANNED") =>
        makeVisit(tx, { propertyId: s.propertyId, teamId: s.teamId, date, status });
      const extra = await make(TOMORROW);
      await cancelExtraVisit(tx, manager, extra, NOW);
      expect((await visit(tx, extra)).status).toBe("CANCELLED");
      expect((await actions(tx, extra)).map((a) => a.action)).toEqual(["visit.cancelled"]);
      await age(tx, [extra]);
      await cancelExtraVisit(tx, manager, extra, NOW);
      await untouched(tx, [extra]);

      const roundVisit = s.on("2099-06-22");
      await expect(cancelExtraVisit(tx, manager, roundVisit, NOW)).rejects.toThrow(
        JOB_MESSAGES.notExtraVisit,
      );
      for (const id of [await make(TODAY, "IN_PROGRESS"), await make(YESTERDAY)]) {
        await expect(cancelExtraVisit(tx, manager, id, NOW)).rejects.toThrow(
          JOB_MESSAGES.visitNotOpen,
        );
      }
      expect((await visit(tx, roundVisit)).status).toBe("PLANNED");
    });
  });

  it("list missed and unrecorded visits", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const property = await makeJobProperty(tx);
      const make = (
        date: string,
        status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "MISSED" | "SKIPPED" | "CANCELLED",
        extra: Prisma.VisitUncheckedUpdateInput = {},
      ) =>
        makeVisit(tx, { propertyId: property.propertyId, teamId, date, status }).then(
          async (id) => {
            await setVisit(tx, id, extra);
            return id;
          },
        );
      const rained = await make("2099-06-10", "MISSED", {
        notDoneReason: "RAIN",
        notDoneNote: "ZZ E2E Flooded",
      });
      const noReason = await make("2099-06-11", "MISSED");
      const edge = await make("2099-03-17", "MISSED", { notDoneReason: "TRUCK" });
      const tooOld = await make("2099-03-16", "MISSED", { notDoneReason: "TRUCK" });
      const rescheduled = await make("2099-06-12", "MISSED", { notDoneReason: "TRUCK" });
      await makeVisit(tx, {
        propertyId: property.propertyId,
        teamId,
        date: TOMORROW,
        source: "RESCHEDULE",
      }).then((id) => setVisit(tx, id, { rescheduledFromId: rescheduled }));
      const notRecorded = await make(YESTERDAY, "PLANNED");
      const started = await make("2099-06-01", "IN_PROGRESS");
      const longAgo = await make("2099-01-05", "PLANNED");
      await make(TODAY, "PLANNED");
      await make(YESTERDAY, "COMPLETED");
      await make(YESTERDAY, "SKIPPED");
      await make(YESTERDAY, "CANCELLED");
      expect(tooOld).toBeDefined();

      const mine = (await listMissed(tx, manager, { now: NOW })).filter(
        (m) => m.propertyId === property.propertyId,
      );
      expect(mine.map((m) => [m.id, m.reasonText])).toEqual([
        [notRecorded, "Not recorded"],
        [noReason, "No reason given"],
        [rained, "Rain"],
        [started, "Not recorded"],
        [edge, "Truck problem"],
        [longAgo, "Not recorded"],
      ]);
      const names = await tx.property.findUniqueOrThrow({
        where: { id: property.propertyId },
        select: { label: true, customer: { select: { displayName: true } } },
      });
      const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
      expect(mine[2]).toEqual({
        id: rained,
        date: "2099-06-10",
        teamId,
        teamName: team.name,
        propertyId: property.propertyId,
        propertyLabel: names.label,
        customerName: names.customer.displayName,
        suburb: null,
        status: "MISSED",
        source: "EXTRA",
        reason: "RAIN",
        note: "ZZ E2E Flooded",
        reasonText: "Rain",
      });
    });
  });

  it("mark a visit of today or earlier missed, once", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const before = await roundState(tx, s.roundId);
      const today = s.on(TODAY);
      await markMissed(tx, manager, today, RAIN, NOW);
      expect(await visit(tx, today)).toMatchObject({
        status: "MISSED",
        notDoneReason: "RAIN",
        notDoneNote: null,
      });
      expect(await roundState(tx, s.roundId)).toEqual(before);
      await age(tx, [today]);
      await markMissed(tx, manager, today, { reason: "TRUCK", note: null }, NOW);
      await untouched(tx, [today]);
      expect((await visit(tx, today)).notDoneReason).toBe("RAIN");

      const make = (date: string, status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "SKIPPED") =>
        makeVisit(tx, { propertyId: s.propertyId, teamId: s.teamId, date, status });
      const started = await make("2099-06-10", "IN_PROGRESS");
      await markMissed(tx, manager, started, { reason: "OTHER", note: "ZZ E2E Gate stuck" }, NOW);
      expect(await visit(tx, started)).toMatchObject({
        status: "MISSED",
        notDoneReason: "OTHER",
        notDoneNote: "ZZ E2E Gate stuck",
      });
      const audit = await actions(tx, started);
      expect(audit).toEqual([
        expect.objectContaining({
          action: "visit.missed",
          after: { propertyId: s.propertyId, reason: "OTHER" },
        }),
      ]);
      expect(JSON.stringify(audit)).not.toContain("Gate");

      for (const id of [
        await make(TOMORROW, "PLANNED"),
        await make(YESTERDAY, "COMPLETED"),
        await make(YESTERDAY, "SKIPPED"),
      ]) {
        await expect(markMissed(tx, manager, id, RAIN, NOW)).rejects.toThrow(
          JOB_MESSAGES.cannotMarkMissed,
        );
      }
      const planned = await make(YESTERDAY, "PLANNED");
      await expect(
        markMissed(tx, manager, planned, { reason: "OTHER", note: null }, NOW),
      ).rejects.toThrow("Say what happened.");
      expect((await visit(tx, planned)).status).toBe("PLANNED");
    });
  });

  it("reschedule a missed visit once, copying its work with the ticks cleared", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const otherTeam = await makeTeam(tx);
      const missed = s.on(TODAY);
      await setVisit(tx, missed, { status: "MISSED", notDoneReason: "TRUCK" });
      const items = (await visit(tx, missed)).items;
      await tx.visitItem.update({ where: { id: items[0]!.id }, data: { done: true } });
      await tx.visitItem.update({
        where: { id: items[1]!.id },
        data: { done: false, undoneReason: "ZZ E2E Too wet" },
      });
      const before = await roundState(tx, s.roundId);

      const { id } = await rescheduleVisit(
        tx,
        manager,
        missed,
        { date: "2099-06-17", teamId: otherTeam },
        NOW,
      );
      const made = await visit(tx, id);
      expect(made).toMatchObject({
        propertyId: s.propertyId,
        teamId: otherTeam,
        date: "2099-06-17",
        position: 1,
        status: "PLANNED",
        source: "RESCHEDULE",
        adjusted: false,
        rescheduledFromId: missed,
        createdById: manager.id,
      });
      expect(made.rounds).toEqual([]);
      expect(
        made.items.map((i) => [i.sortOrder, i.description, i.roundId, i.done, i.undoneReason]),
      ).toEqual([
        [1, "ZZ E2E Mow", null, null, null],
        [2, "ZZ E2E Edge", null, null, null],
      ]);
      expect(await visit(tx, missed)).toMatchObject({ status: "MISSED", notDoneReason: "TRUCK" });
      expect(await roundState(tx, s.roundId)).toEqual(before);
      expect(await actions(tx, missed)).toEqual([
        expect.objectContaining({
          action: "visit.rescheduled",
          after: { propertyId: s.propertyId, newVisitId: id, teamId: otherTeam },
        }),
      ]);

      await expect(
        rescheduleVisit(tx, manager, missed, { date: "2099-06-18", teamId: s.teamId }, NOW),
      ).rejects.toThrow(JOB_MESSAGES.alreadyRescheduled);
      expect(await tx.visit.count({ where: { rescheduledFromId: missed } })).toBe(1);
    });
  });

  it("reschedule a past planned visit, which is then missed, and refuse other states", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const archivedTeam = await makeTeam(tx, { archived: true });
      const property = await makeJobProperty(tx);
      const make = (date: string, status: "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "MISSED") =>
        makeVisit(tx, { propertyId: property.propertyId, teamId, date, status });
      const where = { date: TOMORROW, teamId };

      const past = await make(YESTERDAY, "PLANNED");
      const { id } = await rescheduleVisit(tx, manager, past, where, NOW);
      expect(await visit(tx, past)).toMatchObject({ status: "MISSED", notDoneReason: null });
      expect((await visit(tx, id)).rescheduledFromId).toBe(past);

      for (const bad of [
        await make(TODAY, "PLANNED"),
        await make(TOMORROW, "PLANNED"),
        await make(YESTERDAY, "IN_PROGRESS"),
        await make(YESTERDAY, "COMPLETED"),
      ]) {
        await expect(rescheduleVisit(tx, manager, bad, where, NOW)).rejects.toThrow(
          JOB_MESSAGES.cannotReschedule,
        );
      }
      const missed = await make(YESTERDAY, "MISSED");
      await expect(
        rescheduleVisit(tx, manager, missed, { date: TOMORROW, teamId: archivedTeam }, NOW),
      ).rejects.toThrow(JOB_MESSAGES.teamArchived);
      await tx.customer.update({
        where: { id: property.customerId },
        data: { status: "ARCHIVED", archivedAt: NOW },
      });
      await expect(rescheduleVisit(tx, manager, missed, where, NOW)).rejects.toThrow(
        JOB_MESSAGES.customerArchived,
      );
      expect(await tx.visit.count({ where: { rescheduledFromId: missed } })).toBe(0);
    });
  });

  it("put a missed visit back on the list when its rescheduled job is cancelled", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const property = await makeJobProperty(tx);
      const missed = await makeVisit(tx, {
        propertyId: property.propertyId,
        teamId,
        date: YESTERDAY,
        status: "MISSED",
      });
      const listed = async () =>
        (await listMissed(tx, manager, { now: NOW })).some((m) => m.id === missed);
      const where = { date: TOMORROW, teamId };
      const first = await rescheduleVisit(tx, manager, missed, where, NOW);
      expect(await listed()).toBe(false);

      await cancelExtraVisit(tx, manager, first.id, NOW);
      expect(await visit(tx, first.id)).toMatchObject({
        status: "CANCELLED",
        rescheduledFromId: null,
      });
      expect((await actions(tx, first.id))[0]?.after).toEqual({
        propertyId: property.propertyId,
        rescheduledFromId: missed,
      });
      expect(await listed()).toBe(true);
      const second = await rescheduleVisit(tx, manager, missed, where, NOW);
      expect((await visit(tx, second.id)).rescheduledFromId).toBe(missed);
    });
  });
});
