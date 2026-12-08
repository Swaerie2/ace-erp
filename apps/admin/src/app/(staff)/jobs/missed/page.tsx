import { getDb, listMissed, listTeams, MANAGEMENT, todaySA, VISIT_SOURCE_LABELS } from "@ace/core";
import Link from "next/link";
import { Notice, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { jobNotice } from "../notices";
import { backLinkClass, formatFullDay, summaryClass } from "../ui";
import { MarkMissedForm, RescheduleForm } from "./missed-forms";

type Param = string | string[] | undefined;

const DONE: Record<string, NoticeText> = {
  rescheduled: { text: "Visit rescheduled. The new job is on the board.", ok: true },
  "marked-missed": { text: "Visit marked as missed.", ok: true },
};

export default async function MissedPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: Param }>;
}) {
  const staff = await requireStaff(MANAGEMENT); // every page starts with this
  const sp = await searchParams;
  const actor = await toActor(staff);
  const db = getDb();
  const today = todaySA();
  const missed = await listMissed(db, actor);
  const teams = (await listTeams(db, actor)).map((t) => ({ value: t.id, label: t.name }));
  const activeTeams = new Set(teams.map((t) => t.value));

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/jobs" className={backLinkClass}>
        ← Jobs
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">Missed visits</h1>
      <p className="text-sm text-charcoal/70">
        Missed visits of the last 90 days that have not been rescheduled, and earlier visits nobody
        recorded. Nothing moves by itself.
      </p>
      <Notice notice={jobNotice(first(sp.notice), DONE)} />
      {missed.length === 0 ? (
        <p className="text-sm text-charcoal/60">No missed visits.</p>
      ) : (
        <ul className="space-y-3">
          {missed.map((visit) => {
            const unrecorded = visit.status !== "MISSED";
            return (
              <li key={visit.id} className="rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
                <div className="space-y-1 p-4">
                  <p className="text-sm text-charcoal/70">
                    {formatFullDay(visit.date)} · {visit.teamName}
                    {visit.source === "ROUND" ? "" : ` · ${VISIT_SOURCE_LABELS[visit.source]}`}
                  </p>
                  <Link
                    href={`/jobs/visits/${visit.id}`}
                    className="inline-flex min-h-10 items-center break-words font-semibold text-forest hover:underline"
                  >
                    {visit.propertyLabel}, {visit.customerName}
                  </Link>
                  {visit.suburb ? (
                    <p className="break-words text-sm text-charcoal/70">{visit.suburb}</p>
                  ) : null}
                  <p className="text-sm">
                    <span className="text-charcoal/60">Reason: </span>
                    <span className={unrecorded ? "font-semibold text-red-800" : ""}>
                      {visit.reasonText}
                    </span>
                  </p>
                  {visit.note ? (
                    <p className="whitespace-pre-line break-words text-sm text-charcoal/80">
                      <span className="text-charcoal/60">Note: </span>
                      {visit.note}
                    </p>
                  ) : null}
                </div>
                {visit.status !== "IN_PROGRESS" ? (
                  <details className="border-t border-charcoal/10">
                    <summary className={summaryClass}>
                      Reschedule
                      <span className="sr-only">: {visit.propertyLabel}</span>
                    </summary>
                    <RescheduleForm
                      visitId={visit.id}
                      teams={teams}
                      initial={{
                        teamId: activeTeams.has(visit.teamId) ? visit.teamId : "",
                        date: today,
                      }}
                    />
                  </details>
                ) : null}
                {unrecorded ? (
                  <details className="border-t border-charcoal/10">
                    <summary className={summaryClass}>
                      Mark missed
                      <span className="sr-only">: {visit.propertyLabel}</span>
                    </summary>
                    <MarkMissedForm visitId={visit.id} />
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
