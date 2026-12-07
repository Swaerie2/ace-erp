// Removing what is no longer kept: photos and signatures of old jobs (retention), uploads that never
// finished, and the files queued for deletion from storage. It runs at most once a day when the office is
// used (`runDailyCleanup`, cheap when it already ran), and the owner can run it by hand (`runCleanupNow`).
//
// Photo rows are deleted and their files queued in the same transaction (storage_deletions); the files are
// deleted afterwards, and a file the storage could not delete stays queued for the next run. Each batch is a
// transaction of its own, so a large backlog never holds one long transaction.

import { assertRole, MANAGEMENT, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { Prisma } from "../generated/prisma/client";
import type { TxRunner } from "../portal/access";
import { fromDateString, todaySA } from "../quotes/reference";
import { queuePhotoFiles } from "./photos";
import { addMonthsToDate } from "./schedule";
import { JOB_SETTINGS_ID, readRetentionMonths } from "./settings";
import { isPhotoKey, photoKeys, type PhotoStorage } from "./storage";
import { lockPhotoKeys, lockVisits, logJobEvent } from "./store";

export const CLEANUP_BATCH = 200;
/** At most this many batches of each kind per run; whatever is left waits for the next run. */
const MAX_BATCHES = 25;
const DAY_MS = 86_400_000;

type CleanupStore = Pick<
  Db,
  "visit" | "visitPhoto" | "visitSignOff" | "storageDeletion" | "jobSettings" | "$executeRaw"
>;

export type CleanupDeps = { runTx: TxRunner; storage: PhotoStorage };

/** What one clean-up did. `waitingDeletion` counts files still queued afterwards. */
export type CleanupSummary = {
  uploadsRemoved: number;
  visitsCleared: number;
  photosRemoved: number;
  filesDeleted: number;
  waitingDeletion: number;
};

/**
 * The first visit date whose photos are still kept: `months` before today in South Africa (the last day of
 * a shorter month when that day does not exist). Visits dated before it lose their photos and signatures.
 */
export function retentionCutoff(now: Date, months: number): string {
  return addMonthsToDate(todaySA(now), -months);
}

const keysOf = (photos: readonly { id: string; visitId: string }[]) =>
  photos.flatMap((p) => {
    const keys = photoKeys(p.visitId, p.id);
    return [keys.full, keys.small];
  });

/**
 * Deletes up to `limit` queued files from storage and then their queue rows. When the storage fails, the
 * rows stay for the next run (`failed`). Run it in a transaction: it holds the keys' locks while deleting,
 * so an upload that takes a key back waits for it (see `lockPhotoKeys`). No access check: not in the barrel.
 */
export async function processStorageDeletions(
  store: Pick<Db, "storageDeletion" | "$executeRaw">,
  storage: PhotoStorage,
  limit = CLEANUP_BATCH,
): Promise<{ deleted: number; failed: boolean; more: boolean }> {
  const found = await store.storageDeletion.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
    select: { id: true, objectKey: true },
  });
  if (found.length === 0) return { deleted: 0, failed: false, more: false };
  await lockPhotoKeys(
    store,
    found.map((row) => row.objectKey),
  );
  // Read again under the locks: an upload may have taken some keys back meanwhile.
  const rows = await store.storageDeletion.findMany({
    where: { id: { in: found.map((row) => row.id) } },
    select: { id: true, objectKey: true },
  });
  // Only photo keys are ever queued; anything else is dropped without asking the storage.
  const keys = rows.map((row) => row.objectKey).filter(isPhotoKey);
  if (keys.length > 0) {
    try {
      await storage.remove(keys);
    } catch {
      return { deleted: 0, failed: true, more: true };
    }
  }
  await store.storageDeletion.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
  return { deleted: keys.length, failed: false, more: found.length === limit };
}

/**
 * Retention, one batch: completed or missed visits dated before the cut-off (`retentionCutoff` with the
 * setting, default 12 months) that still have photos or signature strokes. Their photo files are queued, the
 * photo rows deleted, the sign-off strokes cleared (the names stay) and `mediaRemovedAt` set. `more` is true
 * when there may be another batch. Run it in a transaction. No access check: not in the barrel.
 */
export async function applyRetention(
  store: CleanupStore,
  now: Date,
  limit = CLEANUP_BATCH,
): Promise<{ visits: number; photos: number; more: boolean }> {
  const months = await readRetentionMonths(store);
  const due = {
    status: { in: ["COMPLETED", "MISSED"] },
    date: { lt: fromDateString(retentionCutoff(now, months)) },
    mediaRemovedAt: null,
    OR: [{ photos: { some: {} } }, { signOffs: { some: { strokes: { not: Prisma.DbNull } } } }],
  } satisfies Prisma.VisitWhereInput;
  const found = await store.visit.findMany({
    where: due,
    orderBy: { id: "asc" },
    take: limit,
    select: { id: true },
  });
  if (found.length === 0) return { visits: 0, photos: 0, more: false };
  await lockVisits(
    store,
    found.map((v) => v.id),
  );
  const ids = (
    await store.visit.findMany({
      where: { ...due, id: { in: found.map((v) => v.id) } },
      select: { id: true },
    })
  ).map((v) => v.id);
  if (ids.length === 0) return { visits: 0, photos: 0, more: found.length === limit };

  const photos = await store.visitPhoto.findMany({
    where: { visitId: { in: ids } },
    select: { id: true, visitId: true },
  });
  await queuePhotoFiles(store, keysOf(photos));
  await store.visitPhoto.deleteMany({ where: { visitId: { in: ids } } });
  await store.visitSignOff.updateMany({
    where: { visitId: { in: ids } },
    data: { strokes: Prisma.DbNull },
  });
  await store.visit.updateMany({ where: { id: { in: ids } }, data: { mediaRemovedAt: now } });
  return { visits: ids.length, photos: photos.length, more: found.length === limit };
}

