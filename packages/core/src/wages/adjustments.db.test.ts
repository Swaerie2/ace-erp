import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { crew, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { addAdjustment, removeAdjustment } from "./adjustments";
import { WAGES_MESSAGES as W } from "./labels";
import { makeNamedWorker, makeSheetRow } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("pay lines (extra pay and deductions)", () => {
  it("adds and removes a line on a draft, logging ids and the kind only", async () => {
    await withRollback(async (tx) => {
      const w = await makeNamedWorker(tx, "ZZ E2E Ivy");
      const sheet = await makeSheetRow(tx);
      const { id } = await addAdjustment(tx, owner, {
        sheetId: sheet.id,
        memberId: w.memberId,
        kind: "FINE",
        amountCents: 12345,
        note: "  Late three times  ",
      });
      const row = await tx.payAdjustment.findUniqueOrThrow({ where: { id } });
      expect(row.note).toBe("Late three times");
      expect(row.amountCents).toBe(12345);
      await removeAdjustment(tx, owner, id);
      expect(await tx.payAdjustment.count({ where: { sheetId: sheet.id } })).toBe(0);
      const lines = await auditFor(tx, "pay_sheet", sheet.id);
      expect(lines.map((l) => l.action).sort()).toEqual([
        "wages.adjustment_added",
        "wages.adjustment_removed",
      ]);
      const json = JSON.stringify(lines.map((l) => l.after));
      expect(json).toContain("FINE");
      expect(json).not.toMatch(/12345|Late three/);
    });
  });

  it("refuses a change once the sheet is approved or paid", async () => {
    await withRollback(async (tx) => {
      const w = await makeNamedWorker(tx, "ZZ E2E Jon");
      const sheet = await makeSheetRow(tx);
      const { id } = await addAdjustment(tx, owner, {
        sheetId: sheet.id,
        memberId: w.memberId,
        kind: "BONUS",
        amountCents: 100,
        note: "x",
      });
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: { status: "APPROVED", approvedAt: new Date(), approvedById: "ZZ E2E" },
        select: { id: true },
      });
      await expect(
        addAdjustment(tx, owner, {
          sheetId: sheet.id,
          memberId: w.memberId,
          kind: "BONUS",
          amountCents: 100,
          note: "y",
        }),
      ).rejects.toThrow(W.sheetNotDraft);
      await expect(removeAdjustment(tx, owner, id)).rejects.toThrow(W.sheetNotDraft);
    });
  });

  it("refuses an unknown sheet, worker or line, a bad amount and a missing note", async () => {
    await withRollback(async (tx) => {
      const w = await makeNamedWorker(tx, "ZZ E2E Kim");
      const sheet = await makeSheetRow(tx);
      const good = {
        sheetId: sheet.id,
        memberId: w.memberId,
        kind: "BONUS" as const,
        amountCents: 100,
        note: "ok",
      };
      await expect(addAdjustment(tx, owner, { ...good, sheetId: randomUUID() })).rejects.toThrow(
        W.sheetNotFound,
      );
      await expect(addAdjustment(tx, owner, { ...good, memberId: randomUUID() })).rejects.toThrow(
        W.workerNotFound,
      );
      await expect(addAdjustment(tx, owner, { ...good, amountCents: 0 })).rejects.toThrow(
        W.amountRule,
      );
      await expect(addAdjustment(tx, owner, { ...good, note: " " })).rejects.toThrow(W.noteNeeded);
      await expect(removeAdjustment(tx, owner, randomUUID())).rejects.toThrow(W.adjustmentNotFound);
      await expect(removeAdjustment(tx, owner, "nope")).rejects.toThrow(W.adjustmentNotFound);
    });
  });

  it("is for the owner only", async () => {
    await withRollback(async (tx) => {
      const w = await makeNamedWorker(tx, "ZZ E2E Lee");
      const sheet = await makeSheetRow(tx);
      for (const who of [manager, crew]) {
        await expect(
          addAdjustment(tx, who, {
            sheetId: sheet.id,
            memberId: w.memberId,
            kind: "BONUS",
            amountCents: 100,
            note: "x",
          }),
        ).rejects.toBeInstanceOf(ForbiddenError);
        await expect(removeAdjustment(tx, who, randomUUID())).rejects.toBeInstanceOf(
          ForbiddenError,
        );
      }
    });
  });
});
