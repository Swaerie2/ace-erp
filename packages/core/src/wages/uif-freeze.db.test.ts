import { describe, expect, it } from "vitest";
import { owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { approveSheet, reopenSheet } from "./lifecycle";
import { getSheet } from "./sheet";
import {
  AFTER_MARCH,
  giveDay,
  giveRate,
  makeNamedWorker,
  makeSheetRow,
  setDefaultUif,
} from "./test-helpers";

type Tx = Parameters<typeof giveRate>[0];

/** A March 2099 sheet with one worker and 3 days, ready to approve, with the UIF settings at 1.5% and 1.25%. */
async function readySheet(tx: Tx) {
  await setDefaultUif(tx);
  await tx.wagesSettings.update({
    where: { id: "singleton" },
    data: { uifEmployeeBps: 150, uifEmployerBps: 125 },
    select: { id: true },
  });
  const w = await makeNamedWorker(tx, "ZZ E2E Mia");
  await giveRate(tx, w.memberId, "2099-01-01", 35000);
  for (const d of ["2099-03-02", "2099-03-03", "2099-03-04"]) await giveDay(tx, w, d);
  return makeSheetRow(tx, "2099-03-02");
}

const setUif = (tx: Tx, employee: number, employer: number) =>
  tx.wagesSettings.update({
    where: { id: "singleton" },
    data: { uifEmployeeBps: employee, uifEmployerBps: employer },
    select: { id: true },
  });

describe.skipIf(!dbTestsEnabled)("UIF percentages on an approved sheet", () => {
  it("follows the setting while the sheet is a draft", async () => {
    await withRollback(async (tx) => {
      const sheet = await readySheet(tx);
      expect(await getSheet(tx, owner, sheet.id, AFTER_MARCH)).toMatchObject({
        uifEmployeeBps: 150,
        uifEmployerBps: 125,
      });
      await setUif(tx, 200, 200);
      expect(await getSheet(tx, owner, sheet.id, AFTER_MARCH)).toMatchObject({
        uifEmployeeBps: 200,
        uifEmployerBps: 200,
      });
    });
  });

  it("stores the percentages at approval and keeps showing them when the setting changes", async () => {
    await withRollback(async (tx) => {
      const sheet = await readySheet(tx);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      const row = await tx.paySheet.findUniqueOrThrow({ where: { id: sheet.id } });
      expect(row.uifEmployeeBps).toBe(150);
      expect(row.uifEmployerBps).toBe(125);
      await setUif(tx, 200, 200);
      const view = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(view.uifEmployeeBps).toBe(150);
      expect(view.uifEmployerBps).toBe(125);
    });
  });

  it("clears them when the sheet is reopened, so it follows the setting again", async () => {
    await withRollback(async (tx) => {
      const sheet = await readySheet(tx);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      await reopenSheet(tx, owner, { sheetId: sheet.id, reason: "check" });
      const row = await tx.paySheet.findUniqueOrThrow({ where: { id: sheet.id } });
      expect(row.uifEmployeeBps).toBeNull();
      expect(row.uifEmployerBps).toBeNull();
      await setUif(tx, 200, 200);
      expect(await getSheet(tx, owner, sheet.id, AFTER_MARCH)).toMatchObject({
        uifEmployeeBps: 200,
      });
    });
  });

  it("shows the current setting for a sheet approved before the percentages were stored", async () => {
    await withRollback(async (tx) => {
      await setDefaultUif(tx);
      const sheet = await makeSheetRow(tx, "2099-03-02", {
        status: "APPROVED",
        approvedAt: new Date(),
        approvedById: "ZZ E2E",
      });
      await setUif(tx, 150, 125);
      expect(await getSheet(tx, owner, sheet.id, AFTER_MARCH)).toMatchObject({
        uifEmployeeBps: 150,
        uifEmployerBps: 125,
      });
    });
  });
});
