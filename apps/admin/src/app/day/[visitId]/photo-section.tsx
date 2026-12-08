"use client";

import {
  PHOTO_PHASE_LABELS,
  PHOTO_STATE_LABELS,
  type PhotoPhaseValue,
} from "@ace/core/jobs-client";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type ChangeEvent, type FormEvent } from "react";
import { addUnitAction, type DayActionState } from "../actions";
import { removePhotoRemote } from "../_lib/photo-api";
import { dayButtonClass, sectionClass, sectionTitleClass } from "../_lib/ui";
import type { QueueItem } from "../_lib/upload-queue";
import { GuardedLink } from "../day-queues";
import { MANAGER_SIGN_IN } from "../words";
import { DayError } from "./day-error";
import { areaLabel, photoSrc, type JobPhoto, type JobUnit } from "./job-types";
import { usePhotoQueue } from "./photo-queue";

const QUEUE_STATUS_WORDS: Record<QueueItem["status"], string> = {
  preparing: "Getting ready…",
  waiting: "Waiting to upload",
  uploading: "Uploading…",
  retrying: "Trying again soon",
  failed: "Not uploaded",
  stored: "Saved",
  removed: "Removed",
};

const thumbClass = "aspect-[4/3] w-full rounded-lg bg-charcoal/10 object-cover";

/** One photo the job already has, with Remove while the job can still change. */
export function StoredThumb({
  photo,
  label,
  visitId,
  canRemove,
}: {
  photo: JobPhoto;
  label: string;
  visitId: string;
  canRemove: boolean;
}) {
  const router = useRouter();
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    setRemoving(true);
    setError(null);
    const problem = await removePhotoRemote(visitId, photo.id);
    setRemoving(false);
    if (problem) setError(problem);
    else router.refresh();
  };
  return (
    <li className="space-y-1">
      {photo.state === "STORED" ? (
        <a href={photoSrc(photo.id, "full")} target="_blank" rel="noopener noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- a private picture from our own route */}
          <img src={photoSrc(photo.id)} alt={`Photo: ${label}`} className={thumbClass} />
        </a>
      ) : (
        <div className={`${thumbClass} flex items-center justify-center text-xs text-charcoal/60`}>
          {PHOTO_STATE_LABELS[photo.state]}
        </div>
      )}
      <p className="text-xs text-charcoal/80">{label}</p>
      {canRemove ? (
        <button
          type="button"
          onClick={remove}
          disabled={removing}
          className={`${dayButtonClass} w-full`}
        >
          {removing ? "Removing…" : "Remove"}
          <span className="sr-only">: {label}</span>
        </button>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      ) : null}
    </li>
  );
}

/** A photo on its way from this phone. */
export function QueuedThumb({ item, label }: { item: QueueItem; label: string }) {
  const { queue } = usePhotoQueue();
  return (
    <li className="space-y-1">
      {item.previewUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- a picture still on this phone
        <img src={item.previewUrl} alt={`Photo on its way: ${label}`} className={thumbClass} />
      ) : (
        <div className={`${thumbClass} flex items-center justify-center text-xs text-charcoal/60`}>
          {QUEUE_STATUS_WORDS[item.status]}
        </div>
      )}
      <p className="text-xs text-charcoal/80">{label}</p>
      <p
        className={`text-xs ${item.status === "failed" || item.status === "removed" ? "text-red-700" : "text-charcoal/60"}`}
        role={item.status === "failed" || item.status === "removed" ? "alert" : "status"}
      >
        {QUEUE_STATUS_WORDS[item.status]}
        {item.error && item.status !== "uploading" ? `. ${item.error}` : ""}
      </p>
      {item.ended ? (
        <GuardedLink href="/login" className={`${dayButtonClass} w-full`} leavesDay>
          {MANAGER_SIGN_IN}
        </GuardedLink>
      ) : null}
      {item.status === "failed" && item.canRetry ? (
        <button
          type="button"
          onClick={() => queue.retry(item.id)}
          className={`${dayButtonClass} w-full`}
        >
          Retry<span className="sr-only">: {label}</span>
        </button>
      ) : null}
      {item.status !== "stored" ? (
        <button
          type="button"
          onClick={() => void queue.discard(item.id)}
          className={`${dayButtonClass} w-full`}
        >
          {item.status === "removed" ? "OK" : "Remove"}
          <span className="sr-only">: {label}</span>
        </button>
      ) : null}
    </li>
  );
}

