import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, manager, owner } from "../jobs/test-helpers";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { giveDay, makeNamedWorker, makeSheetRow } from "../wages/test-helpers";
import { listDays } from "./days";
import { FIXED_NOW } from "./test-helpers";

// FIXED_NOW is 2 March 2099, 07:00 in South Africa. The 1 to 15 March period holds both days used here.

describe.skipIf(!dbTestsEnabled)("listDays", () => {
  it("lists the days in the range, today included, with the trail and the lock", async () => {
    await withRollback(async (tx) => {
      const w = await makeNamedWorker(tx, "ZZ E2E Trail");
      await giveDay(tx, w, "2099-03-01");
      await giveDay(tx, w, "2099-03-02", "HALF");
      const day = await tx.attendance.findFirstOrThrow({
        where: { memberId: w.memberId, date: fromDateString("2099-03-01") },
        select: { id: true },
      });
      await tx.attendanceCorrection.create({
        data: {
          attendanceId: day.id,
          byId: manager.id,
          note: "ZZ E2E left early",
          before: { dayPart: "FULL" },
          after: { dayPart: "HALF" },
        },
      });

      const days = await listDays(tx, manager, { from: "2099-03-01", to: "2099-03-02" }, FIXED_NOW);
      const mine = days.filter((d) => d.memberId === w.memberId);
      expect(mine.map((d) => d.date)).toEqual(["2099-03-02", "2099-03-01"]);
      expect(mine.every((d) => d.locked === false)).toBe(true);
      expect(mine[0]!.trail).toEqual([]);
      expect(mine[1]!.trail).toHaveLength(1);
      expect(mine[1]!.trail[0]).toMatchObject({
        note: "ZZ E2E left early",
        changes: ["Day part: full day to half day"],
      });
      expect(typeof mine[1]!.trail[0]!.byName).toBe("string");
      expect(mine[1]!.trail[0]!.byName.length).toBeGreaterThan(0);
    });
  });

  it("marks a day locked once its period's sheet is approved or paid, never while a draft", async () => {
    await withRollback(async (tx) => {
      const w = await makeNamedWorker(tx, "ZZ E2E Lock");
      await giveDay(tx, w, "2099-03-02");
      const sheet = await makeSheetRow(tx, "2099-03-02");
      const range = { from: "2099-03-02", to: "2099-03-02" };
      const pick = async () =>
        (await listDays(tx, manager, range, FIXED_NOW)).find((d) => d.memberId === w.memberId)!;
      expect((await pick()).locked).toBe(false);
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: { status: "APPROVED", approvedAt: FIXED_NOW, approvedById: "ZZ E2E" },
        select: { id: true },
      });
      expect((await pick()).locked).toBe(true);
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: { status: "PAID", paidOn: fromDateString("2099-03-15"), paidById: "ZZ E2E" },
        select: { id: true },
      });
      expect((await pick()).locked).toBe(true);
    });
  });

  it("names a missing staff member safely and ignores corrections it cannot read", async () => {
    await withRollback(async (tx) => {
      const w = await makeNamedWorker(tx, "ZZ E2E Ghost");
      await giveDay(tx, w, "2099-03-02");
      const day = await tx.attendance.findFirstOrThrow({
        where: { memberId: w.memberId },
        select: { id: true },
      });
      await tx.attendanceCorrection.create({
        data: {
          attendanceId: day.id,
          byId: randomUUID(),
          note: "ZZ E2E ghost",
          before: "x",
          after: [1],
        },
      });
      const found = (
        await listDays(tx, owner, { from: "2099-03-02", to: "2099-03-02" }, FIXED_NOW)
      ).find((d) => d.memberId === w.memberId)!;
      expect(found.trail).toHaveLength(1);
      expect(found.trail[0]!.byName).toBe("Unknown");
      expect(found.trail[0]!.changes).toEqual([]);
    });
  });

  it("is for the owner and the manager only", async () => {
    await withRollback(async (tx) => {
      await expect(
        listDays(tx, crew, { from: "2099-03-02", to: "2099-03-02" }, FIXED_NOW),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
