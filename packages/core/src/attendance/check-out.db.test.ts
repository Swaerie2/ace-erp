import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { crew, manager } from "../jobs/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { manualSignOut, signOutAll } from "./check-out";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import { attendanceFlags } from "./rules";
import { FIXED_DAY, FIXED_NOW, makeWorker } from "./test-helpers";

type Tx = Prisma.TransactionClient;

const DAY = new Date("2099-03-02T00:00:00.000Z");
const YESTERDAY = new Date("2099-03-01T00:00:00.000Z");
/** 14:00 on the fixed day in South Africa. */
const AFTERNOON = new Date("2099-03-02T12:00:00.000Z");
const phone = { lat: -26.18, lng: 28.25, accuracyMeters: 12 };

async function makeDay(
  tx: Tx,
  memberId: string,
  teamId: string,
  over: Partial<Prisma.AttendanceUncheckedCreateInput> = {},
): Promise<string> {
  const id = randomUUID();
  await tx.attendance.create({
    data: {
      id,
      memberId,
      date: DAY,
      teamId,
      source: "CHECKED_IN",
      dayPart: "FULL",
      checkInAt: FIXED_NOW,
      photoState: "STORED",
      locationMissing: true,
      createdById: manager.id,
      ...over,
    },
    select: { id: true },
  });
  return id;
}

