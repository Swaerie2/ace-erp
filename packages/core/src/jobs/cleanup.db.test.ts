import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import type { TxRunner } from "../portal/access";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { applyRetention, processStorageDeletions, runCleanupNow, runDailyCleanup } from "./cleanup";
import type { PhotoPhaseValue, VisitStatusValue } from "./labels";
import { memoryPhotoStorage, photoKeys, type MemoryPhotoStorage } from "./storage";
import { crew, makeJobProperty, makeTeam, makeVisit, manager, owner } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on Monday 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SITE_NAME = "ZZ E2E Mrs Retention Signer";
const TEAM_NAME = "ZZ E2E Retention Member";
const SIGNATURE: [number, number][][] = [
  Array.from({ length: 8 }, (_, i): [number, number] => [10 + i * 10, 20 + i * 5]),
];

const runIn =
  (tx: Tx): TxRunner =>
  (fn) =>
    fn(tx);

/** No settings row: the defaults apply (the test's transaction is rolled back afterwards). */
const noSettings = (tx: Tx) => tx.jobSettings.deleteMany({});

async function photo(
  tx: Tx,
  storage: MemoryPhotoStorage,
  visitId: string,
  opts: { phase?: PhotoPhaseValue; uploading?: boolean; createdAt?: Date } = {},
): Promise<string> {
  const id = randomUUID();
  await tx.visitPhoto.create({
    data: {
      id,
      visitId,
      phase: opts.phase ?? "BEFORE",
      state: opts.uploading ? "UPLOADING" : "STORED",
      byteSize: 200_000,
      thumbSize: 20_000,
      width: 1600,
      height: 1200,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    },
  });
  const keys = photoKeys(visitId, id);
  await storage.put(keys.full, new Uint8Array([1]), "image/jpeg");
  await storage.put(keys.small, new Uint8Array([2]), "image/jpeg");
  return id;
}

/** A job of the made-up property on `date`, with two photos and, when completed, both sign-offs. */
async function job(
  tx: Tx,
  storage: MemoryPhotoStorage,
  where: { propertyId: string; teamId: string },
  date: string,
  status: VisitStatusValue = "COMPLETED",
) {
  const visitId = await makeVisit(tx, { ...where, date, status });
  const phases: PhotoPhaseValue[] = status === "MISSED" ? ["NOT_DONE"] : ["BEFORE", "AFTER"];
  const photoIds = [];
  for (const phase of phases) photoIds.push(await photo(tx, storage, visitId, { phase }));
  if (status === "COMPLETED") {
    await tx.visitSignOff.createMany({
      data: [
        { visitId, kind: "TEAM", name: TEAM_NAME, strokes: SIGNATURE },
        { visitId, kind: "SITE", name: SITE_NAME, strokes: SIGNATURE },
      ],
    });
  }
  return { visitId, photoIds };
}

async function place(tx: Tx) {
  const teamId = await makeTeam(tx);
  const { propertyId } = await makeJobProperty(tx);
  return { teamId, propertyId };
}

const media = async (tx: Tx, visitId: string) => {
  const visit = await tx.visit.findUniqueOrThrow({
    where: { id: visitId },
    select: {
      mediaRemovedAt: true,
      photos: { select: { id: true } },
      signOffs: { orderBy: { kind: "asc" }, select: { name: true, strokes: true } },
    },
  });
  return {
    removedAt: visit.mediaRemovedAt,
    photos: visit.photos.length,
    names: visit.signOffs.map((s) => s.name),
    strokes: visit.signOffs.filter((s) => s.strokes !== null).length,
  };
};

const queued = async (tx: Tx, visitId: string, photoIds: readonly string[]) => {
  const keys = photoIds.flatMap((id) => Object.values(photoKeys(visitId, id)));
  return tx.storageDeletion.count({ where: { objectKey: { in: keys } } });
};

