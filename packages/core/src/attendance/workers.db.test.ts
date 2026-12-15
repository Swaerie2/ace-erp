import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { crew, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { ATTENDANCE_MESSAGES } from "./labels";
import { verifyPin } from "./pin";
import { FIXED_NOW, makeWorker } from "./test-helpers";
import { listWorkers, setJobTitle, setWorkerPin } from "./workers";

describe.skipIf(!dbTestsEnabled)("workers", () => {
  it("lists workers for the owner, never with a hash or a salt", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const team = await tx.team.findUniqueOrThrow({
        where: { id: teamId },
        select: { name: true },
      });
      const rows = await listWorkers(tx, owner, FIXED_NOW);
      const row = rows.find((r) => r.memberId === memberId);
      expect(row).toBeDefined();
      expect(row!.hasPin).toBe(true);
      expect(row!.locked).toBe(false);
      expect(row!.teamName).toBe(team.name);
      expect(Object.keys(row!)).not.toContain("pinHash");
      expect(Object.keys(row!)).not.toContain("pinSalt");
    });
  });

  it("shows a locked worker as locked and a worker with no PIN as without one", async () => {
    await withRollback(async (tx) => {
      const locked = await makeWorker(tx);
      await tx.teamMember.update({
        where: { id: locked.memberId },
        data: { pinLockedUntil: new Date(FIXED_NOW.getTime() + 60_000) },
        select: { id: true },
      });
      const bare = await makeWorker(tx, { pin: null });
      const rows = await listWorkers(tx, owner, FIXED_NOW);
      expect(rows.find((r) => r.memberId === locked.memberId)!.locked).toBe(true);
      expect(rows.find((r) => r.memberId === bare.memberId)!.hasPin).toBe(false);
    });
  });

  it("does not list archived workers", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx, { archived: true });
      const rows = await listWorkers(tx, owner, FIXED_NOW);
      expect(rows.some((r) => r.memberId === memberId)).toBe(false);
    });
  });

  it("refuses the list to a manager and to crew", async () => {
    await withRollback(async (tx) => {
      await expect(listWorkers(tx, manager)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(listWorkers(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("sets a PIN as a hash, clears any lock, and keeps the PIN out of the audit trail", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      await tx.teamMember.update({
        where: { id: memberId },
        data: { pinFailures: 4, pinLockedUntil: new Date(FIXED_NOW.getTime() + 60_000) },
        select: { id: true },
      });
      await setWorkerPin(tx, owner, memberId, "2468", FIXED_NOW);
      const row = await tx.teamMember.findUniqueOrThrow({ where: { id: memberId } });
      expect(row.pinHash).not.toBe("2468");
      expect(row.pinHash).not.toBeNull();
      expect(verifyPin("2468", row.pinHash!, row.pinSalt!)).toBe(true);
      expect(row.pinFailures).toBe(0);
      expect(row.pinLockedUntil).toBeNull();
      expect(row.pinSetAt).toEqual(FIXED_NOW);

      const lines = (await auditFor(tx, "attendance", memberId)).filter(
        (l) => l.action === "attendance.pin_set",
      );
      expect(lines).toHaveLength(1);
      expect(JSON.stringify(lines)).not.toContain("2468");
    });
  });

  it("refuses a PIN change from a manager and a PIN that is not four digits", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      await expect(setWorkerPin(tx, manager, memberId, "2468")).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(setWorkerPin(tx, owner, memberId, "123")).rejects.toBeInstanceOf(DomainError);
      const row = await tx.teamMember.findUniqueOrThrow({ where: { id: memberId } });
      expect(verifyPin("1234", row.pinHash!, row.pinSalt!)).toBe(true);
    });
  });

  it("saves a trimmed job title and refuses an empty one or a manager", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      await setJobTitle(tx, owner, memberId, "  Lead gardener  ");
      expect((await tx.teamMember.findUniqueOrThrow({ where: { id: memberId } })).jobTitle).toBe(
        "Lead gardener",
      );
      await expect(setJobTitle(tx, owner, memberId, "   ")).rejects.toBeInstanceOf(DomainError);
      await expect(setJobTitle(tx, manager, memberId, "Boss")).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      const lines = await auditFor(tx, "attendance", memberId);
      expect(lines.filter((l) => l.action === "attendance.job_title_set")).toHaveLength(1);
    });
  });

  it("says the worker was not found for an archived or unknown member", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx, { archived: true });
      for (const id of [memberId, randomUUID()]) {
        await expect(setWorkerPin(tx, owner, id, "2468")).rejects.toThrow(
          ATTENDANCE_MESSAGES.workerNotFound,
        );
        await expect(setJobTitle(tx, owner, id, "Gardener")).rejects.toThrow(
          ATTENDANCE_MESSAGES.workerNotFound,
        );
      }
    });
  });

  it("says the worker was not found for an id that is not a uuid, before any lookup", async () => {
    await withRollback(async (tx) => {
      await expect(setWorkerPin(tx, owner, "not-a-uuid", "2468")).rejects.toThrow(
        ATTENDANCE_MESSAGES.workerNotFound,
      );
      await expect(setJobTitle(tx, owner, "not-a-uuid", "Gardener")).rejects.toThrow(
        ATTENDANCE_MESSAGES.workerNotFound,
      );
    });
  });
});
