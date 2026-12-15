import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeWorker } from "../attendance/test-helpers";
import { ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { crew, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { WAGES_MESSAGES as W } from "./labels";
import { listRatesByWorker, removeDayRate, setDayRate } from "./rates";

describe.skipIf(!dbTestsEnabled)("day rates", () => {
  it("sets rates and lists them newest first, grouped by worker", async () => {
    await withRollback(async (tx) => {
      const a = await makeWorker(tx);
      const b = await makeWorker(tx);
      await setDayRate(tx, owner, {
        memberId: a.memberId,
        effectiveFrom: "2099-01-01",
        dayRateCents: 30000,
      });
      await setDayRate(tx, owner, {
        memberId: a.memberId,
        effectiveFrom: "2099-03-10",
        dayRateCents: 35000,
      });
      await setDayRate(tx, owner, {
        memberId: b.memberId,
        effectiveFrom: "2099-02-01",
        dayRateCents: 28000,
      });
      const rates = await listRatesByWorker(tx, owner);
      expect(rates[a.memberId]!.map((r) => [r.effectiveFrom, r.dayRateCents])).toEqual([
        ["2099-03-10", 35000],
        ["2099-01-01", 30000],
      ]);
      expect(rates[b.memberId]!.map((r) => r.dayRateCents)).toEqual([28000]);
    });
  });

  it("replaces the rate when the same date is set again", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      await setDayRate(tx, owner, { memberId, effectiveFrom: "2099-03-10", dayRateCents: 35000 });
      await setDayRate(tx, owner, { memberId, effectiveFrom: "2099-03-10", dayRateCents: 36000 });
      const rates = (await listRatesByWorker(tx, owner))[memberId]!;
      expect(rates).toHaveLength(1);
      expect(rates[0]!.dayRateCents).toBe(36000);
    });
  });

  it("logs a line with ids and the date, never the amount", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      await setDayRate(tx, owner, { memberId, effectiveFrom: "2099-03-10", dayRateCents: 35123 });
      const rate = (await listRatesByWorker(tx, owner))[memberId]![0]!;
      const lines = await auditFor(tx, "worker_rate", rate.id);
      expect(lines.map((l) => l.action)).toEqual(["wages.rate_set"]);
      const json = JSON.stringify(lines[0]!.after);
      expect(json).toContain("2099-03-10");
      expect(json).not.toMatch(/35123|351/);
    });
  });

  it("refuses an unknown or archived worker and a bad amount", async () => {
    await withRollback(async (tx) => {
      const archived = await makeWorker(tx, { archived: true });
      await expect(
        setDayRate(tx, owner, {
          memberId: archived.memberId,
          effectiveFrom: "2099-03-10",
          dayRateCents: 35000,
        }),
      ).rejects.toThrow(W.workerNotFound);
      await expect(
        setDayRate(tx, owner, {
          memberId: randomUUID(),
          effectiveFrom: "2099-03-10",
          dayRateCents: 35000,
        }),
      ).rejects.toThrow(W.workerNotFound);
      const { memberId } = await makeWorker(tx);
      await expect(
        setDayRate(tx, owner, { memberId, effectiveFrom: "2099-03-10", dayRateCents: 0 }),
      ).rejects.toThrow(W.amountRule);
      await expect(
        setDayRate(tx, owner, { memberId, effectiveFrom: "2099-03-40", dayRateCents: 100 }),
      ).rejects.toThrow(W.badDate);
    });
  });

  it("removes a rate and refuses one that is not there", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      await setDayRate(tx, owner, { memberId, effectiveFrom: "2099-03-10", dayRateCents: 35000 });
      const rate = (await listRatesByWorker(tx, owner))[memberId]![0]!;
      await removeDayRate(tx, owner, rate.id);
      expect((await listRatesByWorker(tx, owner))[memberId]).toBeUndefined();
      const lines = await auditFor(tx, "worker_rate", rate.id);
      expect(lines.map((l) => l.action).sort()).toEqual(["wages.rate_removed", "wages.rate_set"]);
      await expect(removeDayRate(tx, owner, rate.id)).rejects.toThrow(W.rateNotFound);
      await expect(removeDayRate(tx, owner, "not-an-id")).rejects.toThrow(W.rateNotFound);
    });
  });

  it("is for the owner only", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      for (const who of [manager, crew]) {
        await expect(listRatesByWorker(tx, who)).rejects.toBeInstanceOf(ForbiddenError);
        await expect(
          setDayRate(tx, who, { memberId, effectiveFrom: "2099-03-10", dayRateCents: 35000 }),
        ).rejects.toBeInstanceOf(ForbiddenError);
        await expect(removeDayRate(tx, who, randomUUID())).rejects.toBeInstanceOf(ForbiddenError);
      }
    });
  });
});
