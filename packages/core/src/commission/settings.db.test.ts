import { describe, expect, it } from "vitest";
import { auditFor, manager, owner } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { COMMISSION_MESSAGES as C } from "./labels";
import {
  getCommissionSettings,
  listCommissionStaff,
  readCommissionSettings,
  updateCommissionSettings,
} from "./settings";
import { makeManagerUser, setCommission } from "./test-helpers";

const input = (managerId: string | null, over: Record<string, unknown> = {}) => ({
  managerMonthlyBps: 1500,
  ownerFirstInvoiceBps: 1000,
  onceOffBps: 1000,
  firstYearMonths: 12,
  commissionManagerId: managerId,
  commissionStartsOn: "2099-01-01",
  ...over,
});

describe.skipIf(!dbTestsEnabled)("commission settings", () => {
  it("saves the settings, reads them back and logs only the field names", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      await setCommission(tx, { managerId: null, startsOn: null });
      await updateCommissionSettings(tx, owner, input(m.id, { onceOffBps: 1200 }));
      expect(await getCommissionSettings(tx, owner)).toEqual({
        managerMonthlyBps: 1500,
        ownerFirstInvoiceBps: 1000,
        onceOffBps: 1200,
        firstYearMonths: 12,
        commissionManagerId: m.id,
        commissionStartsOn: "2099-01-01",
      });
      const lines = (await auditFor(tx, "commission_settings", "singleton")).filter(
        (l) => l.action === "commission.settings_changed",
      );
      expect(lines).toHaveLength(1);
      const fields = (lines[0]!.after as { fields: string[] }).fields;
      expect([...fields].sort()).toEqual([
        "commissionManagerId",
        "commissionStartsOn",
        "onceOffBps",
      ]);
    });
  });

  it("writes and logs nothing when nothing changed", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      await setCommission(tx, { managerId: m.id });
      await updateCommissionSettings(tx, owner, input(m.id));
      const lines = await auditFor(tx, "commission_settings", "singleton");
      expect(lines.filter((l) => l.action === "commission.settings_changed")).toHaveLength(0);
    });
  });

  it("can switch commission off again by clearing the earner and the date", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      await setCommission(tx, { managerId: m.id });
      await updateCommissionSettings(tx, owner, input(null, { commissionStartsOn: null }));
      const s = await readCommissionSettings(tx);
      expect(s.commissionManagerId).toBeNull();
      expect(s.commissionStartsOn).toBeNull();
    });
  });

  it("only accepts an active manager as the earner", async () => {
    await withRollback(async (tx) => {
      const boss = await makeManagerUser(tx, "OWNER");
      await expect(updateCommissionSettings(tx, owner, input(boss.id))).rejects.toThrow(
        C.notManager,
      );
    });
    await withRollback(async (tx) => {
      const gone = await makeManagerUser(tx);
      await tx.staffUser.update({
        where: { id: gone.id },
        data: { active: false },
        select: { id: true },
      });
      await expect(updateCommissionSettings(tx, owner, input(gone.id))).rejects.toThrow(
        C.notManager,
      );
    });
    await withRollback(async (tx) => {
      await expect(
        updateCommissionSettings(tx, owner, input("11111111-1111-4111-8111-111111111111")),
      ).rejects.toThrow(C.notManager);
    });
  });

  it("refuses a rate or a month count out of range", async () => {
    await withRollback(async (tx) => {
      await expect(
        updateCommissionSettings(tx, owner, input(null, { onceOffBps: 5001 })),
      ).rejects.toThrow(C.rateRule);
      await expect(
        updateCommissionSettings(tx, owner, input(null, { firstYearMonths: 0 })),
      ).rejects.toThrow(C.monthsRule);
    });
  });

  it("is owner only, for reading, saving and listing the managers", async () => {
    await withRollback(async (tx) => {
      await expect(getCommissionSettings(tx, manager)).rejects.toThrow();
      await expect(updateCommissionSettings(tx, manager, input(null))).rejects.toThrow();
      await expect(listCommissionStaff(tx, manager)).rejects.toThrow();
    });
  });

  it("lists active managers only", async () => {
    await withRollback(async (tx) => {
      const a = await makeManagerUser(tx);
      const boss = await makeManagerUser(tx, "OWNER");
      const gone = await makeManagerUser(tx);
      await tx.staffUser.update({
        where: { id: gone.id },
        data: { active: false },
        select: { id: true },
      });
      const ids = (await listCommissionStaff(tx, owner)).map((s) => s.id);
      expect(ids).toContain(a.id);
      expect(ids).not.toContain(boss.id);
      expect(ids).not.toContain(gone.id);
    });
  });
});