describe.skipIf(!dbTestsEnabled)("retention", () => {
  it("removes photos and signatures of jobs dated before the cut-off day, and keeps that day", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      const storage = memoryPhotoStorage();
      const where = await place(tx);
      // 12 months before 15 June 2099 is 15 June 2098.
      const old = await job(tx, storage, where, "2098-06-14");
      const oldMissed = await job(tx, storage, where, "2098-06-14", "MISSED");
      const boundary = await job(tx, storage, where, "2098-06-15");
      const unfinished = await job(tx, storage, where, "2098-06-14", "IN_PROGRESS");

      await applyRetention(tx, NOW);

      expect(await media(tx, old.visitId)).toEqual({
        removedAt: NOW,
        photos: 0,
        names: [TEAM_NAME, SITE_NAME],
        strokes: 0,
      });
      expect(await queued(tx, old.visitId, old.photoIds)).toBe(4);
      expect(await media(tx, oldMissed.visitId)).toMatchObject({ removedAt: NOW, photos: 0 });
      expect(await queued(tx, oldMissed.visitId, oldMissed.photoIds)).toBe(2);
      expect(await media(tx, boundary.visitId)).toEqual({
        removedAt: null,
        photos: 2,
        names: [TEAM_NAME, SITE_NAME],
        strokes: 2,
      });
      expect(await queued(tx, boundary.visitId, boundary.photoIds)).toBe(0);
      expect(await media(tx, unfinished.visitId)).toMatchObject({ removedAt: null, photos: 2 });

      // A second run finds nothing more to do for these jobs.
      const later = new Date(NOW.getTime() + HOUR);
      await applyRetention(tx, later);
      expect((await media(tx, old.visitId)).removedAt).toEqual(NOW);
      expect((await media(tx, boundary.visitId)).removedAt).toBeNull();
    });
  });

  it("follows the 6 month setting", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      await tx.jobSettings.create({ data: { id: "singleton", photoRetentionMonths: 6 } });
      const storage = memoryPhotoStorage();
      const where = await place(tx);
      // 6 months before 15 June 2099 is 15 December 2098.
      const old = await job(tx, storage, where, "2098-12-14");
      const boundary = await job(tx, storage, where, "2098-12-15");
      await applyRetention(tx, NOW);
      expect((await media(tx, old.visitId)).photos).toBe(0);
      expect((await media(tx, boundary.visitId)).photos).toBe(2);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("deleting queued files", () => {
  it("removes the files and their queue rows, and tries again later when the storage fails", async () => {
    await withRollback(async (tx) => {
      const storage = memoryPhotoStorage();
      const keys = [randomUUID(), randomUUID()].flatMap((id) =>
        Object.values(photoKeys(randomUUID(), id)),
      );
      for (const key of keys) await storage.put(key, new Uint8Array([7]), "image/jpeg");
      await tx.storageDeletion.createMany({ data: keys.map((objectKey) => ({ objectKey })) });
      const waiting = () => tx.storageDeletion.count({ where: { objectKey: { in: keys } } });

      storage.failing.remove = true;
      const failed = await processStorageDeletions(tx, storage);
      expect(failed.failed).toBe(true);
      expect(await waiting()).toBe(4);
      expect(keys.every((key) => storage.files.has(key))).toBe(true);

      storage.failing.remove = false;
      const done = await processStorageDeletions(tx, storage);
      expect(done.failed).toBe(false);
      expect(await waiting()).toBe(0);
      expect(keys.some((key) => storage.files.has(key))).toBe(false);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("the daily clean-up", () => {
  it("runs once a day for the office, and creates the settings row the first time", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      const storage = memoryPhotoStorage();
      const deps = { runTx: runIn(tx), storage };
      const where = await place(tx);
      const old = await job(tx, storage, where, "2098-06-01");

      const first = await runDailyCleanup(deps, manager, NOW);
      // At least this test's job (the development database may hold other old jobs).
      expect(first?.visitsCleared).toBeGreaterThanOrEqual(1);
      expect(first?.photosRemoved).toBeGreaterThanOrEqual(2);
      expect(first?.filesDeleted).toBeGreaterThanOrEqual(4);
      expect(storage.files.size).toBe(0);
      expect(await queued(tx, old.visitId, old.photoIds)).toBe(0);
      const row = await tx.jobSettings.findUniqueOrThrow({ where: { id: "singleton" } });
      expect(row.lastCleanupAt).toEqual(NOW);
      expect(row.photoRetentionMonths).toBe(12);

      // Later that day: nothing runs and nothing is written.
      const again = await job(tx, storage, where, "2098-06-02");
      const audits = await tx.auditLog.count({ where: { entityType: "job_settings" } });
      expect(await runDailyCleanup(deps, owner, new Date(NOW.getTime() + 23 * HOUR))).toBeNull();
      expect((await media(tx, again.visitId)).photos).toBe(2);
      expect(await tx.auditLog.count({ where: { entityType: "job_settings" } })).toBe(audits);
      const unchanged = await tx.jobSettings.findUniqueOrThrow({ where: { id: "singleton" } });
      expect(unchanged.updatedAt).toEqual(row.updatedAt);

      // More than a day later it runs again.
      const next = new Date(NOW.getTime() + DAY + 1);
      expect((await runDailyCleanup(deps, owner, next))?.visitsCleared).toBeGreaterThanOrEqual(1);
      expect((await media(tx, again.visitId)).photos).toBe(0);
    });
  });

  it("removes uploads left unfinished for more than a day", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      const storage = memoryPhotoStorage();
      const where = await place(tx);
      const visitId = await makeVisit(tx, { ...where, date: "2099-06-13", status: "IN_PROGRESS" });
      const stale = await photo(tx, storage, visitId, {
        uploading: true,
        createdAt: new Date(NOW.getTime() - DAY - 1000),
      });
      const fresh = await photo(tx, storage, visitId, {
        uploading: true,
        createdAt: new Date(NOW.getTime() - DAY + 60_000),
      });
      const done = await photo(tx, storage, visitId, {
        createdAt: new Date(NOW.getTime() - 3 * DAY),
      });

      const summary = await runCleanupNow({ runTx: runIn(tx), storage }, owner, NOW);
      expect(summary.uploadsRemoved).toBeGreaterThanOrEqual(1);
      const left = await tx.visitPhoto.findMany({ where: { visitId }, select: { id: true } });
      expect(left.map((p) => p.id).sort()).toEqual([fresh, done].sort());
      expect(storage.files.has(photoKeys(visitId, stale).full)).toBe(false);
      expect(storage.files.has(photoKeys(visitId, fresh).full)).toBe(true);
    });
  });

  it("leaves files waiting when the storage fails, and still clears old jobs", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      const storage = memoryPhotoStorage();
      storage.failing.remove = true;
      const where = await place(tx);
      const old = await job(tx, storage, where, "2098-01-05");
      const summary = await runDailyCleanup({ runTx: runIn(tx), storage }, manager, NOW);
      expect(summary?.visitsCleared).toBeGreaterThanOrEqual(1);
      expect((await media(tx, old.visitId)).photos).toBe(0);
      expect(summary?.waitingDeletion).toBeGreaterThanOrEqual(4);
      expect(await queued(tx, old.visitId, old.photoIds)).toBe(4);
    });
  });

  it("is for the office only; running it by hand is for the owner, even when it ran today", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      const storage = memoryPhotoStorage();
      const deps = { runTx: runIn(tx), storage };
      await expect(runDailyCleanup(deps, crew, NOW)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(runCleanupNow(deps, manager, NOW)).rejects.toBeInstanceOf(ForbiddenError);
      expect(await tx.jobSettings.count()).toBe(0);

      await runDailyCleanup(deps, manager, NOW);
      const where = await place(tx);
      const old = await job(tx, storage, where, "2098-03-03");
      const later = new Date(NOW.getTime() + HOUR);
      expect((await runCleanupNow(deps, owner, later)).visitsCleared).toBeGreaterThanOrEqual(1);
      expect((await media(tx, old.visitId)).photos).toBe(0);
      const row = await tx.jobSettings.findUniqueOrThrow({ where: { id: "singleton" } });
      expect(row.lastCleanupAt).toEqual(later);
      const audit = await tx.auditLog.findMany({
        where: { entityType: "job_settings", action: "jobs.cleanup_run" },
        select: { after: true },
      });
      expect(audit.length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(audit)).not.toContain("visits/");
    });
  });
});
