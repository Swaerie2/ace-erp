import { describe, expect, it } from "vitest";
import type { Prisma } from "../generated/prisma/client";
import { auditFor } from "../invoices/test-helpers";
import { fromDateString, toDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { createRound, updateRound } from "./rounds";
import type { RoundInput } from "./schemas";
import { syncVisits } from "./sync";
import { makeJobProperty, makeMonthlyAgreement, makeTeam, manager, tag } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
/** 10 days after NOW: a Thursday. */
const FROM = "2099-06-25";

const input = (teamId: string, over: Partial<RoundInput> = {}): RoundInput => ({
  name: `ZZ E2E Round ${tag()}`,
  teamId,
  frequency: "WEEKLY",
  startDate: "2099-06-15",
  dayPosition: 1,
  items: ["ZZ E2E Mow"],
  ...over,
});

async function setUp(tx: Tx) {
  const teamId = await makeTeam(tx);
  const otherTeam = await makeTeam(tx);
  const property = await makeJobProperty(tx);
  await makeMonthlyAgreement(tx, property);
  const data = input(teamId);
  const { id } = await createRound(tx, manager, property.propertyId, data, NOW);
  return { ...property, teamId, otherTeam, data, roundId: id };
}

async function visitsOf(tx: Tx, propertyId: string) {
  const rows = await tx.visit.findMany({
    where: { propertyId },
    orderBy: [{ date: "asc" }, { teamId: "asc" }, { id: "asc" }],
    include: { items: { orderBy: { sortOrder: "asc" } }, rounds: true },
  });
  return rows.map((visit) => ({
    id: visit.id,
    date: toDateString(visit.date),
    teamId: visit.teamId,
    status: visit.status,
    updatedAt: visit.updatedAt,
    work: visit.items.map((item) => item.description),
    roundIds: visit.rounds.map((link) => link.roundId).sort(),
  }));
}

describe.skipIf(!dbTestsEnabled)("updateRound with rebuildFrom", () => {
  it("leaves the visits before the date alone and rebuilds from it on a team change", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const before = await visitsOf(tx, s.propertyId);
      expect(before.map((v) => v.date)).toEqual([
        "2099-06-15",
        "2099-06-22",
        "2099-06-29",
        "2099-07-06",
      ]);

      await updateRound(tx, manager, s.roundId, { ...s.data, teamId: s.otherTeam }, NOW, {
        rebuildFrom: FROM,
      });

      const after = await visitsOf(tx, s.propertyId);
      // Before the date: the same rows, still linked, still the old team, not written.
      expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
      expect(after.slice(2).map((v) => [v.date, v.teamId, v.roundIds])).toEqual([
        ["2099-06-29", s.otherTeam, [s.roundId]],
        ["2099-07-06", s.otherTeam, [s.roundId]],
      ]);
      expect(await auditFor(tx, "round", s.roundId)).toContainEqual({
        action: "round.updated",
        after: { propertyId: s.propertyId, changed: ["teamId"] },
        actorId: manager.id,
      });
    });
  });

  it("keeps the old weekday before the date, and the new one from it, also on later refreshes", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const before = await visitsOf(tx, s.propertyId);

      // The first Tuesday on or after the date.
      await updateRound(tx, manager, s.roundId, { ...s.data, startDate: "2099-06-30" }, NOW, {
        rebuildFrom: FROM,
      });

      const after = await visitsOf(tx, s.propertyId);
      expect(after.map((v) => v.date)).toEqual([
        "2099-06-15",
        "2099-06-22",
        "2099-06-30",
        "2099-07-07",
      ]);
      expect(after.slice(0, 2)).toEqual(before.slice(0, 2));
      expect(after.slice(2).every((v) => v.roundIds[0] === s.roundId)).toBe(true);

      // A later refresh (today, then a week on) keeps the visits made under the old weekday.
      await syncVisits(tx, { propertyIds: [s.propertyId], now: NOW });
      expect(await visitsOf(tx, s.propertyId)).toEqual(after);
      await syncVisits(tx, {
        propertyIds: [s.propertyId],
        now: new Date("2099-06-22T08:00:00.000Z"),
      });
      const week = await visitsOf(tx, s.propertyId);
      expect(week.map((v) => v.date)).toEqual([
        "2099-06-15",
        "2099-06-22",
        "2099-06-30",
        "2099-07-07",
        "2099-07-14",
      ]);
      expect(week[1]).toEqual(after[1]);
    });
  });

  it("treats a date that is not after today as today", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const before = await visitsOf(tx, s.propertyId);
      await updateRound(tx, manager, s.roundId, { ...s.data, teamId: s.otherTeam }, NOW, {
        rebuildFrom: "2099-06-01",
      });
      const after = await visitsOf(tx, s.propertyId);
      expect(after.map((v) => [v.date, v.teamId])).toEqual(
        before.map((v) => [v.date, s.otherTeam]),
      );
      expect(after.some((v) => before.some((b) => b.id === v.id))).toBe(false);
    });
  });

  it("without the date, still takes the round off a skipped visit before a later start", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const skipped = (await visitsOf(tx, s.propertyId))[1]!;
      await tx.visit.update({ where: { id: skipped.id }, data: { status: "SKIPPED" } });

      await updateRound(tx, manager, s.roundId, { ...s.data, startDate: "2099-06-29" }, NOW);

      const after = await visitsOf(tx, s.propertyId);
      expect(after.map((v) => v.date)).toEqual(["2099-06-29", "2099-07-06"]);
      expect(await tx.visit.count({ where: { id: skipped.id } })).toBe(0);
      expect(
        await tx.visitRound.count({
          where: { roundId: s.roundId, roundDate: fromDateString("2099-06-22") },
        }),
      ).toBe(0);
    });
  });
});
