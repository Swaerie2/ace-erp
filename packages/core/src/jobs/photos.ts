// Photos of a job: uploading one (checked, cleaned of location and camera data, stored in the private bucket),
// removing one before the job is completed, and reading the files back for the staff screens and, through a
// shared secret, for the client's report.
//
// Every function checks who is asking first: `requireVisitAccess` for staff and handed-over phones, the
// shared secret for the report. Keys are built only from checked uuids (storage.ts). Audit lines hold ids
// and fixed words only, never a key, a name or a secret; storage errors never get past fixed words.

import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { DomainError } from "../customers/access";
import type { Db } from "../db";
import type { TxRunner } from "../portal/access";
import { recheckVisitAccess, requireVisitAccess, type JobActor } from "./access";
import { getReportMediaSecret } from "./config";
import { cleanJpeg } from "./jpeg";
import { PHOTO_PHASES, type PhotoPhaseValue, type VisitStatusValue } from "./labels";
import { PHOTO_MAX_BYTES, THUMB_MAX_BYTES, photoAddProblem } from "./photo-rules";
import { PHOTO_SIZES, photoKey, photoKeys, type PhotoSize, type PhotoStorage } from "./storage";
import { JOB_MESSAGES, lockPhotoKeys, lockVisits, logJobEvent, type JobStore } from "./store";
import { stateError } from "./work";

/** What the photo functions need. Works with the normal connection or a transaction. */
export type PhotoStore = JobStore & Pick<Db, "storageDeletion">;

export const PHOTO_MESSAGES = {
  /** A storage failure: the phone keeps the photo and tries again. */
  notSaved: "The photo could not be saved. Try again.",
  /** The photo id cannot be used (not a uuid, or already used for another job or another tag). */
  retake: "That photo could not be saved. Take it again.",
  choosePhase: "Choose before or after.",
  tooLarge: "That photo is too large.",
  /** The photo was removed (or its job's photos were) while its files were being stored. */
  removed: "That photo has been removed.",
} as const;

export type PhotoUpload = {
  /** Made on the phone and kept across retries, so a retried upload finds its own row. */
  photoId: string;
  phase: PhotoPhaseValue;
  /** A unit of the complex, or null for a house or a complex's common area. */
  unitId: string | null;
  /** The picture, shrunk on the phone (at most PHOTO_MAX_BYTES once cleaned). */
  full: Uint8Array;
  /** The small picture (at most THUMB_MAX_BYTES once cleaned). */
  thumb: Uint8Array;
};

/** "already stored": the same photo arrived before; nothing was changed. */
export type UploadOutcome = "stored" | "already stored";

const JPEG = "image/jpeg";

const isUuid = (value: unknown): value is string =>
  typeof value === "string" && z.uuid().safeParse(value).success;

const notFound = () => new DomainError(JOB_MESSAGES.jobNotFound);

/**
 * Queues photo files to be deleted from storage (see cleanup.ts). It takes the keys' locks first, so it
 * waits for a deletion step that is removing the same keys and then queues them again (otherwise a file
 * stored meanwhile could be left with no row and no queue entry). No access check: not in the barrel.
 */
export async function queuePhotoFiles(
  store: Pick<Db, "storageDeletion" | "$executeRaw">,
  keys: readonly string[],
): Promise<void> {
  if (keys.length === 0) return;
  await lockPhotoKeys(store, keys);
  await store.storageDeletion.createMany({
    data: keys.map((objectKey) => ({ objectKey })),
    skipDuplicates: true,
  });
}

/** The cleaned file, or a refusal. Cleaning can make a hand-made file 2 bytes longer, so its own length counts. */
function cleaned(bytes: Uint8Array, maxBytes: number) {
  const result = cleanJpeg(bytes, maxBytes);
  if (result.bytes.length < 1 || result.bytes.length > maxBytes) {
    throw new DomainError(PHOTO_MESSAGES.tooLarge);
  }
  return result;
}

/** A photo whose row is written and whose files are to be stored. */
type Claimed = {
  id: string;
  visitId: string;
  phase: PhotoPhaseValue;
  unitId: string | null;
  full: Uint8Array;
  small: Uint8Array;
  keys: { full: string; small: string };
  /** The row's `createdAt` as this try wrote it, so this try removes only a row it wrote. */
  stamp: Date;
};

/** Statuses a job may be in to take a photo of this phase. */
const openFor = (phase: PhotoPhaseValue): readonly VisitStatusValue[] =>
  phase === "NOT_DONE" ? ["PLANNED", "IN_PROGRESS"] : ["IN_PROGRESS"];

