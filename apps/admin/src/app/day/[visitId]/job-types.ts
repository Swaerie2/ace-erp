// What the job screen's browser parts get from the server page: plain values only (no prices, contacts or
// money exist in a job anyway).

import type { JobView } from "@ace/core";

export type JobPhoto = JobView["photos"][number];
export type JobUnit = JobView["units"][number];
export type JobItem = JobView["items"][number];
export type JobUnitNote = JobView["unitNotes"][number];

/** The words for where a photo was taken: the unit's number, or "Common area" on a complex. */
export function areaLabel(
  unitId: string | null,
  isComplex: boolean,
  units: readonly JobUnit[],
): string | null {
  if (!isComplex) return null;
  if (unitId === null) return "Common area";
  const label = units.find((u) => u.id === unitId)?.label;
  return label ? `Unit ${label}` : "A unit";
}

/** Photos stored or still on their way for one place: a house, the common area or a unit. */
export function photoSet(
  photos: readonly { unitId: string | null; phase: string }[],
  unitId: string | null,
) {
  const here = photos.filter((p) => p.unitId === unitId);
  return {
    before: here.some((p) => p.phase === "BEFORE"),
    after: here.some((p) => p.phase === "AFTER"),
    any: here.some((p) => p.phase === "BEFORE" || p.phase === "AFTER"),
  };
}

/** "/api/day/photos/<id>?size=small": the phone's own private photo route. */
export const photoSrc = (photoId: string, size: "small" | "full" = "small") =>
  `/api/day/photos/${encodeURIComponent(photoId)}?size=${size}`;
