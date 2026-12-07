import {
  DomainError,
  formatDateSA,
  formatDateTimeSA,
  getDb,
  getJob,
  getJobReportState,
  getReportLinkStatus,
  loadJobReport,
  MANAGEMENT,
  mondayOf,
  NOT_DONE_REASON_LABELS,
  reportWhatsAppContacts,
  VISIT_STATUS_LABELS,
  type JobReportState,
  type JobView,
} from "@ace/core";
import { JobReportView } from "@ace/ui/job-report-document";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { secondaryButtonClass } from "@/components/form";
import { Notice, type NoticeText } from "@/components/notice";
import { photoSrc } from "@/app/day/[visitId]/job-types";
import { requireStaff } from "@/lib/auth";
import { logoSrcFor } from "@/lib/invoice-pdf";
import { staffJobActor } from "@/lib/job-actor";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../../invoices/pending-button";
import { jobNotice } from "../../notices";
import { backLinkClass, formatFullDay } from "../../ui";
import { revokeReportLinksAction, sendJobReportAction } from "./actions";
import { CorrectionForm } from "./correction-form";
import { ReportWhatsAppBlock, type ReportWhatsAppChoice } from "./whatsapp-block";

type Param = string | string[] | undefined;

const DONE: Record<string, NoticeText> = {
  "correction-added": { text: "Correction added to the report.", ok: true },
  "report-sent": { text: "Report sent.", ok: true },
  "report-sent-partly": {
    text: "Report sent, but some addresses did not take it. Check the contacts' email addresses.",
    ok: false,
  },
  "report-no-recipients": {
    text: "Nothing was sent: no one is ticked to receive job reports.",
    ok: false,
  },
  "report-failed": {
    text: "The report could not be sent. Try again in a few minutes.",
    ok: false,
  },
  "report-busy": {
    text: "The job changed at the same moment, so nothing was sent. Try again.",
    ok: false,
  },
  "not-completed": { text: "Only a completed job has a report.", ok: false },
  "customer-inactive": {
    text: "This customer is archived or anonymised, so no link can be made.",
    ok: false,
  },
  "links-cancelled": {
    text: "All links cancelled. Any link already sent no longer works.",
    ok: true,
  },
  "links-none": { text: "There were no working links to cancel.", ok: true },
};

const time = new Intl.DateTimeFormat("en-ZA", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Africa/Johannesburg",
});

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10">
      <h2 className="font-display text-lg font-semibold text-forest">{title}</h2>
      {children}
    </section>
  );
}

/** What happened on a job that is not completed: the reason it was missed, or how far it got. */
function Unfinished({ job }: { job: JobView }) {
  const ticked = job.items.filter((i) => i.done !== null).length;
  const saved = job.photos.filter((p) => p.state === "STORED").length;
  return (
    <Section title={job.status === "MISSED" ? "Not done" : "Progress"}>
      {job.status === "MISSED" ? (
        <>
          <p className="text-sm">
            <span className="text-charcoal/60">Reason: </span>
            {job.notDoneReason ? NOT_DONE_REASON_LABELS[job.notDoneReason] : "Not recorded"}
          </p>
          {job.notDoneNote ? (
            <p className="whitespace-pre-line break-words text-sm text-charcoal/80">
              <span className="text-charcoal/60">Note: </span>
              {job.notDoneNote}
            </p>
          ) : null}
        </>
      ) : job.status === "IN_PROGRESS" ? (
        <p className="text-sm">
          {job.arrivedAt ? `Arrived at ${time.format(job.arrivedAt)}. ` : ""}
          {ticked} of {job.items.length} work {job.items.length === 1 ? "item" : "items"} ticked.{" "}
          {saved} {saved === 1 ? "photo" : "photos"} saved.
        </p>
      ) : job.status === "PLANNED" ? (
        <p className="text-sm">Not started yet.</p>
      ) : job.status === "SKIPPED" ? (
        <p className="text-sm">This visit was skipped.</p>
      ) : (
        <p className="text-sm">This visit was cancelled.</p>
      )}
      <Link href={`/day/${job.id}`} className={secondaryButtonClass}>
        Open the job screen
      </Link>
    </Section>
  );
}

