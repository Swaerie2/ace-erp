"use client";

import { useId } from "react";
import { setUnitNoteAction } from "../actions";
import { dayButtonClass, sectionClass, sectionTitleClass } from "../_lib/ui";
import { useDayAction } from "../_lib/use-day-action";
import { DayError } from "./day-error";
import { photoSet, type JobPhoto, type JobUnit, type JobUnitNote } from "./job-types";

type UnitNeed = { unit: JobUnit; missing: string; note: string | null };

/** Units with a photo but not both before and after, and units that already have a note. */
export function unitsNeedingReasons(
  units: readonly JobUnit[],
  photos: readonly JobPhoto[],
  notes: readonly JobUnitNote[],
): UnitNeed[] {
  const noted = new Map(notes.map((n) => [n.unitId, n.reason]));
  return units.flatMap((unit) => {
    const set = photoSet(photos, unit.id);
    const note = noted.get(unit.id) ?? null;
    const incomplete = set.any && !(set.before && set.after);
    if (!incomplete && note === null) return [];
    const missing = !set.any
      ? "No photos"
      : !set.before
        ? "No before photo"
        : !set.after
          ? "No after photo"
          : "Before and after photos taken";
    return [{ unit, missing, note }];
  });
}

function UnitNoteForm({ visitId, need }: { visitId: string; need: UnitNeed }) {
  const { state, submit, pending } = useDayAction(setUnitNoteAction);
  const boxId = useId();
  return (
    <li className="space-y-2 py-3">
      <p className="text-sm font-semibold text-charcoal">
        Unit {need.unit.label}: {need.missing}
      </p>
      <form onSubmit={submit} className="space-y-2">
        <input type="hidden" name="visitId" value={visitId} />
        <input type="hidden" name="unitId" value={need.unit.id} />
        <label htmlFor={boxId} className="block text-sm font-medium text-charcoal">
          Reason
        </label>
        <input
          id={boxId}
          name="reason"
          maxLength={200}
          defaultValue={need.note ?? ""}
          className="block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 text-charcoal"
        />
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={pending} className={dayButtonClass}>
            {pending ? "Saving…" : "Save reason"}
            <span className="sr-only">: unit {need.unit.label}</span>
          </button>
          {need.note !== null ? (
            <button
              type="submit"
              name="reason"
              value=""
              disabled={pending}
              className={dayButtonClass}
            >
              Remove reason<span className="sr-only">: unit {need.unit.label}</span>
            </button>
          ) : null}
        </div>
        <DayError state={state} />
      </form>
    </li>
  );
}

/** Why a photographed unit has no full set of photos. */
export function UnitNotes({
  visitId,
  units,
  photos,
  notes,
}: {
  visitId: string;
  units: JobUnit[];
  photos: JobPhoto[];
  notes: JobUnitNote[];
}) {
  const needs = unitsNeedingReasons(units, photos, notes);
  if (needs.length === 0) return null;
  return (
    <section className={sectionClass}>
      <h2 className={sectionTitleClass}>Units without both photos</h2>
      <p className="text-sm text-charcoal/70">
        A unit with a photo needs a before and an after photo, or a reason.
      </p>
      <ul className="divide-y divide-charcoal/10">
        {needs.map((need) => (
          <UnitNoteForm key={need.unit.id} visitId={visitId} need={need} />
        ))}
      </ul>
    </section>
  );
}
