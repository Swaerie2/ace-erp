// The jobs settings (owner): how long photos and signatures are kept, the last clean-up, and the storage used.
// One row (id "singleton"); no row yet means the defaults.

import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { logJobEvent } from "./store";

export const JOB_SETTINGS_ID = "singleton";
/** Photos and signatures are removed this many months after the visit. */
export const PHOTO_RETENTION_CHOICES = [6, 12] as const;
export type PhotoRetentionMonths = (typeof PHOTO_RETENTION_CHOICES)[number];
export const DEFAULT_PHOTO_RETENTION_MONTHS: PhotoRetentionMonths = 12;

const CHOOSE_MONTHS = "Choose 6 or 12 months.";

export type JobSettingsView = {
  photoRetentionMonths: PhotoRetentionMonths;
  lastCleanupAt: Date | null;
  /** Stored photos (both files counted in `bytes`), and files still waiting to be deleted. */
  storage: { photos: number; bytes: number; waitingDeletion: number };
};

/** The retention setting, or the default when there is no row. No role check: not in the barrel. */
export async function readRetentionMonths(
  store: Pick<Db, "jobSettings">,
): Promise<PhotoRetentionMonths> {
  const row = await store.jobSettings.findUnique({
    where: { id: JOB_SETTINGS_ID },
    select: { photoRetentionMonths: true },
  });
  return row?.photoRetentionMonths === 6 ? 6 : DEFAULT_PHOTO_RETENTION_MONTHS;
}

/** Owner only: the settings page. */
export async function getJobSettings(
  store: Pick<Db, "jobSettings" | "visitPhoto" | "storageDeletion">,
  actor: Actor,
): Promise<JobSettingsView> {
  assertRole(actor, OWNER_ONLY);
  const row = await store.jobSettings.findUnique({
    where: { id: JOB_SETTINGS_ID },
    select: { photoRetentionMonths: true, lastCleanupAt: true },
  });
  const stored = await store.visitPhoto.aggregate({
    where: { state: "STORED" },
    _count: { _all: true },
    _sum: { byteSize: true, thumbSize: true },
  });
  const waitingDeletion = await store.storageDeletion.count();
  return {
    photoRetentionMonths: row?.photoRetentionMonths === 6 ? 6 : DEFAULT_PHOTO_RETENTION_MONTHS,
    lastCleanupAt: row?.lastCleanupAt ?? null,
    storage: {
      photos: stored._count._all,
      bytes: (stored._sum.byteSize ?? 0) + (stored._sum.thumbSize ?? 0),
      waitingDeletion,
    },
  };
}

/**
 * Owner only: keep photos and signatures for 6 or 12 months. The next clean-up applies it. A save that
 * changes nothing writes nothing (no row is made just to hold the default).
 */
export async function updateJobSettings(
  store: Pick<Db, "jobSettings" | "auditLog">,
  actor: Actor,
  input: { photoRetentionMonths: number },
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const months = input.photoRetentionMonths;
  if (months !== 6 && months !== 12) throw new DomainError(CHOOSE_MONTHS);
  if ((await readRetentionMonths(store)) === months) return;
  await store.jobSettings.createMany({ data: [{ id: JOB_SETTINGS_ID }], skipDuplicates: true });
  const { count } = await store.jobSettings.updateMany({
    where: { id: JOB_SETTINGS_ID, photoRetentionMonths: { not: months } },
    data: { photoRetentionMonths: months, updatedById: actor.id },
  });
  if (count === 0) return;
  await logJobEvent(store, actor, "job_settings.updated", "job_settings", JOB_SETTINGS_ID, {
    photoRetentionMonths: months,
  });
}
