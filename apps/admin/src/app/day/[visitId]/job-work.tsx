"use client";

import type { VisitStatusValue } from "@ace/core/jobs-client";
import { CompleteForm } from "./complete-form";
import type { JobItem, JobPhoto, JobUnit, JobUnitNote } from "./job-types";
import { NotDoneForm } from "./not-done-form";
import { PhotoQueueProvider } from "./photo-queue";
import { PhotoSection } from "./photo-section";
import { UnitNotes } from "./unit-notes";
import { WorkList } from "./work-list";

/**
 * Everything that changes an open job on the phone, around one photo upload queue: photos, the work list,
 * unit reasons and completion once someone has arrived, and "Not done" before or after arriving.
 */
export function JobWork({
  visitId,
  status,
  isComplex,
  units,
  items,
  photos,
  unitNotes,
  signerName,
}: {
  visitId: string;
  status: VisitStatusValue;
  isComplex: boolean;
  units: JobUnit[];
  items: JobItem[];
  photos: JobPhoto[];
  unitNotes: JobUnitNote[];
  signerName: string;
}) {
  const started = status === "IN_PROGRESS";
  return (
    <PhotoQueueProvider visitId={visitId} storedIds={photos.map((p) => p.id)}>
      <div className="space-y-5">
        {started ? (
          <>
            <PhotoSection visitId={visitId} isComplex={isComplex} units={units} photos={photos} />
            <WorkList visitId={visitId} items={items} />
            {isComplex ? (
              <UnitNotes visitId={visitId} units={units} photos={photos} notes={unitNotes} />
            ) : null}
            <CompleteForm visitId={visitId} signerName={signerName} />
          </>
        ) : null}
        <NotDoneForm visitId={visitId} photos={photos} />
      </div>
    </PhotoQueueProvider>
  );
}
