import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, manager, owner } from "../jobs/test-helpers";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { addAdjustment } from "./adjustments";
import { WAGES_MESSAGES as W } from "./labels";
import { periodFor } from "./periods";
import { approveBlocker, ensureSheets, getSheet, listSheets, openPeriod } from "./sheet";
import {
  AFTER_MARCH,
  giveDay,
  giveRate,
  makeNamedWorker,
  makeSheetRow,
  MID_MARCH,
  setDefaultUif,
} from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("the pay sheet", () => {
  it("computes a draft live from days, rates and extra lines", async () => {
    await withRollback(async (tx) => {
      await setDefaultUif(tx);
      const anna = await makeNamedWorker(tx, "ZZ E2E Anna");
      const ben = await makeNamedWorker(tx, "ZZ E2E Ben");
      await giveRate(tx, anna.memberId, "2099-01-01", 35000);
      await giveRate(tx, ben.memberId, "2099-01-01", 35000);
      await giveRate(tx, ben.memberId, "2099-03-20", 40000);
      await giveDay(tx, anna, "2099-03-15"); // the earlier period: not counted
      await giveDay(tx, anna, "2099-03-16");
      await giveDay(tx, anna, "2099-03-17");
      await giveDay(tx, anna, "2099-03-18", "HALF");
      await giveDay(tx, ben, "2099-03-19");
      await giveDay(tx, ben, "2099-03-20");
      const sheet = await makeSheetRow(tx, "2099-03-20");
      await addAdjustment(tx, owner, {
        sheetId: sheet.id,
        memberId: anna.memberId,
        kind: "BONUS",
        amountCents: 20000,
        note: "Good work",
      });
      await addAdjustment(tx, owner, {
        sheetId: sheet.id,
        memberId: anna.memberId,
        kind: "ADVANCE",
        amountCents: 5000,
        note: "Taxi money",
      });

      const view = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(view.label).toBe("16 to 31 March 2099");
      expect(view.status).toBe("DRAFT");
      expect(view.payDate).toBe("2099-03-31");
      expect(view.lines.map((l) => l.workerName)).toEqual(["ZZ E2E Anna", "ZZ E2E Ben"]);
      const [a, b] = view.lines;
      expect([
        a!.fullDays,
        a!.halfDays,
        a!.daysPayCents,
        a!.extraGrossCents,
        a!.grossCents,
      ]).toEqual([2, 1, 87500, 20000, 107500]);
      expect([a!.uifEmployeeCents, a!.uifEmployerCents, a!.deductionsCents, a!.netCents]).toEqual([
        1075, 1075, 5000, 101425,
      ]);
      expect(a!.adjustments.map((x) => x.kind)).toEqual(["BONUS", "ADVANCE"]);
      expect([b!.daysPayCents, b!.grossCents, b!.uifEmployeeCents, b!.netCents]).toEqual([
        75000, 75000, 750, 74250,
      ]);
      expect(b!.dayDetail.map((d) => d.rateCents)).toEqual([35000, 40000]);
      expect(view.totals).toEqual({
        workers: 2,
        fullDays: 4,
        halfDays: 1,
        grossCents: 182500,
        uifEmployeeCents: 1825,
        uifEmployerCents: 1825,
        deductionsCents: 5000,
        netCents: 175675,
      });
      expect(view.approveBlock).toBeNull();
    });
  });

  it("counts flags without blocking", async () => {
    await withRollback(async (tx) => {
      const carl = await makeNamedWorker(tx, "ZZ E2E Carl");
      await giveRate(tx, carl.memberId, "2099-01-01");
      await giveDay(tx, carl, "2099-03-16", "FULL", {
        checkOutAt: null,
        checkOutKind: null,
        checkOutLat: null,
        checkOutLng: null,
      });
      await giveDay(tx, carl, "2099-03-17", "FULL", {
        checkInLat: null,
        checkInLng: null,
        checkInAccuracy: null,
        locationMissing: true,
      });
      const sheet = await makeSheetRow(tx, "2099-03-20");
      const line = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!.lines[0]!;
      expect(line.noCheckOutDays).toBe(1);
      expect(line.noLocationDays).toBe(1);
      expect(line.problems).toEqual([]);
    });
  });

  it("names a worked day with no rate and blocks approval", async () => {
    await withRollback(async (tx) => {
      const dan = await makeNamedWorker(tx, "ZZ E2E Dan");
      await giveDay(tx, dan, "2099-03-16");
      const sheet = await makeSheetRow(tx, "2099-03-20");
      const view = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(view.lines[0]!.missingRateDates).toEqual(["2099-03-16"]);
      expect(view.lines[0]!.problems).toEqual(["NO_RATE"]);
      expect(view.approveBlock).toBe(W.blockedNoRate);
    });
  });

  it("blocks approval when deductions make the pay negative", async () => {
    await withRollback(async (tx) => {
      const eve = await makeNamedWorker(tx, "ZZ E2E Eve");
      await giveRate(tx, eve.memberId, "2099-01-01", 10000);
      await giveDay(tx, eve, "2099-03-16");
      const sheet = await makeSheetRow(tx, "2099-03-20");
      await addAdjustment(tx, owner, {
        sheetId: sheet.id,
        memberId: eve.memberId,
        kind: "ADVANCE",
        amountCents: 20000,
        note: "Advance",
      });
      const view = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(view.lines[0]!.netCents).toBeLessThan(0);
      expect(view.lines[0]!.problems).toEqual(["NEGATIVE_NET"]);
      expect(view.approveBlock).toBe(W.blockedNegative);
    });
  });

  it("puts a worker with only an extra line on the sheet, and leaves out a worker with nothing", async () => {
    await withRollback(async (tx) => {
      const fay = await makeNamedWorker(tx, "ZZ E2E Fay");
      await makeNamedWorker(tx, "ZZ E2E Gus");
      const sheet = await makeSheetRow(tx, "2099-03-20");
      await addAdjustment(tx, owner, {
        sheetId: sheet.id,
        memberId: fay.memberId,
        kind: "BONUS",
        amountCents: 5000,
        note: "Thanks",
      });
      const view = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(view.lines.map((l) => l.workerName)).toEqual(["ZZ E2E Fay"]);
      expect(view.lines[0]!.grossCents).toBe(5000);
    });
  });

  it("will not approve before the period has ended, or an empty sheet", async () => {
    await withRollback(async (tx) => {
      const hal = await makeNamedWorker(tx, "ZZ E2E Hal");
      await giveRate(tx, hal.memberId, "2099-01-01");
      await giveDay(tx, hal, "2099-03-02");
      const sheet = await makeSheetRow(tx, "2099-03-02");
      expect((await getSheet(tx, owner, sheet.id, MID_MARCH))!.approveBlock).toBe(W.periodNotEnded);
      expect((await getSheet(tx, owner, sheet.id, AFTER_MARCH))!.approveBlock).toBeNull();
    });
    await withRollback(async (tx) => {
      const sheet = await makeSheetRow(tx, "2099-03-02");
      expect((await getSheet(tx, owner, sheet.id, AFTER_MARCH))!.approveBlock).toBe(W.emptySheet);
    });
    expect(
      approveBlocker({ status: "APPROVED", periodEnd: "2099-03-15", lines: [] }, "2099-04-01"),
    ).toBeNull();
  });

  it("returns null for an unknown or malformed sheet id", async () => {
    await withRollback(async (tx) => {
      expect(await getSheet(tx, owner, randomUUID(), AFTER_MARCH)).toBeNull();
      expect(await getSheet(tx, owner, "nope", AFTER_MARCH)).toBeNull();
    });
  });

  it("makes the current and previous period once, and lists newest first", async () => {
    await withRollback(async (tx) => {
      const now = new Date("2099-03-20T08:00:00.000Z");
      await ensureSheets(tx, owner, now);
      await ensureSheets(tx, owner, now);
      const starts = [periodFor("2099-03-02").start, periodFor("2099-03-20").start];
      const made = await tx.paySheet.findMany({
        where: { periodStart: { in: starts.map(fromDateString) } },
      });
      expect(made).toHaveLength(2);
      const listed = (await listSheets(tx, owner)).filter((s) => starts.includes(s.periodStart));
      expect(listed.map((s) => s.periodStart)).toEqual(["2099-03-16", "2099-03-01"]);
      expect(listed[0]!.status).toBe("DRAFT");
      expect(listed[0]!.netCents).toBeNull();
    });
  });

  it("opens an older period, but not a future one or one far back", async () => {
    await withRollback(async (tx) => {
      const now = new Date("2099-03-20T08:00:00.000Z");
      const { id } = await openPeriod(tx, owner, "2099-01-05", now);
      const again = await openPeriod(tx, owner, "2099-01-09", now);
      expect(again.id).toBe(id);
      expect((await getSheet(tx, owner, id, now))!.label).toBe("1 to 15 January 2099");
      await expect(openPeriod(tx, owner, "2099-04-01", now)).rejects.toThrow(W.badDate);
      await expect(openPeriod(tx, owner, "2090-01-01", now)).rejects.toThrow(W.badDate);
      await expect(openPeriod(tx, owner, "2099-02-30", now)).rejects.toThrow(W.badDate);
    });
  });

  it("is for the owner only", async () => {
    await withRollback(async (tx) => {
      const sheet = await makeSheetRow(tx);
      for (const who of [manager, crew]) {
        await expect(getSheet(tx, who, sheet.id)).rejects.toBeInstanceOf(ForbiddenError);
        await expect(listSheets(tx, who)).rejects.toBeInstanceOf(ForbiddenError);
        await expect(ensureSheets(tx, who)).rejects.toBeInstanceOf(ForbiddenError);
        await expect(openPeriod(tx, who, "2099-03-02")).rejects.toBeInstanceOf(ForbiddenError);
      }
    });
  });
});