/** The report email: its state, who it goes to, and Send or Resend. */
function ReportEmail({ visitId, state }: { visitId: string; state: JobReportState }) {
  const sentBefore = state.reportStatus === "SENT" || state.reportStatus === "FAILED";
  return (
    <Section title="Report email">
      <p className="text-sm font-semibold">
        {state.reportStatus === "SENT" && state.reportSentAt
          ? `Sent ${formatDateTimeSA(state.reportSentAt)}.`
          : state.reportStatus === "NO_RECIPIENTS"
            ? "No one is ticked to receive job reports."
            : "Report not sent."}
      </p>
      <p className="text-sm text-charcoal/70">
        {state.recipients > 0 ? (
          `${sentBefore ? "Resend" : "Send"} emails the report to the ${state.recipients === 1 ? "1 address" : `${state.recipients} addresses`} ticked to receive job reports, each time with a new private link.`
        ) : (
          <>
            No one is ticked to receive job reports at this customer or its managing agency. Tick
            Receives job reports on a contact with an email address, then send.{" "}
            <Link
              href={`/customers/${state.customerId}?tab=contacts`}
              className="inline-flex min-h-10 items-center text-forest underline"
            >
              Open the contacts
            </Link>
          </>
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <form action={sendJobReportAction}>
          <input type="hidden" name="visitId" value={visitId} />
          <PendingButton
            label={sentBefore ? "Resend" : "Send"}
            pendingLabel="Sending..."
            ariaLabel={sentBefore ? "Resend the report email" : "Send the report email"}
            className={secondaryButtonClass}
          />
        </form>
        <a
          href={`/jobs/visits/${visitId}/pdf`}
          target="_blank"
          rel="noopener noreferrer"
          className={secondaryButtonClass}
        >
          Download PDF<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    </Section>
  );
}

export default async function VisitPage({
  params,
  searchParams,
}: {
  params: Promise<{ visitId: string }>;
  searchParams: Promise<{ notice?: Param }>;
}) {
  const staff = await requireStaff(MANAGEMENT); // every page starts with this
  const { visitId: rawId } = await params;
  if (!z.uuid().safeParse(rawId).success) notFound();
  const visitId = rawId.toLowerCase();
  const sp = await searchParams;
  const who = await staffJobActor(staff);
  const { actor } = who;
  const db = getDb();

  let job: JobView;
  try {
    job = await getJob(db, who, visitId);
  } catch (error) {
    if (error instanceof DomainError) notFound();
    throw error;
  }
  const completed = job.status === "COMPLETED";
  const [loaded, state, linkStatus, contacts, logoSrc] = completed
    ? await Promise.all([
        loadJobReport(db, actor, visitId),
        getJobReportState(db, actor, visitId),
        getReportLinkStatus(db, actor, visitId),
        reportWhatsAppContacts(db, actor, visitId),
        logoSrcFor(actor),
      ])
    : [null, null, null, [], null];

  // Only ids, labels and statuses cross to the browser; of a number, only its last digits.
  const choices: ReportWhatsAppChoice[] = contacts.map((c) => ({
    id: c.id,
    label: `${c.name}, ${c.customerName}${c.usableNumber ? ` (cell ending ${c.usableNumber.slice(-3)})` : ""}`,
    status: c.usableNumber === null ? "no-number" : c.whatsappOk ? "ok" : "no-permission",
  }));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link href={`/jobs?week=${mondayOf(job.date)}`} className={backLinkClass}>
        ← Jobs
      </Link>
      <div>
        <h1 className="break-words font-display text-2xl font-semibold text-forest">
          {job.propertyLabel}
        </h1>
        <p className="break-words text-sm text-charcoal/70">
          {job.customerName} · {formatFullDay(job.date)} · {job.teamName} ·{" "}
          {VISIT_STATUS_LABELS[job.status]}
        </p>
      </div>
      <Notice notice={jobNotice(first(sp.notice), DONE)} />

      {!completed ? <Unfinished job={job} /> : null}

      {state ? <ReportEmail visitId={visitId} state={state} /> : null}

      {linkStatus ? (
        <Section title="Send on WhatsApp">
          {choices.length > 0 ? (
            <ReportWhatsAppBlock visitId={visitId} contacts={choices} />
          ) : (
            <p className="text-sm text-charcoal/70">
              No contact at this customer or its managing agency has a phone number yet. Add a cell
              number on the contact, tick OK to message on WhatsApp, then come back here.{" "}
              {state ? (
                <Link
                  href={`/customers/${state.customerId}?tab=contacts`}
                  className="inline-flex min-h-10 items-center text-forest underline"
                >
                  Open the contacts
                </Link>
              ) : null}
            </p>
          )}
          <div className="space-y-1 border-t border-charcoal/10 pt-3">
            <p className="text-sm">
              Links made: {linkStatus.active} active. Last made{" "}
              {linkStatus.lastCreatedAt ? formatDateSA(linkStatus.lastCreatedAt) : "never"}. Client{" "}
              {linkStatus.firstViewedAt
                ? `first viewed ${formatDateSA(linkStatus.firstViewedAt)}${linkStatus.lastViewedAt ? `, last viewed ${formatDateSA(linkStatus.lastViewedAt)}` : ""}`
                : "has not viewed it yet"}
              .
            </p>
            <p className="text-xs text-charcoal/60">
              &quot;Viewed&quot; is only a hint. Automatic link previews are ignored, but some mail
              scanners may still count as a view.
            </p>
          </div>
          {linkStatus.active > 0 ? (
            <form action={revokeReportLinksAction} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="visitId" value={visitId} />
              <PendingButton
                label="Cancel all links"
                pendingLabel="Cancelling..."
                className={secondaryButtonClass}
              />
              <span className="min-w-0 text-sm text-charcoal/70">
                Every link already sent, by email or WhatsApp, stops working. You can make a new one
                at any time.
              </span>
            </form>
          ) : null}
        </Section>
      ) : null}

      {loaded ? (
        // Photo addresses go through the staff photo route, which checks who is asking every time.
        <JobReportView doc={loaded.doc} photoSrc={photoSrc} logoSrc={logoSrc} />
      ) : null}

      {completed ? (
        <Section title="Add a correction">
          <p className="text-sm text-charcoal/70">
            A correction is added to the report. What the team recorded on the day never changes.
          </p>
          <CorrectionForm visitId={visitId} />
        </Section>
      ) : null}
    </div>
  );
}
