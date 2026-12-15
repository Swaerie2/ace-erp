import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { crew, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { WAGES_MESSAGES as W } from "./labels";
import { getWagesSettings, updateWagesSettings } from "./settings";

const GOOD = {
  uifEmployeeBps: 100,
  uifEmployerBps: 100,
  uifReference: null,
  photoRetentionMonths: 2,
};

describe.skipIf(!dbTestsEnabled)("wages settings", () => {
  it("saves and reads the settings", async () => {
    await withRollback(async (tx) => {
      await updateWagesSettings(tx, owner, {
        uifEmployeeBps: 150,
        uifEmployerBps: 125,
        uifReference: "  ZZ-E2E-REF  ",
        photoRetentionMonths: 3,
      });
      expect(await getWagesSettings(tx, owner)).toEqual({
        uifEmployeeBps: 150,
        uifEmployerBps: 125,
        uifReference: "ZZ-E2E-REF",
        photoRetentionMonths: 3,
      });
      await updateWagesSettings(tx, owner, GOOD);
      expect((await getWagesSettings(tx, owner)).uifReference).toBeNull();
    });
  });

  it("logs which fields changed, never their values, and nothing when nothing changed", async () => {
    await withRollback(async (tx) => {
      await updateWagesSettings(tx, owner, GOOD);
      await updateWagesSettings(tx, owner, GOOD);
      await updateWagesSettings(tx, owner, {
        ...GOOD,
        uifReference: "ZZ-E2E-REF",
        photoRetentionMonths: 4,
      });
      const lines = await auditFor(tx, "wages_settings", "singleton");
      expect(lines.every((l) => l.action === "wages.settings_changed")).toBe(true);
      const afters = lines.map((l) => JSON.stringify(l.after));
      expect(afters).toContain(
        JSON.stringify({ fields: ["uifReference", "photoRetentionMonths"] }),
      );
      expect(afters.join("")).not.toContain("ZZ-E2E-REF");
    });
  });

  it("refuses bad values with the plain sentences", async () => {
    await withRollback(async (tx) => {
      await expect(
        updateWagesSettings(tx, owner, { ...GOOD, uifEmployeeBps: 1500 }),
      ).rejects.toThrow(W.percentRule);
      await expect(
        updateWagesSettings(tx, owner, { ...GOOD, photoRetentionMonths: 0 }),
      ).rejects.toThrow(W.retentionRule);
      await expect(
        updateWagesSettings(tx, owner, { ...GOOD, uifReference: "x".repeat(41) }),
      ).rejects.toThrow(W.referenceRule);
    });
  });

  it("is for the owner only", async () => {
    await withRollback(async (tx) => {
      for (const who of [manager, crew]) {
        await expect(getWagesSettings(tx, who)).rejects.toBeInstanceOf(ForbiddenError);
        await expect(updateWagesSettings(tx, who, GOOD)).rejects.toBeInstanceOf(ForbiddenError);
      }
    });
  });
});