/**
 * Transaction 1: access, the files, the job's state, the unit and the photo limits, then (under the visit
 * lock, read again) the UPLOADING row. Null when this photo is already stored.
 */
async function claimUpload(
  tx: PhotoStore,
  who: JobActor,
  visitId: string,
  input: PhotoUpload,
  now: Date,
): Promise<Claimed | null> {
  const visit = await requireVisitAccess(tx, who, visitId, { mode: "write", now });
  if (!isUuid(input.photoId)) throw new DomainError(PHOTO_MESSAGES.retake);
  if (!PHOTO_PHASES.includes(input.phase)) throw new DomainError(PHOTO_MESSAGES.choosePhase);
  if (input.unitId !== null && !isUuid(input.unitId)) {
    throw new DomainError(JOB_MESSAGES.unitNotFound);
  }
  const id = input.photoId.toLowerCase();
  const { phase } = input;
  const unitId = input.unitId === null ? null : input.unitId.toLowerCase();
  const full = cleaned(input.full, PHOTO_MAX_BYTES);
  const small = cleaned(input.thumb, THUMB_MAX_BYTES);

  /** "new" or "resume" when the row may be written; "stored" when it is already done. */
  const check = async (): Promise<"new" | "resume" | "stored"> => {
    const existing = await tx.visitPhoto.findUnique({
      where: { id },
      select: { visitId: true, unitId: true, phase: true, state: true },
    });
    if (existing) {
      if (existing.visitId !== visit.id) throw new DomainError(PHOTO_MESSAGES.retake);
      if (existing.state === "STORED") return "stored";
      if (existing.phase !== phase || existing.unitId !== unitId) {
        throw new DomainError(PHOTO_MESSAGES.retake);
      }
    }
    const row = await tx.visit.findUnique({
      where: { id: visit.id },
      select: {
        status: true,
        propertyId: true,
        property: { select: { isComplex: true, customer: { select: { anonymisedAt: true } } } },
      },
    });
    // Deleted since the access check (the refresh removes visits nobody started).
    if (!row) throw notFound();
    if (!openFor(phase).includes(row.status)) throw stateError(row.status);
    if (row.property.customer.anonymisedAt) {
      throw new DomainError(JOB_MESSAGES.customerAnonymised);
    }
    if (unitId !== null) {
      const unit = await tx.propertyUnit.findFirst({
        where: { id: unitId, propertyId: row.propertyId, archivedAt: null },
        select: { id: true },
      });
      if (!unit) throw new DomainError(JOB_MESSAGES.unitNotFound);
    }
    const others = await tx.visitPhoto.findMany({
      where: { visitId: visit.id, id: { not: id } },
      select: { unitId: true, phase: true },
    });
    const problem = photoAddProblem(others, { unitId, phase }, row.property.isComplex);
    if (problem) throw new DomainError(problem);
    return existing ? "resume" : "new";
  };

  if ((await check()) === "stored") return null;
  // Completion counts the photos still uploading under this lock, so the row is written under it too.
  await lockVisits(tx, [visit.id]);
  // The visit may have moved to another team or day (or the hand-over ended) since the first check.
  await recheckVisitAccess(tx, who, visit, { now });
  const found = await check();
  if (found === "stored") return null;

  const keys = photoKeys(visit.id, id);
  // A failed earlier try may have queued these files for deletion: they are this photo's again.
  await lockPhotoKeys(tx, [keys.full, keys.small]);
  await tx.storageDeletion.deleteMany({ where: { objectKey: { in: [keys.full, keys.small] } } });

  const sizes = {
    byteSize: full.bytes.length,
    thumbSize: small.bytes.length,
    width: full.width,
    height: full.height,
  };
  // Every try stamps the row with its own time, later than any earlier try's: the stale-upload clean-up
  // then sees a resumed upload as new, and a failed try removes the row only if no later try took it over.
  const prior =
    found === "resume"
      ? await tx.visitPhoto.findUnique({ where: { id }, select: { createdAt: true } })
      : null;
  const stamp = new Date(Math.max(now.getTime(), (prior?.createdAt.getTime() ?? 0) + 1));
  const { count } =
    found === "resume"
      ? await tx.visitPhoto.updateMany({
          where: { id, visitId: visit.id, state: "UPLOADING" },
          data: { ...sizes, createdAt: stamp },
        })
      : // A conflict means the id was just used for another job: refused below, not an aborted transaction.
        await tx.visitPhoto.createMany({
          data: [
            {
              id,
              visitId: visit.id,
              unitId,
              phase,
              state: "UPLOADING",
              ...sizes,
              createdAt: stamp,
            },
          ],
          skipDuplicates: true,
        });
  if (count !== 1) throw new DomainError(PHOTO_MESSAGES.retake);
  return {
    id,
    visitId: visit.id,
    phase,
    unitId,
    full: full.bytes,
    small: small.bytes,
    keys,
    stamp,
  };
}

