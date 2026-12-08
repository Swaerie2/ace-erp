// Pure photo limits and completion rules, shared by the phone and the server. Browser-safe.

import type { PhotoPhaseValue } from "./labels";

export const PHOTO_MAX_BYTES = 1_048_576;
export const THUMB_MAX_BYTES = 153_600;
/** The longest side the phone shrinks a photo to. */
export const PHOTO_TARGET_EDGE = 1600;
/** The longest side the server accepts. */
export const PHOTO_MAX_EDGE = 2000;
export const THUMB_EDGE = 480;

export const HOUSE_MAX_PHOTOS = 12;
export const COMMON_MAX_PHOTOS = 12;
export const UNIT_MAX_PHOTOS = 4;
export const NOT_DONE_MAX_PHOTOS = 2;
export const VISIT_MAX_PHOTOS = 300;

/** What the rules need to know about a photo. No unit means the house, or a complex's common area. */
export type PhotoMeta = { unitId: string | null; phase: PhotoPhaseValue };

/**
 * Why another photo cannot be added to a visit that has `existing`, or null when it can. Not-done photos
 * have a limit of their own; they count towards the visit total but not towards a house, area or unit.
 */
export function photoAddProblem(
  existing: readonly PhotoMeta[],
  add: PhotoMeta,
  isComplex: boolean,
): string | null {
  if (!isComplex && add.unitId !== null) {
    return "This property has no units, so a photo cannot have a unit number.";
  }
  if (existing.length >= VISIT_MAX_PHOTOS) {
    return `A job can have at most ${VISIT_MAX_PHOTOS} photos in total.`;
  }
  if (add.phase === "NOT_DONE") {
    return existing.filter((p) => p.phase === "NOT_DONE").length >= NOT_DONE_MAX_PHOTOS
      ? `You can add at most ${NOT_DONE_MAX_PHOTOS} photos for a job that was not done.`
      : null;
  }
  const work = existing.filter((p) => p.phase !== "NOT_DONE");
  if (!isComplex) {
    return work.length >= HOUSE_MAX_PHOTOS
      ? `A job can have at most ${HOUSE_MAX_PHOTOS} photos.`
      : null;
  }
  const inSameArea = work.filter((p) => p.unitId === add.unitId).length;
  if (add.unitId === null) {
    return inSameArea >= COMMON_MAX_PHOTOS
      ? `The common area can have at most ${COMMON_MAX_PHOTOS} photos.`
      : null;
  }
  return inSameArea >= UNIT_MAX_PHOTOS
    ? `A unit can have at most ${UNIT_MAX_PHOTOS} photos.`
    : null;
}

const has = (photos: readonly PhotoMeta[], phase: PhotoPhaseValue) =>
  photos.some((p) => p.phase === phase);

/**
 * The photos still needed before a job can be completed; empty when none. A house, or a complex's common
 * area, needs a before and an after. A unit that has either needs both, unless a reason was noted for it.
 * Not-done photos never count.
 */
export function completionPhotoProblems(
  photos: readonly PhotoMeta[],
  isComplex: boolean,
  notedUnitIds: ReadonlySet<string>,
  unitLabel: (unitId: string) => string,
): string[] {
  const work = photos.filter((p) => p.phase !== "NOT_DONE");
  const main = isComplex ? work.filter((p) => p.unitId === null) : work;
  const of = isComplex ? " of the common area" : "";
  const problems: string[] = [];
  if (!has(main, "BEFORE")) problems.push(`Add a before photo${of}.`);
  if (!has(main, "AFTER")) problems.push(`Add an after photo${of}.`);
  if (!isComplex) return problems;

  const unitIds = new Set(work.flatMap((p) => (p.unitId === null ? [] : [p.unitId])));
  const units = [...unitIds]
    .filter((id) => !notedUnitIds.has(id))
    .map((id) => ({ label: unitLabel(id), photos: work.filter((p) => p.unitId === id) }))
    .sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
  for (const unit of units) {
    if (!has(unit.photos, "BEFORE")) {
      problems.push(`Unit ${unit.label} needs a before photo, or a reason.`);
    }
    if (!has(unit.photos, "AFTER")) {
      problems.push(`Unit ${unit.label} needs an after photo, or a reason.`);
    }
  }
  return problems;
}