describe.skipIf(!dbTestsEnabled)("sign out all", () => {
  it("signs out today's open days only, with the phone's place, and logs one line", async () => {
    await withRollback(async (tx) => {
      const open = [];
      for (let i = 0; i < 3; i += 1) {
        const w = await makeWorker(tx);
        open.push(await makeDay(tx, w.memberId, w.teamId));
      }
      const done = await makeWorker(tx);
      const outAt = new Date("2099-03-02T09:00:00.000Z");
      const doneId = await makeDay(tx, done.memberId, done.teamId, {
        checkOutAt: outAt,
        checkOutKind: "MANUAL",
        checkOutPlace: "Depot",
        checkOutReason: "Sick",
      });
      const old = await makeWorker(tx);
      const oldId = await makeDay(tx, old.memberId, old.teamId, {
        date: YESTERDAY,
        checkInAt: new Date("2099-03-01T05:00:00.000Z"),
      });

      const before = await tx.auditLog.count({ where: { action: "attendance.signed_out_all" } });
      expect(await signOutAll(tx, manager, phone, AFTERNOON)).toEqual({ count: 3 });
      for (const id of open) {
        const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
        expect(row.checkOutAt).toEqual(AFTERNOON);
        expect(row.checkOutKind).toBe("ALL");
        expect(row.checkOutLat).toBe(-26.18);
        expect(row.checkOutLng).toBe(28.25);
        expect(row.checkOutPlace).toBeNull();
      }
      const doneRow = await tx.attendance.findUniqueOrThrow({ where: { id: doneId } });
      expect(doneRow.checkOutAt).toEqual(outAt);
      expect(doneRow.checkOutKind).toBe("MANUAL");
      expect(doneRow.checkOutPlace).toBe("Depot");
      const oldRow = await tx.attendance.findUniqueOrThrow({ where: { id: oldId } });
      expect(oldRow.checkOutAt).toBeNull();
      expect(oldRow.checkOutKind).toBeNull();

      const lines = await tx.auditLog.findMany({
        where: { action: "attendance.signed_out_all", entityId: FIXED_DAY },
        select: { after: true },
      });
      expect(lines).toHaveLength(1);
      expect(lines[0]!.after).toEqual({ count: 3 });
      expect(await tx.auditLog.count({ where: { action: "attendance.signed_out_all" } })).toBe(
        before + 1,
      );

      expect(await signOutAll(tx, manager, phone, AFTERNOON)).toEqual({ count: 0 });
      expect(await tx.auditLog.count({ where: { action: "attendance.signed_out_all" } })).toBe(
        before + 1,
      );
    });
  });

  it("saves no location when the phone gave none", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      const id = await makeDay(tx, w.memberId, w.teamId);
      expect((await signOutAll(tx, manager, null, AFTERNOON)).count).toBeGreaterThanOrEqual(1);
      const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
      expect(row.checkOutAt).toEqual(AFTERNOON);
      expect(row.checkOutKind).toBe("ALL");
      expect(row.checkOutLat).toBeNull();
      expect(row.checkOutLng).toBeNull();
    });
  });

  it("refuses crew", async () => {
    await withRollback(async (tx) => {
      await expect(signOutAll(tx, crew, null, AFTERNOON)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("manual sign out", () => {
  const base = { at: null, place: "  Gate 2  ", reason: "  Family emergency  ", location: null };

  it("signs out now when no time is given, with the place and reason trimmed", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      const id = await makeDay(tx, w.memberId, w.teamId);
      await manualSignOut(tx, manager, { ...base, attendanceId: id, location: phone }, AFTERNOON);
      const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
      expect(row.checkOutAt).toEqual(AFTERNOON);
      expect(row.checkOutKind).toBe("MANUAL");
      expect(row.checkOutPlace).toBe("Gate 2");
      expect(row.checkOutReason).toBe("Family emergency");
      expect(row.checkOutLat).toBe(-26.18);
      expect(row.checkOutLng).toBe(28.25);
    });
  });

  it("uses an explicit time, logs one line with no place or reason, and flags the day", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      const id = await makeDay(tx, w.memberId, w.teamId);
      const at = new Date("2099-03-02T09:00:00Z");
      await manualSignOut(tx, manager, { ...base, attendanceId: id, at }, AFTERNOON);
      const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
      expect(row.checkOutAt).toEqual(at);
      expect(row.checkOutLat).toBeNull();
      const lines = await auditFor(tx, "attendance", id);
      expect(lines.map((l) => l.action)).toEqual(["attendance.signed_out_early"]);
      const json = JSON.stringify(lines[0]!.after ?? null);
      expect(json).not.toMatch(/Gate|Family|lat|lng/i);
      const flags = attendanceFlags(
        {
          date: FIXED_DAY,
          source: row.source,
          locationMissing: row.locationMissing,
          checkOutAt: row.checkOutAt,
          checkOutKind: row.checkOutKind,
          checkOutLat: row.checkOutLat,
        },
        FIXED_DAY,
      );
      expect(flags).toContain("EARLY_SIGN_OUT");
    });
  });

  it("refuses a time before check in, in the future, or on another day", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      const id = await makeDay(tx, w.memberId, w.teamId);
      for (const at of [
        new Date("2099-03-02T04:59:00Z"),
        new Date("2099-03-02T12:01:00Z"),
        new Date("2099-03-01T20:00:00Z"),
        new Date("2099-03-03T09:00:00Z"),
      ]) {
        await expect(
          manualSignOut(tx, manager, { ...base, attendanceId: id, at }, AFTERNOON),
        ).rejects.toThrow(M.badTime);
      }
      const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
      expect(row.checkOutAt).toBeNull();
    });
  });

  it("refuses a blank place or reason", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      const id = await makeDay(tx, w.memberId, w.teamId);
      await expect(
        manualSignOut(tx, manager, { ...base, attendanceId: id, place: "   " }, AFTERNOON),
      ).rejects.toThrow(M.placeNeeded);
      await expect(
        manualSignOut(tx, manager, { ...base, attendanceId: id, reason: "" }, AFTERNOON),
      ).rejects.toThrow(M.reasonNeeded);
    });
  });

  it("refuses a day already out, an earlier day, an unknown id and crew", async () => {
    await withRollback(async (tx) => {
      const a = await makeWorker(tx);
      const out = await makeDay(tx, a.memberId, a.teamId, {
        checkOutAt: new Date("2099-03-02T09:00:00Z"),
        checkOutKind: "ALL",
      });
      await expect(
        manualSignOut(tx, manager, { ...base, attendanceId: out }, AFTERNOON),
      ).rejects.toThrow(M.alreadyOut);

      const b = await makeWorker(tx);
      const old = await makeDay(tx, b.memberId, b.teamId, {
        date: YESTERDAY,
        checkInAt: new Date("2099-03-01T05:00:00Z"),
      });
      await expect(
        manualSignOut(tx, manager, { ...base, attendanceId: old }, AFTERNOON),
      ).rejects.toThrow(M.notToday);

      await expect(
        manualSignOut(tx, manager, { ...base, attendanceId: randomUUID() }, AFTERNOON),
      ).rejects.toThrow(M.dayNotFound);

      await expect(
        manualSignOut(tx, crew, { ...base, attendanceId: out }, AFTERNOON),
      ).rejects.toBeInstanceOf(ForbiddenError);
      await expect(
        manualSignOut(tx, manager, { ...base, attendanceId: "nope" }, AFTERNOON),
      ).rejects.toBeInstanceOf(DomainError);
    });
  });
});
