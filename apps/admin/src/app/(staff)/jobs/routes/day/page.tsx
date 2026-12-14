import {
  addDays,
  getDb,
  isValidDateString,
  MANAGEMENT,
  planDay,
  ROUTE_MESSAGES,
  todaySA,
  type LeftOut,
} from "@ace/core";
import Link from "next/link";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { ROUTE_ERROR_NOTICES } from "@/lib/route-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../../invoices/pending-button";
import { backLinkClass, formatFullDay, primaryLinkClass } from "../../ui";
import { applyOrderAction } from "./actions";
import { PlanView } from "./plan-view";
import { comparisonLine, ordersToPost } from "./plan-words";

/** Planning reads many travel times and searches orders: allow more than the platform's short default. */
export const maxDuration = 120;

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  applied: {
    text: "The order is applied. The week board and the teams' days follow it.",
    ok: true,
  },
  ...ROUTE_ERROR_NOTICES,
};

const LEFT_OUT_WORDS: Record<LeftOut["reason"], string> = {
  "no-location": "needs a location",
  "no-travel-times": "needs travel times",
};

export default async function PlanDayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(MANAGEMENT);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const today = todaySA();
  const asked = first(sp.date);
  const date = asked !== undefined && isValidDateString(asked) ? asked : addDays(today, 1);
  const notice = noticeFor(first(sp.notice), NOTICES);

  // Reads only: nothing is written and the map service is never called.
  const result = await planDay(getDb(), actor, date);
  const { day, suggestion, problem } = result;
  const cappedNote = suggestion?.capped ? (
    <p className="text-xs text-charcoal/60">
      The search stopped early on a large day; the order shown is the best found so far.
    </p>
  ) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-forest">Plan a day</h1>
        <Link href="/jobs/routes" className={backLinkClass}>
          Back to routes
        </Link>
      </div>

      <form
        method="get"
        action="/jobs/routes/day"
        className="flex flex-wrap items-end gap-3 rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10"
      >
        <label className="block text-sm font-medium text-charcoal">
          Day
          <input
            type="date"
            name="date"
            min={today}
            defaultValue={date}
            required
            className={inputClass}
          />
        </label>
        <button type="submit" className={secondaryButtonClass}>
          Show the plan
        </button>
      </form>

      <Notice notice={notice} />
      <p className="text-sm text-charcoal/70">{formatFullDay(date)}</p>

      {day.closed === "past" ? (
        <p className="text-sm text-charcoal">That day has passed.</p>
      ) : day.closed === "started" ? (
        <p className="text-sm text-charcoal">
          Work on that day has already started, so it can no longer be planned.
        </p>
      ) : problem === "no-base" ? (
        <p className="text-sm text-charcoal">
          The base is not on the map yet.{" "}
          <Link href="/settings/routes" className="font-semibold text-forest hover:underline">
            Route settings
          </Link>
        </p>
      ) : problem ? (
        <p className="text-sm text-charcoal">
          {problem === "too-many-positions"
            ? ROUTE_MESSAGES.planPositions
            : ROUTE_MESSAGES.planTooLarge}
        </p>
      ) : (
        <>
          {day.leftOut.length > 0 ? (
            <section className="space-y-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
              <h2 className="font-semibold">Not in this plan</h2>
              <ul className="space-y-1">
                {day.leftOut.map((item) => (
                  <li key={item.visitId}>
                    {item.customerName}, {item.label}: {LEFT_OUT_WORDS[item.reason]}.{" "}
                    <Link href="/jobs/routes" className="font-semibold underline">
                      Open Routes
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {day.stops.size === 0 || !suggestion ? (
            <p className="text-sm text-charcoal">
              {day.leftOut.length > 0
                ? "None of the visits on that day can be planned yet."
                : "There are no planned visits on that day."}
            </p>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <PlanView title="Today's order" plan={suggestion.current} day={day} />
              {suggestion.improved ? (
                <div className="space-y-3">
                  <PlanView title="Suggested order" plan={suggestion.suggested} day={day} />
                  <p className="text-sm font-semibold text-charcoal">
                    {comparisonLine(suggestion.current, suggestion.suggested)}
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <form action={applyOrderAction}>
                      <input type="hidden" name="date" value={date} />
                      <input
                        type="hidden"
                        name="orders"
                        value={JSON.stringify(ordersToPost(suggestion.suggested))}
                      />
                      <PendingButton
                        label="Apply this order"
                        pendingLabel="Applying..."
                        className={primaryLinkClass}
                      />
                    </form>
                    <Link
                      href={`/jobs/routes/day?date=${encodeURIComponent(date)}`}
                      className={secondaryButtonClass}
                    >
                      Discard
                    </Link>
                  </div>
                  <p className="text-xs text-charcoal/60">
                    Applying renumbers this day and sets the standing order of the rounds, so later
                    weeks follow. Other days of the same teams may need planning again.
                  </p>
                  {cappedNote}
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="rounded-2xl bg-white/70 p-5 text-sm text-charcoal ring-1 ring-charcoal/10">
                    The current order is already the best this planner found.
                  </p>
                  {cappedNote}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
