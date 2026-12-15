import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { auditFor, sameTx } from "../invoices/test-helpers";
import { crew, makeMember, makeTeam, manager, owner } from "../jobs/test-helpers";
import { memoryPhotoStorage, type MemoryPhotoStorage } from "../jobs/storage";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { retentionCutoffDate, runAttendanceCleanup } from "./cleanup";
import { WAGES_SETTINGS_ID } from "./config";
import { attendanceKey } from "./storage";
import { FIXED_NOW } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** A made-up day with the given date and photo state; a stored selfie is also put in the storage. */
async function day(
  tx: Tx,
  storage: MemoryPhotoStorage,
  date: string,
  photoState: "STORED" | "NONE" | "DELETED" = "STORED",
  source: "CHECKED_IN" | "ADDED_BY_STAFF" = "CHECKED_IN",
): Promise<string> {
  const teamId = await makeTeam(tx);
  const memberId = await makeMember(tx, teamId);
  const id = randomUUID();
  await tx.attendance.create({
    data: {
      id,
      memberId,
      teamId,
      date: fromDateString(date),
      source,
      ...(source === "CHECKED_IN"
        ? { checkInAt: new Date(`${date}T05:00:00.000Z`), checkInLat: -26.18, checkInLng: 28.25 }
        : {}),
      photoState,
      createdById: "ZZ E2E",
    },
  });
  if (photoState === "STORED")
    await storage.put(attendanceKey(id), new Uint8Array([1]), "image/jpeg");
  return id;
}

const stateOf = async (tx: Tx, id: string) =>
  (await tx.attendance.findUniqueOrThrow({ where: { id }, select: { photoState: true } }))
    .photoState;

const lastCleanup = async (tx: Tx) =>
  (await tx.wagesSettings.findUnique({ where: { id: WAGES_SETTINGS_ID } }))?.lastCleanupAt ?? null;

/** The settings row with a known retention and no earlier clean-up. */
async function settings(tx: Tx, months = 2) {
  await tx.wagesSettings.upsert({
    where: { id: WAGES_SETTINGS_ID },
    create: { id: WAGES_SETTINGS_ID, photoRetentionMonths: months, lastCleanupAt: null },
    update: { photoRetentionMonths: months, lastCleanupAt: null },
  });
}

/** Rows already in the database that this run would also touch (the dev database is shared). */
const dueCount = (tx: Tx, cutoff: string) =>
  tx.attendance.count({ where: { photoState: "STORED", date: { lt: fromDateString(cutoff) } } });

describe("retention cut-off", () => {
  it("is the same day some months earlier in South Africa", () => {
    expect(retentionCutoffDate(FIXED_NOW, 2)).toBe("2099-01-02");
    expect(retentionCutoffDate(FIXED_NOW, 1)).toBe("2099-02-02");
  });
});

