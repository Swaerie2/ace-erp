import { assertRole, MANAGEMENT, type Actor } from "../customers/access";
import type { PhotoStorage } from "../jobs/storage";
import { addMonthsToDate } from "../jobs/schedule";
import type { TxRunner } from "../portal/access";
import { fromDateString, todaySA } from "../quotes/reference";
import { DEFAULT_PHOTO_RETENTION_MONTHS, WAGES_SETTINGS_ID } from "./config";
import { attendanceKey } from "./storage";
import { logAttendanceEvent } from "./store";

const BATCH = 200;
const MAX_BATCHES = 10;
const DAY_MS = 86_400_000;

/** The first day whose selfies are still kept: `months` before today in South Africa. */
export function retentionCutoffDate(now: Date, months: number): string {
  return addMonthsToDate(todaySA(now), -months);
}

/**
 * Removes selfies older than the retention time (the setting, default 2 months, counted from the day's date):
 * the file first, then `photoState = DELETED`. A storage failure leaves the rows as they are for the next run
 * and returns null. Runs at most once a day (`lastCleanupAt`). The rows and their times are never deleted.
 */
export async function runAttendanceCleanup(
  deps: { runTx: TxRunner; storage: PhotoStorage },
  actor: Actor,
  now: Date = new Date(),
): Promise<{ photosRemoved: number } | null> {
  assertRole(actor, MANAGEMENT);
  const settings = await deps.runTx(async (tx) => {
    const row = await tx.wagesSettings.findUnique({
      where: { id: WAGES_SETTINGS_ID },
      select: { photoRetentionMonths: true, lastCleanupAt: true },
    });
    if (!row) {
      await tx.wagesSettings.createMany({
        data: [{ id: WAGES_SETTINGS_ID }],
        skipDuplicates: true,
      });
      return { photoRetentionMonths: DEFAULT_PHOTO_RETENTION_MONTHS, lastCleanupAt: null };
    }
    return row;
  });
  if (settings.lastCleanupAt !== null && settings.lastCleanupAt.getTime() >= now.getTime() - DAY_MS)
    return null;

  const cutoff = fromDateString(retentionCutoffDate(now, settings.photoRetentionMonths));
  let removed = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const rows = await deps.runTx((tx) =>
      tx.attendance.findMany({
        where: { photoState: "STORED", date: { lt: cutoff } },
        orderBy: { id: "asc" },
        take: BATCH,
        select: { id: true },
      }),
    );
    if (rows.length === 0) break;
    try {
      await deps.storage.remove(rows.map((row) => attendanceKey(row.id)));
    } catch {
      return null;
    }
    await deps.runTx((tx) =>
      tx.attendance.updateMany({
        where: { id: { in: rows.map((row) => row.id) }, photoState: "STORED" },
        data: { photoState: "DELETED" },
      }),
    );
    removed += rows.length;
    if (rows.length < BATCH) break;
  }
  await deps.runTx(async (tx) => {
    await tx.wagesSettings.updateMany({
      where: { id: WAGES_SETTINGS_ID },
      data: { lastCleanupAt: now },
    });
    if (removed > 0)
      await logAttendanceEvent(tx, actor, "attendance.photos_removed", todaySA(now), {
        count: removed,
      });
  });
  return { photosRemoved: removed };
}
