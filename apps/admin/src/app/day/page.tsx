import {
  DAY_LIST_TIMEOUT_MS,
  DomainError,
  getDayList,
  getDb,
  inTx,
  isValidDateString,
  JOB_MESSAGES,
  listTeams,
  MANAGEMENT,
  todaySA,
  VISIT_STATUS_LABELS,
  type DayList,
} from "@ace/core";
import Link from "next/link";
import { getJobActor } from "@/lib/job-actor";
import { first } from "@/lib/search-params";
import { formatFullDay } from "../(staff)/jobs/ui";
import { NextStopCard } from "./_lib/next-stop";
import { dayButtonClass, dayLinkClass, HandoverEnded, sectionClass, WhoBar } from "./_lib/ui";

/** Opening a day may first bring its visits up to date, which can take a while after a quiet spell. */
export const maxDuration = 150;

type Param = string | string[] | undefined;

const NO_TEAM_TODAY = "You are not on a team for today. Ask a manager to add you to a team.";

const NOTICES: Record<string, string> = {
  completed: "Job completed.",
  "not-done": "Recorded as Not done.",
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function VisitList({ list }: { list: DayList }) {
  if (list.visits.length === 0) {
    return <p className="text-sm text-charcoal/70">No jobs on this day.</p>;
  }
  return (
    <ol className="space-y-3">
      {list.visits.map((visit, index) => (
        <li key={visit.id} className={sectionClass}>
          <p className="text-xs font-semibold text-charcoal/60">
            Job {index + 1} · {VISIT_STATUS_LABELS[visit.status]}
            {visit.joint === "LEAD" ? " · All teams" : null}
          </p>
          {visit.joint === "OTHER" ? (
            // Another team's joint stop: this phone never opens it.
            <p className="mt-1 flex min-h-11 items-center break-words font-display text-lg font-semibold text-forest">
              {visit.propertyLabel}
            </p>
          ) : (
            <Link
              href={`/day/${visit.id}`}
              className="mt-1 flex min-h-11 items-center break-words font-display text-lg font-semibold text-forest hover:underline"
            >
              {visit.propertyLabel}
            </Link>
          )}
          <p className="break-words text-sm text-charcoal">{visit.customerName}</p>
          <p className="break-words text-sm text-charcoal/80">
            {[visit.address, visit.suburb].filter(Boolean).join(", ")}
          </p>
          {visit.windowText ? <p className="text-sm text-charcoal/80">{visit.windowText}</p> : null}
          <p className="mt-1 text-xs text-charcoal/60">{plural(visit.itemCount, "line")} of work</p>
          {visit.joint === "OTHER" ? (
            <p className="mt-2 text-sm text-charcoal">
              Joint stop. {visit.leadTeamName}&apos;s phone records it.
            </p>
          ) : visit.locked ? (
            <p className="mt-2 text-sm text-charcoal">Finish the job before this one.</p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            {visit.joint !== "OTHER" && !visit.locked ? (
              <Link href={`/day/${visit.id}`} className={dayButtonClass}>
                Open<span className="sr-only">: {visit.propertyLabel}</span>
              </Link>
            ) : null}
            <a
              href={visit.mapUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={dayButtonClass}
            >
              Map<span className="sr-only">: {visit.propertyLabel}</span>
            </a>
          </div>
        </li>
      ))}
    </ol>
  );
}

export default async function DayPage({
  searchParams,
}: {
  searchParams: Promise<{ team?: Param; date?: Param; notice?: Param }>;
}) {
  const who = await getJobActor(); // every day page starts with this
  if (!who) return <HandoverEnded />;
  const sp = await searchParams;
  const management = who.kind === "staff" && MANAGEMENT.includes(who.actor.role);
  const today = todaySA();

  const askedTeam = first(sp.team);
  const askedDate = first(sp.date);
  const notice = NOTICES[first(sp.notice) ?? ""] ?? null;
  const teams = management && who.kind === "staff" ? await listTeams(getDb(), who.actor) : [];
  const date = management && askedDate && isValidDateString(askedDate) ? askedDate : today;
  const teamId = management ? teams.find((t) => t.id === askedTeam)?.id : askedTeam;

  let list: DayList | null = null;
  let problem: string | null = null;
  if (!management || teamId) {
    try {
      list = await inTx(
        (tx) =>
          getDayList(
            tx,
            who,
            who.kind === "field" ? {} : { teamId, date: management ? date : undefined },
          ),
        { timeoutMs: DAY_LIST_TIMEOUT_MS },
      );
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      // A hand-over that ended while the page was opening: never "That job could not be found.".
      if (who.kind === "field") return <HandoverEnded />;
      problem = error.message === JOB_MESSAGES.jobNotFound ? NO_TEAM_TODAY : error.message;
    }
  }

  return (
    <main className="space-y-5">
      <WhoBar who={who} teamName={list?.teamName ?? null} />
      <div>
        <h1 className="font-display text-2xl font-semibold text-forest">
          {list ? list.teamName : "My day"}
        </h1>
        <p className="text-sm text-charcoal/70">{formatFullDay(list?.date ?? date)}</p>
      </div>

      {management ? (
        <form method="get" action="/day" className={`${sectionClass} space-y-3`}>
          <label className="block text-sm font-medium text-charcoal">
            Team
            <select
              name="team"
              defaultValue={teamId ?? ""}
              className="mt-1 block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 text-charcoal"
            >
              <option value="">Choose a team</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm font-medium text-charcoal">
            Date
            <input
              type="date"
              name="date"
              defaultValue={date}
              className="mt-1 block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 text-charcoal"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={dayButtonClass}>
              Show the day
            </button>
            <Link href="/day/handover" className={dayLinkClass}>
              Hand this phone over
            </Link>
          </div>
        </form>
      ) : null}

      {notice ? (
        <p
          role="status"
          className="rounded-lg bg-forest/10 px-3 py-2 text-sm text-forest ring-1 ring-forest/25"
        >
          {notice}
        </p>
      ) : null}
      {problem ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
        >
          {problem}
        </p>
      ) : null}
      {management && !teamId && teams.length === 0 ? (
        <p className="text-sm text-charcoal/70">
          There are no teams yet. Add one under Jobs, Teams.
        </p>
      ) : null}
      {list?.next ? <NextStopCard next={list.next} /> : null}
      {list ? <VisitList list={list} /> : null}
    </main>
  );
}