/**
 * After a storage failure: the row this try wrote goes and both files are queued, unless another try has
 * taken the row over since (a later stamp) or already stored it. Then the files are that try's.
 */
async function abandonUpload(tx: PhotoStore, photo: Claimed): Promise<void> {
  await tx.visitPhoto.deleteMany({
    where: { id: photo.id, visitId: photo.visitId, state: "UPLOADING", createdAt: photo.stamp },
  });
  const left = await tx.visitPhoto.findUnique({
    where: { id: photo.id },
    select: { visitId: true },
  });
  if (left?.visitId === photo.visitId) return;
  await queuePhotoFiles(tx, [photo.keys.full, photo.keys.small]);
}

/**
 * Transaction 2: marks the photo stored if its row is still uploading on its job and the job's photos have
 * not been removed. Otherwise the files just stored are queued for deletion. Returns rather than throws, so
 * what it writes is kept.
 */
async function finishUpload(
  tx: PhotoStore,
  who: JobActor,
  photo: Claimed,
): Promise<UploadOutcome | "removed"> {
  await lockVisits(tx, [photo.visitId]);
  const visit = await tx.visit.findUnique({
    where: { id: photo.visitId },
    select: { mediaRemovedAt: true },
  });
  if (visit && visit.mediaRemovedAt === null) {
    const { count } = await tx.visitPhoto.updateMany({
      where: { id: photo.id, visitId: photo.visitId, state: "UPLOADING" },
      data: { state: "STORED" },
    });
    if (count === 1) {
      await logJobEvent(tx, who, "visit.photo_added", "visit", photo.visitId, {
        photoId: photo.id,
        phase: photo.phase,
        ...(photo.unitId === null ? {} : { unitId: photo.unitId }),
      });
      return "stored";
    }
  }
  const row = await tx.visitPhoto.findUnique({
    where: { id: photo.id },
    select: { visitId: true, state: true },
  });
  if (row?.visitId === photo.visitId) {
    // Another try of the same photo finished first: the files are that row's.
    if (row.state === "STORED") return "already stored";
    // Still uploading on a job whose photos were removed meanwhile.
    await tx.visitPhoto.deleteMany({
      where: { id: photo.id, visitId: photo.visitId, state: "UPLOADING" },
    });
  }
  await queuePhotoFiles(tx, [photo.keys.full, photo.keys.small]);
  return "removed";
}

/**
 * Adds a photo to a job. Both files must be real JPEGs within the size limits once cleaned (location, camera
 * and other descriptive data are taken out); the stored files are the cleaned ones, with their own sizes.
 * Before and after photos need the job in progress; a not-done photo may also be added before arriving. A
 * unit must be an unarchived unit of the job's property, and the photo limits apply.
 *
 * Three steps: a transaction that writes the photo as UPLOADING (under the visit lock, so completion cannot
 * miss it), storing both files, and a transaction that marks it STORED. Sending the same photo id again
 * resumes it, or answers "already stored"; the id on another job is refused. If storing fails, the row is
 * removed, both files are queued for deletion and PHOTO_MESSAGES.notSaved is thrown.
 */
export async function uploadVisitPhoto(
  deps: { runTx: TxRunner; storage: PhotoStorage },
  who: JobActor,
  visitId: string,
  input: PhotoUpload,
  now: Date = new Date(),
): Promise<UploadOutcome> {
  const photo = await deps.runTx((tx) => claimUpload(tx, who, visitId, input, now));
  if (!photo) return "already stored";
  try {
    await deps.storage.put(photo.keys.full, photo.full, JPEG);
    await deps.storage.put(photo.keys.small, photo.small, JPEG);
  } catch {
    // The storage's own words are dropped here on purpose.
    await deps.runTx((tx) => abandonUpload(tx, photo));
    throw new DomainError(PHOTO_MESSAGES.notSaved);
  }
  const outcome = await deps.runTx((tx) => finishUpload(tx, who, photo));
  if (outcome === "removed") throw new DomainError(PHOTO_MESSAGES.removed);
  return outcome;
}