describe.skipIf(!dbTestsEnabled)("attendance selfie clean-up", () => {
  it("removes old selfies, keeps newer days and leaves the rows and added days alone", async () => {
    await withRollback(async (tx) => {
      await settings(tx);
      const storage = memoryPhotoStorage();
      const old = await day(tx, storage, "2099-01-01");
      const edge = await day(tx, storage, "2099-01-02");
      const recent = await day(tx, storage, "2099-02-20");
      const added = await day(tx, storage, "2099-01-01", "NONE", "ADDED_BY_STAFF");
      const expected = await dueCount(tx, "2099-01-02");

      const result = await runAttendanceCleanup({ runTx: sameTx(tx), storage }, manager, FIXED_NOW);

      expect(result).toEqual({ photosRemoved: expected });
      expect(expected).toBeGreaterThanOrEqual(1);
      expect(await stateOf(tx, old)).toBe("DELETED");
      expect(storage.files.has(attendanceKey(old))).toBe(false);
      expect(await stateOf(tx, edge)).toBe("STORED");
      expect(storage.files.has(attendanceKey(edge))).toBe(true);
      expect(await stateOf(tx, recent)).toBe("STORED");
      expect(await stateOf(tx, added)).toBe("NONE");
      const kept = await tx.attendance.findUniqueOrThrow({ where: { id: old } });
      expect(kept.checkInAt).toEqual(new Date("2099-01-01T05:00:00.000Z"));
      expect(await tx.attendance.count({ where: { id: { in: [old, edge, recent, added] } } })).toBe(
        4,
      );
      expect(await lastCleanup(tx)).toEqual(FIXED_NOW);
    });
  });

  it("leaves the rows stored and the time unchanged when the storage fails, then finishes next run", async () => {
    await withRollback(async (tx) => {
      await settings(tx);
      const storage = memoryPhotoStorage();
      const old = await day(tx, storage, "2099-01-01");
      storage.failing.remove = true;

      const failed = await runAttendanceCleanup({ runTx: sameTx(tx), storage }, owner, FIXED_NOW);
      expect(failed).toBeNull();
      expect(await stateOf(tx, old)).toBe("STORED");
      expect(storage.files.has(attendanceKey(old))).toBe(true);
      expect(await lastCleanup(tx)).toBeNull();
      expect(await auditFor(tx, "attendance", "2099-03-02")).toEqual([]);

      storage.failing.remove = false;
      const again = await runAttendanceCleanup({ runTx: sameTx(tx), storage }, owner, FIXED_NOW);
      expect(again?.photosRemoved).toBeGreaterThanOrEqual(1);
      expect(await stateOf(tx, old)).toBe("DELETED");
      expect(storage.files.has(attendanceKey(old))).toBe(false);
    });
  });

  it("runs at most once a day", async () => {
    await withRollback(async (tx) => {
      await settings(tx);
      const storage = memoryPhotoStorage();
      await day(tx, storage, "2099-01-01");
      const deps = { runTx: sameTx(tx), storage };
      expect(await runAttendanceCleanup(deps, manager, FIXED_NOW)).not.toBeNull();
      expect(await lastCleanup(tx)).toEqual(FIXED_NOW);

      const later = await day(tx, storage, "2099-01-01");
      const sameDay = new Date(FIXED_NOW.getTime() + 3_600_000);
      expect(await runAttendanceCleanup(deps, manager, sameDay)).toBeNull();
      expect(await stateOf(tx, later)).toBe("STORED");
      expect(storage.files.has(attendanceKey(later))).toBe(true);

      const nextDay = new Date(FIXED_NOW.getTime() + 25 * 3_600_000);
      const result = await runAttendanceCleanup(deps, manager, nextDay);
      expect(result?.photosRemoved).toBeGreaterThanOrEqual(1);
      expect(await stateOf(tx, later)).toBe("DELETED");
    });
  });

  it("uses the retention months from the settings", async () => {
    await withRollback(async (tx) => {
      await settings(tx, 1);
      const storage = memoryPhotoStorage();
      const id = await day(tx, storage, "2099-01-20");
      const keep = await day(tx, storage, "2099-02-02");
      const result = await runAttendanceCleanup({ runTx: sameTx(tx), storage }, manager, FIXED_NOW);
      expect(result?.photosRemoved).toBeGreaterThanOrEqual(1);
      expect(await stateOf(tx, id)).toBe("DELETED");
      expect(await stateOf(tx, keep)).toBe("STORED");
    });
  });

  it("works without a settings row: two months, and it creates the row", async () => {
    await withRollback(async (tx) => {
      await tx.wagesSettings.deleteMany({});
      const storage = memoryPhotoStorage();
      const old = await day(tx, storage, "2099-01-01");
      const keep = await day(tx, storage, "2099-01-20");
      const result = await runAttendanceCleanup({ runTx: sameTx(tx), storage }, manager, FIXED_NOW);
      expect(result?.photosRemoved).toBeGreaterThanOrEqual(1);
      expect(await stateOf(tx, old)).toBe("DELETED");
      expect(await stateOf(tx, keep)).toBe("STORED");
      const row = await tx.wagesSettings.findUniqueOrThrow({ where: { id: WAGES_SETTINGS_ID } });
      expect(row.photoRetentionMonths).toBe(2);
      expect(row.lastCleanupAt).toEqual(FIXED_NOW);
    });
  });

  it("writes one audit line with the count only when something was removed", async () => {
    await withRollback(async (tx) => {
      await settings(tx);
      const storage = memoryPhotoStorage();
      await day(tx, storage, "2099-01-01");
      const expected = await dueCount(tx, "2099-01-02");
      await runAttendanceCleanup({ runTx: sameTx(tx), storage }, manager, FIXED_NOW);
      const lines = await auditFor(tx, "attendance", "2099-03-02");
      expect(lines.map((l) => l.action)).toEqual(["attendance.photos_removed"]);
      expect(lines[0]?.after).toEqual({ count: expected });

      // A later day with nothing old writes no line.
      const nextDay = new Date(FIXED_NOW.getTime() + 25 * 3_600_000);
      const none = await runAttendanceCleanup({ runTx: sameTx(tx), storage }, manager, nextDay);
      expect(none).toEqual({ photosRemoved: 0 });
      expect(await auditFor(tx, "attendance", "2099-03-03")).toEqual([]);
    });
  });

  it("is refused for crew", async () => {
    await withRollback(async (tx) => {
      const storage = memoryPhotoStorage();
      await expect(
        runAttendanceCleanup({ runTx: sameTx(tx), storage }, crew, FIXED_NOW),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
