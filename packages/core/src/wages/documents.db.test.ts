import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { loadPayslipDocument, loadSheetDocument } from "./documents";
import { approveSheet, markSheetPaid } from "./lifecycle";
import {
  AFTER_MARCH,
  giveDay,
  giveRate,
  makeNamedWorker,
  makeSheetRow,
  setDefaultUif,
} from "./test-helpers";

async function paidSheet(tx: Parameters<typeof giveRate>[0]) {
  await setDefaultUif(tx);
  const w = await makeNamedWorker(tx, "ZZ E2E Mia");
  await giveRate(tx, w.memberId, "2099-01-01", 35000);
  await giveDay(tx, w, "2099-03-02");
  const sheet = await makeSheetRow(tx, "2099-03-02");
  return { w, sheet };
}

describe.skipIf(!dbTestsEnabled)("sheet and payslip documents", () => {
  it("builds the sheet document for any status, with the company details", async () => {
    await withRollback(async (tx) => {
      const { sheet } = await paidSheet(tx);
      const draft = await loadSheetDocument(tx, owner, sheet.id, AFTER_MARCH);
      expect(draft!.doc.statusLabel).toBe("Draft");
      expect(draft!.filename).toBe("wages-2099-03-01.pdf");
      expect(draft!.doc.business.legalName.length).toBeGreaterThan(0);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      const approved = await loadSheetDocument(tx, owner, sheet.id, AFTER_MARCH);
      expect(approved!.doc.rows[0]!.gross).toBe("R350.00");
    });
  });

  it("gives a payslip only once the sheet is paid, and only for a worker on it", async () => {
    await withRollback(async (tx) => {
      const { w, sheet } = await paidSheet(tx);
      expect(await loadPayslipDocument(tx, owner, sheet.id, w.memberId, AFTER_MARCH)).toBeNull();
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      expect(await loadPayslipDocument(tx, owner, sheet.id, w.memberId, AFTER_MARCH)).toBeNull();
      await markSheetPaid(tx, owner, { sheetId: sheet.id, paidOn: "2099-03-15" }, AFTER_MARCH);
      const slip = await loadPayslipDocument(tx, owner, sheet.id, w.memberId, AFTER_MARCH);
      expect(slip!.doc.workerName).toBe("ZZ E2E Mia");
      expect(slip!.doc.netLabel).toBe("R346.50");
      expect(slip!.filename).toBe("payslip-2099-03-15-zz-e2e-mia.pdf");
      expect(await loadPayslipDocument(tx, owner, sheet.id, randomUUID(), AFTER_MARCH)).toBeNull();
      expect(await loadPayslipDocument(tx, owner, sheet.id, "nope", AFTER_MARCH)).toBeNull();
      expect(
        await loadPayslipDocument(tx, owner, randomUUID(), w.memberId, AFTER_MARCH),
      ).toBeNull();
    });
  });

  it("is for the owner only", async () => {
    await withRollback(async (tx) => {
      const { w, sheet } = await paidSheet(tx);
      for (const who of [manager, crew]) {
        await expect(loadSheetDocument(tx, who, sheet.id)).rejects.toBeInstanceOf(ForbiddenError);
        await expect(loadPayslipDocument(tx, who, sheet.id, w.memberId)).rejects.toBeInstanceOf(
          ForbiddenError,
        );
      }
    });
  });
});
