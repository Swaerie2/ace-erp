import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { correctDay } from "../attendance/corrections";
import { ATTENDANCE_MESSAGES as AM } from "../attendance/labels";
import { ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { crew, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { addAdjustment } from "./adjustments";
import { WAGES_MESSAGES as W } from "./labels";
import { approveSheet, markSheetPaid, reopenSheet } from "./lifecycle";
import { getSheet } from "./sheet";
import {
  AFTER_MARCH,
  giveDay,
  giveRate,
  makeNamedWorker,
  makeSheetRow,
  MID_MARCH,
  setDefaultUif,
} from "./test-helpers";

type Tx = Parameters<typeof giveRate>[0];

/** A sheet for 1 to 15 March 2099 with one worker on 3 full days at R350.00, ready to approve. */
async function readySheet(tx: Tx) {
  await setDefaultUif(tx);
  const w = await makeNamedWorker(tx, "ZZ E2E Mia");
  await giveRate(tx, w.memberId, "2099-01-01", 35000);
  await giveDay(tx, w, "2099-03-02");
  await giveDay(tx, w, "2099-03-03");
  await giveDay(tx, w, "2099-03-04");
  const sheet = await makeSheetRow(tx, "2099-03-02");
  return { w, sheet };
}

describe.skipIf(!dbTestsEnabled)("approve, mark paid and reopen", () => {
  it("approves: writes the frozen lines, sets the status and logs ids only", async () => {
    await withRollback(async (tx) => {
      const { w, sheet } = await readySheet(tx);
      await addAdjustment(tx, owner, {
        sheetId: sheet.id,
        memberId: w.memberId,
        kind: "ADVANCE",
        amountCents: 10000,
        note: "Advance",
      });
      const draft = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      const row = await tx.paySheet.findUniqueOrThrow({ where: { id: sheet.id } });
      expect(row.status).toBe("APPROVED");
      expect(row.approvedById).toBe(owner.id);
      expect(row.approvedAt).toEqual(AFTER_MARCH);
      const lines = await tx.paySheetLine.findMany({ where: { sheetId: sheet.id } });
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        memberId: w.memberId,
        workerName: "ZZ E2E Mia",
        jobTitle: "Garden worker",
        fullDays: 3,
        halfDays: 0,
        daysPayCents: 105000,
        grossCents: 105000,
        uifEmployeeCents: 1050,
        uifEmployerCents: 1050,
        deductionsCents: 10000,
        netCents: 93950,
      });
      expect(lines[0]!.dayDetail).toEqual([
        { date: "2099-03-02", part: "FULL", rateCents: 35000 },
        { date: "2099-03-03", part: "FULL", rateCents: 35000 },
        { date: "2099-03-04", part: "FULL", rateCents: 35000 },
      ]);
      const frozen = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(frozen.status).toBe("APPROVED");
      expect(frozen.totals).toEqual(draft.totals);
      expect(frozen.lines[0]!.adjustments).toHaveLength(1);
      const audit = await auditFor(tx, "pay_sheet", sheet.id);
      expect(audit.map((l) => l.action).sort()).toEqual([
        "wages.adjustment_added",
        "wages.sheet_approved",
      ]);
      const approved = audit.find((l) => l.action === "wages.sheet_approved")!;
      expect(approved.after).toEqual({ workers: 1 });
    });
  });

  it("keeps an approved sheet's figures when a rate changes afterwards", async () => {
    await withRollback(async (tx) => {
      const { w, sheet } = await readySheet(tx);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      await giveRate(tx, w.memberId, "2099-03-01", 99999);
      const view = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(view.totals.grossCents).toBe(105000);
    });
  });

  it("refuses to approve: before the period ends, with no rate, with negative pay, empty, or twice", async () => {
    await withRollback(async (tx) => {
      const { sheet } = await readySheet(tx);
      await expect(approveSheet(tx, owner, sheet.id, MID_MARCH)).rejects.toThrow(W.periodNotEnded);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      await expect(approveSheet(tx, owner, sheet.id, AFTER_MARCH)).rejects.toThrow(W.sheetNotDraft);
    });
    await withRollback(async (tx) => {
      const w = await makeNamedWorker(tx, "ZZ E2E Ned");
      await giveDay(tx, w, "2099-03-02");
      const sheet = await makeSheetRow(tx, "2099-03-02");
      await expect(approveSheet(tx, owner, sheet.id, AFTER_MARCH)).rejects.toThrow(W.blockedNoRate);
    });
    await withRollback(async (tx) => {
      const { w, sheet } = await readySheet(tx);
      await addAdjustment(tx, owner, {
        sheetId: sheet.id,
        memberId: w.memberId,
        kind: "FINE",
        amountCents: 500000,
        note: "Big",
      });
      await expect(approveSheet(tx, owner, sheet.id, AFTER_MARCH)).rejects.toThrow(
        W.blockedNegative,
      );
      expect(await tx.paySheetLine.count({ where: { sheetId: sheet.id } })).toBe(0);
    });
    await withRollback(async (tx) => {
      const sheet = await makeSheetRow(tx, "2099-03-02");
      await expect(approveSheet(tx, owner, sheet.id, AFTER_MARCH)).rejects.toThrow(W.emptySheet);
      await expect(approveSheet(tx, owner, randomUUID(), AFTER_MARCH)).rejects.toThrow(
        W.sheetNotFound,
      );
      await expect(approveSheet(tx, owner, "nope", AFTER_MARCH)).rejects.toThrow(W.sheetNotFound);
    });
  });

  it("marks an approved sheet paid on a date, and a paid sheet is final", async () => {
    await withRollback(async (tx) => {
      const { sheet } = await readySheet(tx);
      await expect(
        markSheetPaid(tx, owner, { sheetId: sheet.id, paidOn: "2099-03-15" }, AFTER_MARCH),
      ).rejects.toThrow(W.sheetNotApproved);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      await expect(
        markSheetPaid(tx, owner, { sheetId: sheet.id, paidOn: "2099-02-28" }, AFTER_MARCH),
      ).rejects.toThrow(W.badPayDate);
      await expect(
        markSheetPaid(tx, owner, { sheetId: sheet.id, paidOn: "2099-04-03" }, AFTER_MARCH),
      ).rejects.toThrow(W.badPayDate);
      await markSheetPaid(tx, owner, { sheetId: sheet.id, paidOn: "2099-03-15" }, AFTER_MARCH);
      const row = await tx.paySheet.findUniqueOrThrow({ where: { id: sheet.id } });
      expect(row.status).toBe("PAID");
      expect(row.paidById).toBe(owner.id);
      expect((await getSheet(tx, owner, sheet.id, AFTER_MARCH))!.paidOn).toBe("2099-03-15");
      await expect(
        markSheetPaid(tx, owner, { sheetId: sheet.id, paidOn: "2099-03-15" }, AFTER_MARCH),
      ).rejects.toThrow(W.sheetPaid);
      await expect(reopenSheet(tx, owner, { sheetId: sheet.id, reason: "Oops" })).rejects.toThrow(
        W.sheetPaid,
      );
      await expect(approveSheet(tx, owner, sheet.id, AFTER_MARCH)).rejects.toThrow(W.sheetPaid);
    });
  });

  it("reopens an approved sheet: frozen lines go, the reason is logged, attendance can change again", async () => {
    await withRollback(async (tx) => {
      const { w, sheet } = await readySheet(tx);
      await expect(
        reopenSheet(tx, owner, { sheetId: sheet.id, reason: "Not approved yet" }),
      ).rejects.toThrow(W.sheetNotApproved);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      const day = await tx.attendance.findFirstOrThrow({ where: { memberId: w.memberId } });
      await expect(
        correctDay(
          tx,
          manager,
          { attendanceId: day.id, dayPart: "HALF", checkOutAt: null, note: "Left at lunch" },
          AFTER_MARCH,
        ),
      ).rejects.toThrow(AM.periodLocked);

      await reopenSheet(tx, owner, { sheetId: sheet.id, reason: "  A day was a half day  " });
      const row = await tx.paySheet.findUniqueOrThrow({ where: { id: sheet.id } });
      expect(row.status).toBe("DRAFT");
      expect(row.approvedAt).toBeNull();
      expect(row.approvedById).toBeNull();
      expect(await tx.paySheetLine.count({ where: { sheetId: sheet.id } })).toBe(0);
      const audit = await auditFor(tx, "pay_sheet", sheet.id);
      const reopened = audit.find((l) => l.action === "wages.sheet_reopened")!;
      expect(reopened.after).toEqual({ reason: "A day was a half day" });

      await correctDay(
        tx,
        manager,
        { attendanceId: day.id, dayPart: "HALF", checkOutAt: null, note: "Left at lunch" },
        AFTER_MARCH,
      );
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      const again = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(again.lines[0]!.halfDays).toBe(1);
      expect(again.lines[0]!.daysPayCents).toBe(70000 + 17500);
    });
  });

  it("is for the owner only", async () => {
    await withRollback(async (tx) => {
      const { sheet } = await readySheet(tx);
      for (const who of [manager, crew]) {
        await expect(approveSheet(tx, who, sheet.id, AFTER_MARCH)).rejects.toBeInstanceOf(
          ForbiddenError,
        );
        await expect(
          markSheetPaid(tx, who, { sheetId: sheet.id, paidOn: "2099-03-15" }, AFTER_MARCH),
        ).rejects.toBeInstanceOf(ForbiddenError);
        await expect(
          reopenSheet(tx, who, { sheetId: sheet.id, reason: "x" }),
        ).rejects.toBeInstanceOf(ForbiddenError);
      }
    });
  });
});
