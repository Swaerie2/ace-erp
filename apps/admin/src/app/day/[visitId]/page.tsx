import {
  DomainError,
  getDb,
  getJob,
  NOT_DONE_REASON_LABELS,
  PHOTO_PHASE_LABELS,
  SITE_NO_SIGN_REASON_LABELS,
  VISIT_STATUS_LABELS,
  type JobView,
} from "@ace/core";
import { SignatureSvg } from "@ace/ui/signature-svg";
import Link from "next/link";
import { currentFieldActor, getJobActor } from "@/lib/job-actor";
import { first } from "@/lib/search-params";
import { formatFullDay } from "../../(staff)/jobs/ui";
import { dayLinkClass, HandoverEnded, sectionClass, sectionTitleClass, WhoBar } from "../_lib/ui";
import { GuardedLink } from "../day-queues";
import { ArriveButton } from "./arrive-button";
import { areaLabel, photoSrc } from "./job-types";
import { JobWork } from "./job-work";

type Param = string | string[] | undefined;

const time = new Intl.DateTimeFormat("en-ZA", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Africa/Johannesburg",
});

/** The job after it was completed or marked not done: nothing here can change it. */
function ReadOnlyJob({ job }: { job: JobView }) {
  const team = job.signOffs.find((s) => s.kind === "TEAM");
  const site = job.signOffs.find((s) => s.kind === "SITE");
  return (
    <div className="space-y-5">
      {job.status === "MISSED" && job.notDoneReason ? (
        <section className={sectionClass}>
          <h2 className={sectionTitleClass}>Not done</h2>
          <p className="text-sm text-charcoal">{NOT_DONE_REASON_LABELS[job.notDoneReason]}</p>
          {job.notDoneNote ? (
            <p className="whitespace-pre-line break-words text-sm text-charcoal">
              {job.notDoneNote}
            </p>
          ) : null}
        </section>
      ) : null}

      {job.items.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={sectionTitleClass}>Work</h2>
          <ul className="mt-2 space-y-2">
            {job.items.map((item) => (
              <li key={item.id} className="text-sm">
                <p className="break-words font-semibold text-charcoal">{item.description}</p>
                <p className="text-charcoal/70">
                  {item.done === true
                    ? "Done"
                    : item.done === false
                      ? `Not done: ${item.undoneReason ?? ""}`
                      : "Not ticked"}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {job.photos.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={sectionTitleClass}>Photos</h2>
          <ul className="mt-2 grid grid-cols-2 gap-3">
            {job.photos.map((photo) => {
              const label = [
                PHOTO_PHASE_LABELS[photo.phase],
                areaLabel(photo.unitId, job.isComplex, job.units),
              ]
                .filter(Boolean)
                .join(", ");
              return (
                <li key={photo.id} className="space-y-1">
                  {photo.state === "STORED" ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a private picture from our own route
                    <img
                      src={photoSrc(photo.id)}
                      alt={`Photo: ${label}`}
                      className="aspect-[4/3] w-full rounded-lg bg-charcoal/10 object-cover"
                    />
                  ) : null}
                  <p className="text-xs text-charcoal/80">{label}</p>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {job.unitNotes.length > 0 ? (
        <section className={sectionClass}>
          <h2 className={sectionTitleClass}>Unit reasons</h2>
          <ul className="mt-2 space-y-1 text-sm text-charcoal">
            {job.unitNotes.map((note) => (
              <li key={note.unitId}>
                {areaLabel(note.unitId, true, job.units)}: {note.reason}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {job.status === "COMPLETED" ? (
        <section className={`${sectionClass} space-y-3`}>
          <h2 className={sectionTitleClass}>Sign-off</h2>
          {job.note ? (
            <p className="whitespace-pre-line break-words text-sm text-charcoal">{job.note}</p>
          ) : null}
          {team ? (
            <div>
              <p className="text-sm text-charcoal">
                Team: <span className="font-semibold">{team.name}</span>
              </p>
              <SignatureSvg strokes={team.strokes} label={`Signature of ${team.name}`} />
            </div>
          ) : null}
          {site ? (
            <div>
              <p className="text-sm text-charcoal">
                On site: <span className="font-semibold">{site.name}</span>
              </p>
              <SignatureSvg strokes={site.strokes} label={`Signature of ${site.name}`} />
            </div>
          ) : job.siteNoSignReason ? (
            <p className="text-sm text-charcoal">
              On site: {SITE_NO_SIGN_REASON_LABELS[job.siteNoSignReason]}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export default async function DayJobPage({
  params,
  searchParams,
}: {
  params: Promise<{ visitId: string }>;
  searchParams: Promise<{ notice?: Param }>;
}) {
  const who = await getJobActor(); // every day page starts with this
  if (!who) return <HandoverEnded />;
  const { visitId } = await params;
  const notice = first((await searchParams).notice);

  let job: JobView;
  try {
    job = await getJob(getDb(), who, visitId);
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    // A hand-over that ended meanwhile gets the ended page, never "That job could not be found.".
    if (who.kind === "field" && !(await currentFieldActor())) return <HandoverEnded />;
    return (
      <main className="space-y-4">
        <WhoBar who={who} />
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
        >
          {error.message}
        </p>
        <Link href="/day" className={dayLinkClass}>
          Back to the day
        </Link>
      </main>
    );
  }

  const open = job.status === "PLANNED" || job.status === "IN_PROGRESS";
  const signerName = who.kind === "field" ? who.memberName : who.name;

  return (
    <main className="space-y-5">
      <WhoBar who={who} teamName={job.teamName} />
      <GuardedLink href="/day" className={dayLinkClass} visitId={job.id}>
        Back to the day
      </GuardedLink>
      <div>
        <h1 className="break-words font-display text-2xl font-semibold text-forest">
          {job.propertyLabel}
        </h1>
        <p className="break-words text-sm text-charcoal">{job.customerName}</p>
        <p className="text-sm text-charcoal/70">
          {formatFullDay(job.date)} · {VISIT_STATUS_LABELS[job.status]}
        </p>
      </div>

      {notice === "completed" && job.status === "COMPLETED" ? (
        <p
          role="status"
          className="rounded-lg bg-forest/10 px-3 py-2 text-sm text-forest ring-1 ring-forest/25"
        >
          Job completed.
        </p>
      ) : null}

      <section className={`${sectionClass} space-y-2`}>
        <h2 className={sectionTitleClass}>Where</h2>
        <p className="break-words text-sm text-charcoal">{job.address}</p>
        <a href={job.mapUrl} target="_blank" rel="noopener noreferrer" className={dayLinkClass}>
          Open the map
        </a>
        {job.accessNotes ? (
          <div>
            <p className="text-sm font-semibold text-charcoal">Access notes</p>
            <p className="whitespace-pre-line break-words text-sm text-charcoal">
              {job.accessNotes}
            </p>
          </div>
        ) : null}
        {job.arrivedAt ? (
          <p className="text-sm text-charcoal">Arrived at {time.format(job.arrivedAt)}</p>
        ) : null}
        {job.completedAt ? (
          <p className="text-sm text-charcoal">Completed at {time.format(job.completedAt)}</p>
        ) : null}
      </section>

      {job.status === "PLANNED" ? (
        job.locked ? (
          <div className={`${sectionClass} space-y-2`}>
            <p className="text-sm font-semibold text-charcoal">Finish the job before this one.</p>
            <Link href="/day" className={dayLinkClass}>
              Back to the day
            </Link>
          </div>
        ) : (
          <ArriveButton visitId={job.id} />
        )
      ) : null}

      {job.locked ? null : open ? (
        <JobWork
          visitId={job.id}
          status={job.status}
          isComplex={job.isComplex}
          units={job.units}
          items={job.items}
          photos={job.photos}
          unitNotes={job.unitNotes}
          signerName={signerName}
        />
      ) : job.status === "COMPLETED" || job.status === "MISSED" ? (
        <ReadOnlyJob job={job} />
      ) : (
        <p className="text-sm text-charcoal/70">This job is not on the day any more.</p>
      )}
    </main>
  );
}
