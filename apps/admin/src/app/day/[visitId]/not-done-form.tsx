"use client";

import {
  NOT_DONE_MAX_PHOTOS,
  NOT_DONE_REASON_LABELS,
  NOT_DONE_REASONS,
} from "@ace/core/jobs-client";
import { useId, type ChangeEvent } from "react";
import { notDoneAction } from "../actions";
import { dayButtonClass, sectionClass, summaryClassDay } from "../_lib/ui";
import { useDayAction } from "../_lib/use-day-action";
import { DayError } from "./day-error";
import type { JobPhoto } from "./job-types";
import { QueuedThumb, StoredThumb } from "./photo-section";
import { usePhotoQueue } from "./photo-queue";

const inputClass =
  "mt-1 block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 py-2 text-charcoal";

/**
 * "Not done": the reason (rain, locked gate, truck, other), a note, and up to two photos of why. The job
 * goes to the Missed list; no email is sent.
 */
export function NotDoneForm({ visitId, photos }: { visitId: string; photos: JobPhoto[] }) {
  const { state, submit, pending } = useDayAction(notDoneAction);
  const { queue, items, waiting } = usePhotoQueue();
  const reasonId = useId();
  const noteId = useId();
  const cameraId = useId();
  const errors = state?.fieldErrors ?? {};

  const stored = photos.filter((p) => p.phase === "NOT_DONE");
  const storedIds = new Set(stored.map((p) => p.id));
  const queued = items.filter((i) => i.phase === "NOT_DONE" && !storedIds.has(i.id));
  const room = stored.length + queued.length < NOT_DONE_MAX_PHOTOS;

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) queue.add(file, { phase: "NOT_DONE", unitId: null });
    event.target.value = "";
  };

  return (
    <details className={sectionClass}>
      <summary className={summaryClassDay}>Not done</summary>
      <form onSubmit={submit} className="mt-3 space-y-4">
        <input type="hidden" name="visitId" value={visitId} />
        <div>
          <label htmlFor={reasonId} className="block text-sm font-medium text-charcoal">
            Why was the job not done?
          </label>
          <select
            id={reasonId}
            name="reason"
            defaultValue=""
            aria-invalid={errors.reason ? true : undefined}
            className={inputClass}
          >
            <option value="">Choose a reason</option>
            {NOT_DONE_REASONS.map((value) => (
              <option key={value} value={value}>
                {NOT_DONE_REASON_LABELS[value]}
              </option>
            ))}
          </select>
          {errors.reason ? (
            <p role="alert" className="text-xs text-red-700">
              {errors.reason}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor={noteId} className="block text-sm font-medium text-charcoal">
            Note (needed for Other)
          </label>
          <textarea
            id={noteId}
            name="note"
            rows={2}
            maxLength={200}
            aria-invalid={errors.note ? true : undefined}
            className={inputClass}
          />
          {errors.note ? (
            <p role="alert" className="text-xs text-red-700">
              {errors.note}
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-charcoal">Photo of why (optional)</p>
          {stored.length + queued.length > 0 ? (
            <ul className="grid grid-cols-2 gap-3">
              {stored.map((photo) => (
                <StoredThumb
                  key={photo.id}
                  photo={photo}
                  label="Not done"
                  visitId={visitId}
                  canRemove
                />
              ))}
              {queued.map((item) => (
                <QueuedThumb key={item.id} item={item} label="Not done" />
              ))}
            </ul>
          ) : null}
          {room ? (
            <label htmlFor={cameraId} className={`${dayButtonClass} cursor-pointer`}>
              Take a photo
              <input
                id={cameraId}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={onFiles}
                className="sr-only"
              />
            </label>
          ) : null}
        </div>

        <DayError state={state} />
        {waiting > 0 ? (
          <p role="status" className="text-sm text-ochre">
            Wait for the photos to arrive first.
          </p>
        ) : null}
        <button
          type="submit"
          disabled={pending || waiting > 0}
          className={`${dayButtonClass} w-full border-red-700 text-red-800 hover:bg-red-700 hover:text-white`}
        >
          {pending ? "Saving…" : "Save as not done"}
        </button>
      </form>
    </details>
  );
}