/** "Add unit": a unit number missing from the complex, added on the spot and then selected. */
function AddUnitForm({ visitId, onAdded }: { visitId: string; onAdded: (unitId: string) => void }) {
  const [state, setState] = useState<DayActionState>(undefined);
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const boxId = useId();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      const result = await addUnitAction(undefined, data);
      setState(result);
      if (result?.ok && result.unitId) {
        onAdded(result.unitId);
        setOpen(false);
      }
    });
  };
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setState(undefined);
          setOpen(true);
        }}
        className={dayButtonClass}
      >
        Add unit
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-2">
      <input type="hidden" name="visitId" value={visitId} />
      <label htmlFor={boxId} className="block text-sm font-medium text-charcoal">
        Unit number
      </label>
      <input
        id={boxId}
        name="label"
        maxLength={20}
        autoComplete="off"
        aria-invalid={state?.fieldErrors?.label ? true : undefined}
        className="block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 text-charcoal"
      />
      {state?.fieldErrors?.label ? (
        <p role="alert" className="text-xs text-red-700">
          {state.fieldErrors.label}
        </p>
      ) : null}
      <DayError state={state} />
      <div className="flex gap-2">
        <button type="submit" disabled={pending} className={dayButtonClass}>
          {pending ? "Adding…" : "Add"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={dayButtonClass}>
          Close
        </button>
      </div>
    </form>
  );
}

/**
 * Taking photos: Before or After, on a complex the common area or a unit (the choice stays for the next
 * photo), the camera, and the photos already taken with Remove. Photos are shrunk on the phone and uploaded
 * through the queue; the job cannot be completed while any is still on its way.
 */
export function PhotoSection({
  visitId,
  isComplex,
  units,
  photos,
}: {
  visitId: string;
  isComplex: boolean;
  units: JobUnit[];
  photos: JobPhoto[];
}) {
  const { queue, items } = usePhotoQueue();
  const [phase, setPhase] = useState<Exclude<PhotoPhaseValue, "NOT_DONE">>("BEFORE");
  const [unitId, setUnitId] = useState("");
  const cameraId = useId();
  const areaId = useId();
  const open = units.filter((u) => !u.archived);
  const chosenUnit = isComplex && open.some((u) => u.id === unitId) ? unitId : "";

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    for (const file of files) {
      queue.add(file, { phase, unitId: chosenUnit === "" ? null : chosenUnit });
    }
    event.target.value = "";
  };

  const label = (p: { phase: PhotoPhaseValue; unitId: string | null }) =>
    [PHOTO_PHASE_LABELS[p.phase], areaLabel(p.unitId, isComplex, units)].filter(Boolean).join(", ");

  const stored = photos.filter((p) => p.phase !== "NOT_DONE");
  const storedIds = new Set(stored.map((p) => p.id));
  const queued = items.filter((i) => i.phase !== "NOT_DONE" && !storedIds.has(i.id));

  return (
    <section className={`${sectionClass} space-y-4`} aria-labelledby={`${cameraId}-title`}>
      <h2 id={`${cameraId}-title`} className={sectionTitleClass}>
        Photos
      </h2>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-charcoal">Photo of</legend>
        <div className="grid grid-cols-2 gap-2">
          {(["BEFORE", "AFTER"] as const).map((value) => (
            <label
              key={value}
              className={`flex min-h-11 cursor-pointer items-center justify-center rounded-full px-4 text-sm font-semibold ring-1 ${phase === value ? "bg-forest text-cream ring-forest" : "bg-white text-forest ring-forest/30"}`}
            >
              <input
                type="radio"
                name="phase"
                value={value}
                checked={phase === value}
                onChange={() => setPhase(value)}
                className="sr-only"
              />
              {PHOTO_PHASE_LABELS[value]}
            </label>
          ))}
        </div>
      </fieldset>

      {isComplex ? (
        <div className="space-y-2">
          <label htmlFor={areaId} className="block text-sm font-medium text-charcoal">
            Where
          </label>
          <select
            id={areaId}
            value={chosenUnit}
            onChange={(e) => setUnitId(e.target.value)}
            className="block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 text-charcoal"
          >
            <option value="">Common area</option>
            {open.map((u) => (
              <option key={u.id} value={u.id}>
                Unit {u.label}
              </option>
            ))}
          </select>
          <AddUnitForm visitId={visitId} onAdded={setUnitId} />
        </div>
      ) : null}

      <div>
        <label
          htmlFor={cameraId}
          className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center rounded-full bg-forest px-5 py-3 font-display text-base font-semibold text-cream hover:bg-forest-deep focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-forest"
        >
          Take {phase === "AFTER" ? "an" : "a"} {PHOTO_PHASE_LABELS[phase].toLowerCase()} photo
          {isComplex
            ? ` (${chosenUnit === "" ? "common area" : `unit ${open.find((u) => u.id === chosenUnit)?.label ?? ""}`})`
            : ""}
          <input
            id={cameraId}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={onFiles}
            className="sr-only"
          />
        </label>
      </div>

      {stored.length + queued.length === 0 ? (
        <p className="text-sm text-charcoal/70">No photos yet.</p>
      ) : (
        <ul className="grid grid-cols-2 gap-3">
          {stored.map((photo) => (
            <StoredThumb
              key={photo.id}
              photo={photo}
              label={label(photo)}
              visitId={visitId}
              canRemove
            />
          ))}
          {queued.map((item) => (
            <QueuedThumb key={item.id} item={item} label={label(item)} />
          ))}
        </ul>
      )}
    </section>
  );
}
