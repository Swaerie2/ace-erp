import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getDb } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { replaceAgreement } from "../invoices/test-helpers";
import { fromDateString, toDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { removeRoundsFromVisits, syncVisits } from "./sync";
import {
  makeJobProperty,
  makeMonthlyAgreement,
  makeRound,
  makeTeam,
  makeVisit,
  UNTOUCHED,
} from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
const A_WEEK_LATER = new Date("2099-06-22T08:00:00.000Z");
/** The Mondays of the 28 days from NOW. The made-up rounds start on Monday 5 January 2099. */
const MONDAYS = ["2099-06-15", "2099-06-22", "2099-06-29", "2099-07-06"];

const sync = (tx: Tx, propertyIds: string[], now: Date = NOW) =>
  syncVisits(tx, { propertyIds, now });

/** A made-up property with an accepted monthly agreement, and a team: everything a round needs. */
async function setUp(tx: Tx, opts: { agreementStart?: string } = {}) {
  const teamId = await makeTeam(tx);
  const property = await makeJobProperty(tx);
  const { quoteId } = await makeMonthlyAgreement(tx, {
    ...property,
    ...(opts.agreementStart ? { startDate: opts.agreementStart } : {}),
  });
  return { ...property, teamId, quoteId };
}

async function visitsOf(tx: Tx, propertyId: string) {
  const rows = await tx.visit.findMany({
    where: { propertyId },
    orderBy: [{ date: "asc" }, { teamId: "asc" }, { id: "asc" }],
    include: {
      items: { orderBy: { sortOrder: "asc" } },
      rounds: { orderBy: { roundDate: "asc" } },
    },
  });
  return rows.map((visit) => ({
    id: visit.id,
    date: toDateString(visit.date),
    teamId: visit.teamId,
    status: visit.status,
    source: visit.source,
    adjusted: visit.adjusted,
    position: visit.position,
    updatedAt: visit.updatedAt,
    work: visit.items.map((item) => item.description),
    itemRounds: visit.items.map((item) => item.roundId),
    roundIds: visit.rounds.map((link) => link.roundId).sort(),
    roundDates: visit.rounds.map((link) => toDateString(link.roundDate)),
  }));
}

const datesOf = async (tx: Tx, propertyId: string) =>
  (await visitsOf(tx, propertyId)).map((visit) => visit.date);

async function visitOn(tx: Tx, propertyId: string, date: string) {
  const found = (await visitsOf(tx, propertyId)).filter((visit) => visit.date === date);
  expect(found, date).toHaveLength(1);
  return found[0]!;
}

const setVisit = (tx: Tx, id: string, data: Prisma.VisitUncheckedUpdateInput) =>
  tx.visit.update({ where: { id }, data });

const setCustomer = (tx: Tx, id: string, data: Prisma.CustomerUncheckedUpdateInput) =>
  tx.customer.update({ where: { id }, data });

const endRoundRow = (tx: Tx, id: string) =>
  tx.round.update({ where: { id }, data: { endedAt: NOW } });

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

/**
 * The transaction, except that `before` runs just before the refresh's third look at the rounds, which is
 * the one made after its locks. It stands in for another person whose change commits at that moment.
 */
function changingBeforeThirdRead(tx: Tx, before: () => Promise<unknown>): Tx {
  let reads = 0;
  const rounds = new Proxy(tx.round, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (name !== "findMany" || typeof value !== "function") {
        return typeof value === "function" ? value.bind(target) : value;
      }
      return async (args: unknown) => {
        reads += 1;
        if (reads === 3) await before();
        return (value as (a: unknown) => Promise<unknown>).call(target, args);
      };
    },
  });
  return new Proxy(tx, {
    get(target, name) {
      if (name === "round") return rounds;
      const value: unknown = Reflect.get(target, name);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

/** Asks for a property's job lock on a second connection, in a statement of its own. */
async function freeElsewhere(propertyId: string) {
  const rows = await getDb().$queryRaw<{ free: boolean }[]>`
    select pg_try_advisory_xact_lock(hashtextextended(${propertyId}, 6)) as free`;
  return rows[0]?.free;
}

describe.skipIf(!dbTestsEnabled)("the visit refresh", () => {
  it("makes the visits of the 28 days from today", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const otherTeam = await makeTeam(tx);
      const mondays = await makeRound(tx, {
        propertyId: s.propertyId,
        teamId: s.teamId,
        dayPosition: 3,
        items: ["ZZ E2E Mow", "ZZ E2E Edge"],
      });
      const sundays = await makeRound(tx, {
        propertyId: s.propertyId,
        teamId: otherTeam,
        startDate: "2099-01-04",
      });

      await sync(tx, [s.propertyId]);

      const visits = await visitsOf(tx, s.propertyId);
      const of = (roundId: string) => visits.filter((v) => v.roundIds.includes(roundId));
      expect(of(mondays).map((v) => v.date)).toEqual(MONDAYS);
      // Today is day 1, so day 28 is Sunday 12 July; Monday 13 July is not in the window yet.
      expect(of(sundays).map((v) => v.date)).toEqual([
        "2099-06-21",
        "2099-06-28",
        "2099-07-05",
        "2099-07-12",
      ]);
      expect(visits).toHaveLength(8);
      expect(of(mondays)[0]).toMatchObject({
        teamId: s.teamId,
        status: "PLANNED",
        source: "ROUND",
        adjusted: false,
        position: 3,
        work: ["ZZ E2E Mow", "ZZ E2E Edge"],
        itemRounds: [mondays, mondays],
        roundDates: ["2099-06-15"],
      });

      // A week later the window has moved on by one visit of each round; the old ones stay.
      await sync(tx, [s.propertyId], A_WEEK_LATER);
      const later = await datesOf(tx, s.propertyId);
      expect(later).toHaveLength(10);
      expect(later).toContain("2099-06-15");
      expect(later).toContain("2099-07-13");
      expect(later).toContain("2099-07-19");
    });
  });

  it("adds and writes nothing when run again", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });
      await sync(tx, [s.propertyId]);
      await tx.visit.updateMany({
        where: { propertyId: s.propertyId },
        data: { updatedAt: UNTOUCHED },
      });
      await tx.team.update({ where: { id: s.teamId }, data: { updatedAt: UNTOUCHED } });
      const before = await visitsOf(tx, s.propertyId);

      await sync(tx, [s.propertyId]);

      expect(await visitsOf(tx, s.propertyId)).toEqual(before);
      expect((await tx.team.findUniqueOrThrow({ where: { id: s.teamId } })).updatedAt).toEqual(
        UNTOUCHED,
      );
    });
  });

  it("takes the property lock only when there is something to do", async () => {
    await withRollback(async (tx) => {
      const idle = await setUp(tx);
      await sync(tx, [idle.propertyId]);
      expect(await freeElsewhere(idle.propertyId)).toBe(true);

      const busy = await setUp(tx);
      await makeRound(tx, { propertyId: busy.propertyId, teamId: busy.teamId });
      await sync(tx, [busy.propertyId]);
      expect(await freeElsewhere(busy.propertyId)).toBe(false);
    });
  });

  it("looks only at the properties asked for, or at all of them", async () => {
    await withRollback(async (tx) => {
      const first = await setUp(tx);
      const second = await setUp(tx);
      await makeRound(tx, { propertyId: first.propertyId, teamId: first.teamId });
      await makeRound(tx, { propertyId: second.propertyId, teamId: second.teamId });

      await sync(tx, []);
      expect(await datesOf(tx, first.propertyId)).toEqual([]);
      await sync(tx, [first.propertyId]);
      expect(await datesOf(tx, first.propertyId)).toEqual(MONDAYS);
      expect(await datesOf(tx, second.propertyId)).toEqual([]);

      // Every property: safe here only because the whole transaction is rolled back.
      await syncVisits(tx, { now: NOW });
      expect(await datesOf(tx, second.propertyId)).toEqual(MONDAYS);
      expect(await datesOf(tx, first.propertyId)).toEqual(MONDAYS);
    });
  });

  it("puts one team's rounds that fall together into one visit with all their work", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const base = { propertyId: s.propertyId, teamId: s.teamId };
      const second = await makeRound(tx, { ...base, dayPosition: 2, items: ["ZZ A1", "ZZ A2"] });
      const first = await makeRound(tx, { ...base, dayPosition: 1, items: ["ZZ B1"] });

      await sync(tx, [s.propertyId]);

      let visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.date)).toEqual(MONDAYS);
      for (const visit of visits) {
        expect(visit.position).toBe(1);
        expect(visit.work).toEqual(["ZZ B1", "ZZ A1", "ZZ A2"]);
        expect(visit.itemRounds).toEqual([first, second, second]);
        expect(visit.roundIds).toEqual([first, second].sort());
      }

      // A round added afterwards joins the visits that are there, after their work.
      await makeRound(tx, { ...base, frequency: "FORTNIGHTLY", items: ["ZZ C1"] });
      await sync(tx, [s.propertyId]);
      visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.date)).toEqual(MONDAYS);
      expect(visits.map((v) => v.work.at(-1))).toEqual(["ZZ A2", "ZZ C1", "ZZ A2", "ZZ C1"]);
      expect(visits[1]?.work).toEqual(["ZZ B1", "ZZ A1", "ZZ A2", "ZZ C1"]);
    });
  });

  it("makes separate visits for separate teams", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const otherTeam = await makeTeam(tx);
      await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId, items: ["ZZ One"] });
      await makeRound(tx, { propertyId: s.propertyId, teamId: otherTeam, items: ["ZZ Two"] });

      await sync(tx, [s.propertyId]);

      const visits = await visitsOf(tx, s.propertyId);
      expect(visits).toHaveLength(8);
      expect(visits.filter((v) => v.teamId === s.teamId).map((v) => v.work)).toEqual(
        MONDAYS.map(() => ["ZZ One"]),
      );
      expect(visits.filter((v) => v.teamId === otherTeam).map((v) => v.work)).toEqual(
        MONDAYS.map(() => ["ZZ Two"]),
      );
    });
  });

  it("joins only a planned round visit that nobody moved", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const base = { propertyId: s.propertyId, teamId: s.teamId, items: ["ZZ Other"] };
      const extra = await makeVisit(tx, { ...base, date: "2099-06-15", source: "EXTRA" });
      const moved = await makeVisit(tx, { ...base, date: "2099-06-22", source: "ROUND" });
      await setVisit(tx, moved, { adjusted: true });
      const skipped = await makeVisit(tx, {
        ...base,
        date: "2099-06-29",
        source: "ROUND",
        status: "SKIPPED",
      });
      const photographed = await makeVisit(tx, { ...base, date: "2099-07-06", source: "ROUND" });
      await addPhoto(tx, photographed);
      await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });

      await sync(tx, [s.propertyId]);

      const visits = await visitsOf(tx, s.propertyId);
      expect(visits).toHaveLength(8);
      for (const id of [extra, moved, skipped, photographed]) {
        expect(visits.find((v) => v.id === id)?.work).toEqual(["ZZ Other"]);
      }
    });
  });

  type StopSetup = Awaited<ReturnType<typeof setUp>> & { roundId: string };
  // One transaction per cause: all of them in one rolled-back transaction ran past its time limit.
  const stopCauses: [string, (tx: Tx, s: StopSetup) => Promise<unknown>][] = [
    ["round ended", (tx, s) => endRoundRow(tx, s.roundId)],
    [
      "property archived",
      (tx, s) => tx.property.update({ where: { id: s.propertyId }, data: { archivedAt: NOW } }),
    ],
    ["customer paused", (tx, s) => setCustomer(tx, s.customerId, { status: "PAUSED" })],
    ["customer a lead", (tx, s) => setCustomer(tx, s.customerId, { status: "LEAD" })],
    ["customer archived", (tx, s) => setCustomer(tx, s.customerId, { status: "ARCHIVED" })],
    ["customer anonymised", (tx, s) => setCustomer(tx, s.customerId, { anonymisedAt: NOW })],
    [
      "agreement ended",
      (tx, s) => tx.quote.update({ where: { id: s.quoteId }, data: { agreementEndedAt: NOW } }),
    ],
    [
      "acceptance reversed",
      (tx, s) => tx.quote.update({ where: { id: s.quoteId }, data: { status: "ISSUED" } }),
    ],
    [
      "no monthly work left",
      (tx, s) =>
        tx.quoteLine.updateMany({
          where: { quoteId: s.quoteId },
          data: { billing: "ONCE_OFF" },
        }),
    ],
  ];

  it.each(stopCauses)(
    "takes a round off untouched visits when it stops running: %s",
    async (cause, stop) => {
      await withRollback(async (tx) => {
        const s = await setUp(tx);
        const roundId = await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });
        await sync(tx, [s.propertyId]);
        expect(await datesOf(tx, s.propertyId), cause).toEqual(MONDAYS);
        await stop(tx, { ...s, roundId });
        await sync(tx, [s.propertyId]);
        expect(await datesOf(tx, s.propertyId), cause).toEqual([]);
        expect(await tx.visitRound.count({ where: { roundId } }), cause).toBe(0);
      });
    },
  );

  it("leaves started and past visits exactly as they are", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const roundId = await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });
      await sync(tx, [s.propertyId]);
      const [started, done, photographed, missed] = await visitsOf(tx, s.propertyId);
      await setVisit(tx, started!.id, { status: "IN_PROGRESS", arrivedAt: NOW });
      await setVisit(tx, done!.id, { status: "COMPLETED" });
      await addPhoto(tx, photographed!.id);
      await setVisit(tx, missed!.id, { status: "MISSED" });
      const past = await makeVisit(tx, {
        propertyId: s.propertyId,
        teamId: s.teamId,
        date: "2099-06-08",
        source: "ROUND",
      });
      await tx.visitRound.create({
        data: { visitId: past, roundId, roundDate: fromDateString("2099-06-08") },
      });
      await tx.visitItem.updateMany({ where: { visitId: past }, data: { roundId } });
      const before = await visitsOf(tx, s.propertyId);

      await endRoundRow(tx, roundId);
      await sync(tx, [s.propertyId]);

      expect(await visitsOf(tx, s.propertyId)).toEqual(before);
      expect(before).toHaveLength(5);
    });
  });

  it("removes moved and skipped visits too, and keeps the other rounds' work on a shared visit", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const base = { propertyId: s.propertyId, teamId: s.teamId };
      const ending = await makeRound(tx, { ...base, items: ["ZZ Ending"] });
      const staying = await makeRound(tx, { ...base, dayPosition: 2, items: ["ZZ Staying"] });
      const tuesdays = await makeRound(tx, { ...base, startDate: "2099-01-06" });
      await sync(tx, [s.propertyId]);
      const moved = await visitOn(tx, s.propertyId, "2099-06-16");
      await setVisit(tx, moved.id, { date: fromDateString("2099-06-18"), adjusted: true });
      const skipped = await visitOn(tx, s.propertyId, "2099-06-23");
      await setVisit(tx, skipped.id, { status: "SKIPPED", adjusted: true });

      await endRoundRow(tx, ending);
      await endRoundRow(tx, tuesdays);
      await sync(tx, [s.propertyId]);

      const visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.date)).toEqual(MONDAYS);
      for (const visit of visits) {
        expect(visit.work).toEqual(["ZZ Staying"]);
        expect(visit.roundIds).toEqual([staying]);
      }
    });
  });

  it("cancels an archived customer's untouched extra and rescheduled visits, and nobody else's", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const paused = await setUp(tx);
      const base = { propertyId: s.propertyId, teamId: s.teamId };
      const extra = await makeVisit(tx, { ...base, date: "2099-06-15" });
      const again = await makeVisit(tx, {
        ...base,
        date: "2099-09-01",
        source: "RESCHEDULE",
        status: "SKIPPED",
      });
      const past = await makeVisit(tx, { ...base, date: "2099-06-14" });
      const started = await makeVisit(tx, { ...base, date: "2099-06-16", status: "IN_PROGRESS" });
      const photographed = await makeVisit(tx, { ...base, date: "2099-06-17" });
      await addPhoto(tx, photographed);
      const elsewhere = await makeVisit(tx, {
        propertyId: paused.propertyId,
        teamId: paused.teamId,
        date: "2099-06-18",
      });
      await setCustomer(tx, s.customerId, { status: "ARCHIVED" });
      await setCustomer(tx, paused.customerId, { status: "PAUSED" });

      await sync(tx, [s.propertyId, paused.propertyId]);

      const status = async (id: string) =>
        (await tx.visit.findUniqueOrThrow({ where: { id } })).status;
      expect(await status(extra)).toBe("CANCELLED");
      expect(await status(again)).toBe("CANCELLED");
      expect(await status(past)).toBe("PLANNED");
      expect(await status(started)).toBe("IN_PROGRESS");
      expect(await status(photographed)).toBe("PLANNED");
      expect(await status(elsewhere)).toBe("PLANNED");
      expect(await tx.visitItem.count({ where: { visitId: extra } })).toBe(1);

      await tx.visit.update({ where: { id: extra }, data: { updatedAt: UNTOUCHED } });
      await sync(tx, [s.propertyId, paused.propertyId]);
      expect((await tx.visit.findUniqueOrThrow({ where: { id: extra } })).updatedAt).toEqual(
        UNTOUCHED,
      );
    });
  });

  it("brings the visits back when a paused or archived customer is active again", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });
      await sync(tx, [s.propertyId]);
      for (const status of ["PAUSED", "ARCHIVED"] as const) {
        await setCustomer(tx, s.customerId, { status });
        await sync(tx, [s.propertyId]);
        expect(await datesOf(tx, s.propertyId), status).toEqual([]);
        await setCustomer(tx, s.customerId, { status: "ACTIVE" });
        await sync(tx, [s.propertyId]);
        expect(await datesOf(tx, s.propertyId), status).toEqual(MONDAYS);
      }
    });
  });

  it("runs from the later of the round's start and the agreement's start, keeping the round's cycle", async () => {
    await withRollback(async (tx) => {
      const lateAgreement = await setUp(tx, { agreementStart: "2099-06-23" });
      await makeRound(tx, {
        propertyId: lateAgreement.propertyId,
        teamId: lateAgreement.teamId,
      });
      const fortnightly = await setUp(tx, { agreementStart: "2099-06-25" });
      await makeRound(tx, {
        propertyId: fortnightly.propertyId,
        teamId: fortnightly.teamId,
        frequency: "FORTNIGHTLY",
      });
      const lateRound = await setUp(tx);
      await makeRound(tx, {
        propertyId: lateRound.propertyId,
        teamId: lateRound.teamId,
        startDate: "2099-06-29",
      });

      await sync(tx, [lateAgreement.propertyId, fortnightly.propertyId, lateRound.propertyId]);

      expect(await datesOf(tx, lateAgreement.propertyId)).toEqual(["2099-06-29", "2099-07-06"]);
      expect(await datesOf(tx, fortnightly.propertyId)).toEqual(["2099-07-06"]);
      expect(await datesOf(tx, lateRound.propertyId)).toEqual(["2099-06-29", "2099-07-06"]);
    });
  });

  it("follows an agreement that was reversed and replaced by one starting later", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const roundId = await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });
      await sync(tx, [s.propertyId]);
      const today = await visitOn(tx, s.propertyId, "2099-06-15");
      await setVisit(tx, today.id, { status: "IN_PROGRESS", arrivedAt: NOW });
      const moved = await visitOn(tx, s.propertyId, "2099-06-22");
      await setVisit(tx, moved.id, { date: fromDateString("2099-07-01"), adjusted: true });
      const kept = [
        await visitOn(tx, s.propertyId, "2099-06-29"),
        await visitOn(tx, s.propertyId, "2099-07-06"),
      ];

      await tx.quote.update({ where: { id: s.quoteId }, data: { status: "ISSUED" } });
      const next = await makeMonthlyAgreement(tx, { ...s, startDate: "2099-06-29" });
      await sync(tx, [s.propertyId]);

      // The started visit stays; the moved one (its round date is 22 June) goes; later ones are not remade.
      const visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.id)).toEqual([today.id, ...kept.map((v) => v.id)]);

      // An earlier start again: the date that was taken away comes back.
      await tx.quote.update({
        where: { id: next.quoteId },
        data: { acceptedStartDate: fromDateString("2099-01-01") },
      });
      await sync(tx, [s.propertyId]);
      expect(await datesOf(tx, s.propertyId)).toEqual(MONDAYS);
      expect(await tx.visitRound.count({ where: { roundId } })).toBe(4);
    });
  });

  it("keeps an agreement in force until the one that replaced it starts", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const roundId = await makeRound(tx, {
        propertyId: s.propertyId,
        teamId: s.teamId,
        items: ["ZZ E2E Mow"],
      });
      await sync(tx, [s.propertyId]);
      const before = await visitsOf(tx, s.propertyId);
      expect(before.map((v) => v.date)).toEqual(MONDAYS);

      // Replaced by an agreement starting next month, then that one by another: this month stays.
      const next = await makeMonthlyAgreement(tx, { ...s, startDate: "2099-07-01" });
      await replaceAgreement(tx, s.quoteId, next.quoteId);
      await sync(tx, [s.propertyId]);
      expect(await visitsOf(tx, s.propertyId)).toEqual(before);
      const last = await makeMonthlyAgreement(tx, { ...s, startDate: "2099-07-06" });
      await replaceAgreement(tx, next.quoteId, last.quoteId);
      await sync(tx, [s.propertyId]);
      expect(await visitsOf(tx, s.propertyId)).toEqual(before);
      expect(before.map((v) => v.work)).toEqual(MONDAYS.map(() => ["ZZ E2E Mow"]));
      expect(await tx.visitRound.count({ where: { roundId } })).toBe(4);
    });
  });

  it("does not let an agreement replaced before it started keep anything", async () => {
    await withRollback(async (tx) => {
      // The old agreement was to start after the start of the one that replaced it: it never was in force,
      // so it extends nothing and the round runs from the replacement's start.
      const other = await setUp(tx, { agreementStart: "2099-07-06" });
      await makeRound(tx, { propertyId: other.propertyId, teamId: other.teamId });
      const replacement = await makeMonthlyAgreement(tx, { ...other, startDate: "2099-06-29" });
      await replaceAgreement(tx, other.quoteId, replacement.quoteId);
      await sync(tx, [other.propertyId]);
      expect(await datesOf(tx, other.propertyId)).toEqual(["2099-06-29", "2099-07-06"]);
    });
  });

  it("leaves visits it did not lock to the next refresh", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });
      await sync(tx, [s.propertyId]);
      const before = await visitsOf(tx, s.propertyId);
      // A new Tuesday round gives the refresh something to do, so it locks, but none of the Monday visits.
      await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId, startDate: "2099-01-06" });

      // The customer is paused after the locks were taken: nothing unlocked is touched, nothing is added.
      const paused = changingBeforeThirdRead(tx, () =>
        setCustomer(tx, s.customerId, { status: "PAUSED" }),
      );
      await syncVisits(paused, { propertyIds: [s.propertyId], now: NOW });
      expect(await visitsOf(tx, s.propertyId)).toEqual(
        before.map((visit) => ({ ...visit, updatedAt: expect.any(Date) })),
      );

      await sync(tx, [s.propertyId]);
      expect(await datesOf(tx, s.propertyId)).toEqual([]);
    });
  });

  it("gives a new visit to a round whose date shared a visit with a round that stopped", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const base = { propertyId: s.propertyId, teamId: s.teamId };
      const stopping = await makeRound(tx, { ...base, items: ["ZZ Stopping"] });
      await sync(tx, [s.propertyId]);
      const old = await visitsOf(tx, s.propertyId);
      // Round B needs the same dates; round A stops: its visits are taken off and joined at once.
      const joining = await makeRound(tx, { ...base, items: ["ZZ Joining"] });
      await endRoundRow(tx, stopping);

      await sync(tx, [s.propertyId]);

      const visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => [v.date, v.work, v.roundIds])).toEqual(
        MONDAYS.map((date) => [date, ["ZZ Joining"], [joining]]),
      );
      expect(visits.map((v) => v.id)).not.toContain(old[0]!.id);
    });
  });

  it("leaves a date to the next refresh when its joinable visit appeared after the locks", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const roundId = await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });
      let other = "";
      const racing = changingBeforeThirdRead(tx, async () => {
        other = await makeVisit(tx, {
          propertyId: s.propertyId,
          teamId: s.teamId,
          date: "2099-06-15",
          source: "ROUND",
          items: ["ZZ Other"],
        });
      });

      await syncVisits(racing, { propertyIds: [s.propertyId], now: NOW });

      let visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => [v.date, v.roundIds])).toEqual([
        ["2099-06-15", []],
        ...MONDAYS.slice(1).map((date) => [date, [roundId]]),
      ]);
      expect(visits[0]).toMatchObject({ id: other, work: ["ZZ Other"] });

      // The next refresh joins it, so the date still has one visit.
      await sync(tx, [s.propertyId]);
      visits = await visitsOf(tx, s.propertyId);
      expect(visits.map((v) => v.date)).toEqual(MONDAYS);
      expect(visits[0]).toMatchObject({ id: other, work: ["ZZ Other", "ZZ E2E work"] });
    });
  });

  it("never takes a round off a visit that has started, even when asked to", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const roundId = await makeRound(tx, { propertyId: s.propertyId, teamId: s.teamId });
      await sync(tx, [s.propertyId]);
      const [started, photographed, untouched] = await visitsOf(tx, s.propertyId);
      await setVisit(tx, started!.id, { status: "IN_PROGRESS", arrivedAt: NOW });
      await addPhoto(tx, photographed!.id);

      const { changed, deleted } = await removeRoundsFromVisits(
        tx,
        [started!, photographed!, untouched!].map((v) => ({ visitId: v.id, roundId })),
        "2099-06-15",
      );

      expect(changed).toBe(1);
      expect(deleted).toEqual([untouched!.id]);
      const after = await visitsOf(tx, s.propertyId);
      expect(after.map((v) => v.id)).toEqual([started!.id, photographed!.id, after[2]!.id]);
      expect(after.slice(0, 2).map((v) => [v.roundIds, v.work])).toEqual([
        [[roundId], ["ZZ E2E work"]],
        [[roundId], ["ZZ E2E work"]],
      ]);
      expect(after.map((v) => v.date)).not.toContain(untouched!.date);
    });
  });

  it("gives an archived team nothing", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const archived = await makeTeam(tx, { archived: true });
      await makeRound(tx, { propertyId: s.propertyId, teamId: archived });

      await sync(tx, [s.propertyId]);

      expect(await datesOf(tx, s.propertyId)).toEqual([]);
      expect((await tx.team.findUniqueOrThrow({ where: { id: archived } })).updatedAt).toEqual(
        UNTOUCHED,
      );
      expect(await freeElsewhere(s.propertyId)).toBe(true);
    });
  });
});