/**
 * Removes a photo from a job that is not completed (planned or in progress): its row is deleted and both
 * files are queued for deletion. A photo that is not on this job (already removed, say) writes nothing.
 * Run it in a transaction.
 */
export async function removePhoto(
  store: PhotoStore,
  who: JobActor,
  visitId: string,
  photoId: string,
  now: Date = new Date(),
): Promise<void> {
  const visit = await requireVisitAccess(store, who, visitId, { mode: "write", now });
  if (!isUuid(photoId)) return;
  const id = photoId.toLowerCase();
  /** True when the photo is there to remove. */
  const check = async () => {
    const row = await store.visit.findUnique({ where: { id: visit.id }, select: { status: true } });
    if (!row) throw notFound();
    if (row.status !== "PLANNED" && row.status !== "IN_PROGRESS") throw stateError(row.status);
    const photo = await store.visitPhoto.findFirst({
      where: { id, visitId: visit.id },
      select: { id: true },
    });
    return photo !== null;
  };
  if (!(await check())) return;
  await lockVisits(store, [visit.id]);
  await recheckVisitAccess(store, who, visit, { now });
  if (!(await check())) return;
  await store.visitPhoto.deleteMany({ where: { id, visitId: visit.id } });
  const keys = photoKeys(visit.id, id);
  await queuePhotoFiles(store, [keys.full, keys.small]);
  await logJobEvent(store, who, "visit.photo_removed", "visit", visit.id, { photoId: id });
}

/**
 * The small or full file of a photo, for whoever may see its job: owner and manager any job, crew and a
 * handed-over phone their own team's job today. An unknown photo is refused like a job they may not see.
 * Null while the photo is still uploading, or when its file is not in the storage.
 */
export async function readPhoto(
  store: Pick<JobStore, "visit" | "visitPhoto" | "teamMember" | "fieldSession">,
  storage: PhotoStorage,
  who: JobActor,
  photoId: string,
  size: PhotoSize,
  now: Date = new Date(),
): Promise<Uint8Array | null> {
  if (!isUuid(photoId) || !PHOTO_SIZES.includes(size)) throw notFound();
  const photo = await store.visitPhoto.findUnique({
    where: { id: photoId },
    select: { id: true, visitId: true, state: true },
  });
  if (!photo) throw notFound();
  await requireVisitAccess(store, who, photo.visitId, { mode: "read", now });
  if (photo.state !== "STORED") return null;
  return storage.get(photoKey(photo.visitId, photo.id, size));
}

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

/**
 * True only when `given` equals the configured report media secret. Both are hashed first, so the
 * comparison takes the same time whatever their lengths. A secret that is not configured (or is too short)
 * matches nothing.
 */
function secretMatches(given: unknown, env: NodeJS.ProcessEnv): boolean {
  let expected: string;
  try {
    expected = getReportMediaSecret(env);
  } catch {
    return false;
  }
  if (typeof given !== "string" || given === "" || expected === "") return false;
  return timingSafeEqual(digest(given), digest(expected));
}

/**
 * A photo file for the client's report, asked for by the portal through the staff app's media route. The
 * shared secret is the authority and is checked here. Only a stored before or after photo of a completed job
 * whose photos have not been removed is served (the portal checks this too); a wrong secret, an unknown photo,
 * a not-done photo or any other state all give null.
 */
export async function readPhotoForReport(
  store: Pick<Db, "visitPhoto">,
  storage: PhotoStorage,
  request: { secret: string; photoId: string; size: PhotoSize },
  env: NodeJS.ProcessEnv = process.env,
): Promise<Uint8Array | null> {
  if (!secretMatches(request.secret, env)) return null;
  if (!isUuid(request.photoId) || !PHOTO_SIZES.includes(request.size)) return null;
  const photo = await store.visitPhoto.findUnique({
    where: { id: request.photoId },
    select: {
      id: true,
      visitId: true,
      state: true,
      phase: true,
      visit: { select: { status: true, mediaRemovedAt: true } },
    },
  });
  if (
    !photo ||
    photo.state !== "STORED" ||
    (photo.phase !== "BEFORE" && photo.phase !== "AFTER") ||
    photo.visit.status !== "COMPLETED" ||
    photo.visit.mediaRemovedAt !== null
  ) {
    return null;
  }
  return storage.get(photoKey(photo.visitId, photo.id, request.size));
}