/** One batch of uploads still unfinished more than a day after they started: rows deleted, files queued. */
async function removeStaleUploads(
  store: CleanupStore,
  now: Date,
  limit = CLEANUP_BATCH,
): Promise<{ photos: number; more: boolean }> {
  const where = {
    state: "UPLOADING",
    createdAt: { lt: new Date(now.getTime() - DAY_MS) },
  } satisfies Prisma.VisitPhotoWhereInput;
  const found = await store.visitPhoto.findMany({
    where,
    orderBy: { id: "asc" },
    take: limit,
    select: { visitId: true },
  });
  if (found.length === 0) return { photos: 0, more: false };
  // The upload's own steps take the visit lock, so this waits for one that is finishing.
  const visitIds = found.map((p) => p.visitId);
  await lockVisits(store, visitIds);
  const stale = await store.visitPhoto.findMany({
    where: { ...where, visitId: { in: visitIds } },
    select: { id: true, visitId: true },
  });
  await store.visitPhoto.deleteMany({
    where: { ...where, id: { in: stale.map((p) => p.id) } },
  });
  await queuePhotoFiles(store, keysOf(stale));
  return { photos: stale.length, more: found.length === limit };
}

/** The clean-up itself, each batch in a transaction of its own, then one audit line with the counts. */
async function runCleanup(
  deps: CleanupDeps,
  actor: Actor,
  now: Date,
  trigger: "daily" | "manual",
): Promise<CleanupSummary> {
  let uploadsRemoved = 0;
  let visitsCleared = 0;
  let photosRemoved = 0;
  let filesDeleted = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const done = await deps.runTx((tx) => removeStaleUploads(tx, now));
    uploadsRemoved += done.photos;
    if (!done.more) break;
  }
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const done = await deps.runTx((tx) => applyRetention(tx, now));
    visitsCleared += done.visits;
    photosRemoved += done.photos;
    if (!done.more) break;
  }
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const done = await deps.runTx((tx) => processStorageDeletions(tx, deps.storage));
    filesDeleted += done.deleted;
    if (done.failed || !done.more) break;
  }
  return deps.runTx(async (tx) => {
    const summary: CleanupSummary = {
      uploadsRemoved,
      visitsCleared,
      photosRemoved,
      filesDeleted,
      waitingDeletion: await tx.storageDeletion.count(),
    };
    await logJobEvent(tx, actor, "jobs.cleanup_run", "job_settings", JOB_SETTINGS_ID, {
      trigger,
      ...summary,
    });
    return summary;
  });
}

/**
 * The daily clean-up, for owner and manager page loads in the office. It runs only when the last clean-up
 * is more than 24 hours old (or never ran), claimed with a conditional update so two page loads at once run
 * it once; otherwise it reads one row and returns null. The first run creates the settings row.
 */
export async function runDailyCleanup(
  deps: CleanupDeps,
  actor: Actor,
  now: Date = new Date(),
): Promise<CleanupSummary | null> {
  assertRole(actor, MANAGEMENT);
  const dueBefore = new Date(now.getTime() - DAY_MS);
  const claimed = await deps.runTx(async (tx) => {
    const row = await tx.jobSettings.findUnique({
      where: { id: JOB_SETTINGS_ID },
      select: { lastCleanupAt: true },
    });
    if (row && row.lastCleanupAt !== null && row.lastCleanupAt >= dueBefore) return false;
    if (!row) {
      await tx.jobSettings.createMany({ data: [{ id: JOB_SETTINGS_ID }], skipDuplicates: true });
    }
    const { count } = await tx.jobSettings.updateMany({
      where: {
        id: JOB_SETTINGS_ID,
        OR: [{ lastCleanupAt: null }, { lastCleanupAt: { lt: dueBefore } }],
      },
      data: { lastCleanupAt: now },
    });
    return count === 1;
  });
  if (!claimed) return null;
  return runCleanup(deps, actor, now, "daily");
}

/** Owner only: "Clean up now" on the settings page. Runs whatever the time of the last clean-up. */
export async function runCleanupNow(
  deps: CleanupDeps,
  actor: Actor,
  now: Date = new Date(),
): Promise<CleanupSummary> {
  assertRole(actor, OWNER_ONLY);
  await deps.runTx(async (tx) => {
    await tx.jobSettings.createMany({ data: [{ id: JOB_SETTINGS_ID }], skipDuplicates: true });
    await tx.jobSettings.update({
      where: { id: JOB_SETTINGS_ID },
      data: { lastCleanupAt: now },
      select: { id: true },
    });
  });
  return runCleanup(deps, actor, now, "manual");
}
