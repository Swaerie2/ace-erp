import {
  boardWeek,
  cardActions,
  getDb,
  getWeekBoard,
  inTx,
  listTeams,
  MANAGEMENT,
  neighbourWeeks,
  todaySA,
  VISIT_SOURCE_LABELS,
  VISIT_STATUS_LABELS,
  WEEK_BOARD_TIMEOUT_MS,
  type VisitCard,
} from "@ace/core";
import Link from "next/link";
import { dangerButtonClass, secondaryButtonClass } from "@/components/form";
import { Notice, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { PendingButton } from "../invoices/pending-button";
import {
  cancelVisitAction,
  reorderVisitAction,
  skipVisitAction,
  unskipVisitAction,
} from "./actions";
import { ownPlaces } from "./board-place";
import { MoveForm } from "./move-form";
import { jobNotice } from "./notices";
import { formatFullDay, formatShortDay, primaryLinkClass, smallButtonClass } from "./ui";

/**
 * Opening the board first brings every property's visits up to date, which can take a while the first time
 * after a quiet spell, so allow more than the platform's shorter default.
 */
export const maxDuration = 150;

type Param = string | string[] | undefined;

const DONE: Record<string, NoticeText> = {
  moved: { text: "Visit moved.", ok: true },
  reordered: { text: "Order changed.", ok: true },
  skipped: { text: "Visit skipped.", ok: true },
  "put-back": { text: "Visit put back.", ok: true },
  cancelled: { text: "Job cancelled.", ok: true },
  "job-added": { text: "Job added.", ok: true },
};

/** One hidden field per board form: the visit and the week to come back to. */
function Hidden({ visitId, week }: { visitId: string; week: string }) {
  return (
    <>
      <input type="hidden" name="visitId" value={visitId} />
      <input type="hidden" name="week" value={week} />
    </>
  );
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** A visit on the board. No prices: the board only knows the place, the work count and the state. */
function Card({
  card,
  week,
  today,
  place,
}: {
  card: VisitCard;
  week: string;
  today: string;
  place: { first: boolean; last: boolean };
}) {
  if (card.joint === "OTHER") {
    // A copy of another team's joint visit: look only, the lead team's card has the buttons.
    return (
      <li className="rounded-xl bg-charcoal/5 p-2 ring-1 ring-charcoal/10">
        <Link
          href={`/jobs/visits/${card.id}`}
          className="flex min-h-10 items-center break-words text-sm font-semibold text-forest hover:underline"
        >
          {card.propertyLabel}
        </Link>
        <p className="break-words text-xs text-charcoal">
          {card.customerName}
          {card.suburb ? `, ${card.suburb}` : ""}
        </p>
        <p className="mt-1 text-xs text-charcoal/60">
          Joint stop, led by {card.leadTeamName}
          {card.status === "PLANNED" ? "" : ` · ${VISIT_STATUS_LABELS[card.status]}`}
        </p>
      </li>
    );
  }
  const can = cardActions(card, today, place);
  const facts = [
    plural(card.itemCount, "line") + " of work",
    card.status === "PLANNED" ? null : VISIT_STATUS_LABELS[card.status],
    card.source === "ROUND" ? null : VISIT_SOURCE_LABELS[card.source],
    card.adjusted ? "Changed by hand" : null,
  ].filter(Boolean);
  const name = `${card.propertyLabel}, ${card.customerName}`;
  return (
    <li
      className={`rounded-xl p-2 ring-1 ${card.status === "SKIPPED" ? "bg-charcoal/5 ring-charcoal/10" : "bg-white ring-charcoal/15"}`}
    >
      <Link
        href={`/jobs/visits/${card.id}`}
        className="flex min-h-10 items-center break-words text-sm font-semibold text-forest hover:underline"
      >
        {card.propertyLabel}
      </Link>
      <p className="break-words text-xs text-charcoal">
        {card.customerName}
        {card.suburb ? `, ${card.suburb}` : ""}
      </p>
      {card.joint === "LEAD" ? (
        <p className="mt-1">
          <span className="rounded-full bg-forest/10 px-2 py-0.5 text-xs font-semibold text-forest">
            All teams
          </span>
        </p>
      ) : null}
      <p className="mt-1 text-xs text-charcoal/60">{facts.join(" · ")}</p>
      {can.move || can.up || can.down || can.skip || can.putBack ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {can.up ? (
            <form action={reorderVisitAction}>
              <Hidden visitId={card.id} week={week} />
              <input type="hidden" name="direction" value="up" />
              <PendingButton
                label="Up"
                pendingLabel="Moving…"
                ariaLabel={`Up: ${name}`}
                className={smallButtonClass}
              />
            </form>
          ) : null}
          {can.down ? (
            <form action={reorderVisitAction}>
              <Hidden visitId={card.id} week={week} />
              <input type="hidden" name="direction" value="down" />
              <PendingButton
                label="Down"
                pendingLabel="Moving…"
                ariaLabel={`Down: ${name}`}
                className={smallButtonClass}
              />
            </form>
          ) : null}
          {can.move ? (
            <Link href={`/jobs?week=${week}&move=${card.id}#move`} className={smallButtonClass}>
              Move<span className="sr-only">: {name}</span>
            </Link>
          ) : null}
          {can.skip ? (
            <form action={skipVisitAction}>
              <Hidden visitId={card.id} week={week} />
              <PendingButton
                label="Skip"
                pendingLabel="Skipping…"
                ariaLabel={`Skip: ${name}`}
                className={smallButtonClass}
              />
            </form>
          ) : null}
          {can.putBack ? (
            <form action={unskipVisitAction}>
              <Hidden visitId={card.id} week={week} />
              <PendingButton
                label="Put back"
                pendingLabel="Putting back…"
                ariaLabel={`Put back: ${name}`}
                className={smallButtonClass}
              />
            </form>
          ) : null}
        </div>
      ) : null}
      {can.cancel ? (
        <details className="mt-1">
          <summary className="flex min-h-10 cursor-pointer items-center text-xs font-semibold text-red-800">
            Cancel job<span className="sr-only">: {name}</span>
          </summary>
          <form action={cancelVisitAction} className="space-y-2 pb-1">
            <Hidden visitId={card.id} week={week} />
            <input type="hidden" name="confirm" value="yes" />
            <PendingButton
              label="Yes, cancel this job"
              pendingLabel="Cancelling…"
              className={dangerButtonClass}
            />
          </form>
        </details>
      ) : null}
    </li>
  );
}

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: Param; notice?: Param; move?: Param }>;
}) {
  const staff = await requireStaff(MANAGEMENT); // every page starts with this
  const sp = await searchParams;
  const actor = await toActor(staff);
  const today = todaySA();
  const week = boardWeek(first(sp.week), today);
  const { previous, next } = neighbourWeeks(week);
  // Opening the board refreshes every property's visits first (writes), so it runs in a transaction.
  const board = await inTx((tx) => getWeekBoard(tx, actor, week), {
    timeoutMs: WEEK_BOARD_TIMEOUT_MS,
  });

  const moveId = first(sp.move);
  let moving: { card: VisitCard; teamId: string } | null = null;
  for (const team of board.teams) {
    for (const day of board.days) {
      const cards = team.days[day] ?? [];
      // A joint visit's copy in another team's column is not the visit's own place.
      const card = cards.find((c) => c.id === moveId && c.joint !== "OTHER");
      if (card && cardActions(card, today, { first: true, last: true }).move) {
        moving = { card, teamId: team.id };
      }
    }
  }
  const teamOptions = moving
    ? (await listTeams(getDb(), actor)).map((t) => ({ value: t.id, label: t.name }))
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-forest">Jobs</h1>
        <div className="flex flex-wrap gap-2">
          <Link href="/jobs/new" className={primaryLinkClass}>
            Add a job
          </Link>
          <Link href="/jobs/missed" className={secondaryButtonClass}>
            Missed visits
          </Link>
          <Link href="/jobs/teams" className={secondaryButtonClass}>
            Teams
          </Link>
          <Link href="/jobs/routes" className={secondaryButtonClass}>
            Routes
          </Link>
          <Link href="/jobs/routes/day" className={secondaryButtonClass}>
            Plan a day
          </Link>
        </div>
      </div>
      <Notice notice={jobNotice(first(sp.notice), DONE)} />

      <nav
        aria-label="Weeks"
        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/70 px-4 py-2 ring-1 ring-charcoal/10"
      >
        <Link
          href={`/jobs?week=${previous}`}
          className="inline-flex min-h-10 items-center text-sm font-semibold text-forest hover:underline"
        >
          Previous week
        </Link>
        <p className="text-center text-sm font-semibold text-charcoal">
          Week of {formatFullDay(week)}
        </p>
        <div className="flex flex-wrap gap-4">
          {week !== boardWeek(undefined, today) ? (
            <Link
              href="/jobs"
              className="inline-flex min-h-10 items-center text-sm font-semibold text-forest hover:underline"
            >
              This week
            </Link>
          ) : null}
          <Link
            href={`/jobs?week=${next}`}
            className="inline-flex min-h-10 items-center text-sm font-semibold text-forest hover:underline"
          >
            Next week
          </Link>
        </div>
      </nav>

      {moving ? (
        <MoveForm
          key={moving.card.id}
          visitId={moving.card.id}
          week={week}
          title={`${moving.card.propertyLabel} (${formatShortDay(moving.card.date)})`}
          teams={teamOptions}
          initial={{
            date: moving.card.date < today ? today : moving.card.date,
            teamId: moving.teamId,
          }}
        />
      ) : null}

      {board.teams.length === 0 ? (
        <p className="text-sm text-charcoal/70">
          No teams yet.{" "}
          <Link href="/jobs/teams" className="font-semibold text-forest underline">
            Add a team
          </Link>{" "}
          to start planning rounds.
        </p>
      ) : null}

      {board.teams.map((team) => (
        <section key={team.id} aria-labelledby={`team-${team.id}`} className="space-y-3">
          <h2
            id={`team-${team.id}`}
            className="break-words font-display text-lg font-semibold text-forest"
          >
            {team.name}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7 lg:gap-2">
            {board.days.map((day) => {
              const cards = team.days[day] ?? [];
              const places = ownPlaces(cards);
              return (
                <div
                  key={day}
                  className={`min-w-0 rounded-2xl p-2 ring-1 ${day === today ? "bg-forest/5 ring-forest/30" : "bg-white/50 ring-charcoal/10"}`}
                >
                  <h3 className="px-1 text-sm font-semibold text-charcoal">
                    {formatShortDay(day)}
                    {day === today ? <span className="text-forest"> (today)</span> : null}
                  </h3>
                  {cards.length === 0 ? (
                    <p className="px-1 py-2 text-xs text-charcoal/50">No visits</p>
                  ) : (
                    <ol className="mt-2 space-y-2">
                      {places.map((place, index) => (
                        <Card
                          key={`${team.id}-${cards[index]!.id}`}
                          card={cards[index]!}
                          week={week}
                          today={today}
                          place={place}
                        />
                      ))}
                    </ol>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
