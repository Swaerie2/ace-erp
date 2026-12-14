import {
  bakkieStopIds,
  clockOf,
  timelineLines,
  tourLink,
  type DayPlan,
  type PlanDay,
} from "@ace/core";
import { cardClass } from "../../ui";
import { INFEASIBLE_WORDS } from "./plan-words";

const warningClass = "rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200";
const cautionClass =
  "rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200";

/** One plan, in words: totals, warnings, each team's stops, the timeline and the bakkie's tour link. */
export function PlanView({ title, plan, day }: { title: string; plan: DayPlan; day: PlanDay }) {
  const stopLabel = (id: string): string => {
    const info = day.stops.get(id);
    return info ? `${info.customerName}, ${info.label}` : "a stop";
  };
  const teamName = (id: string): string => day.teams.find((t) => t.id === id)?.name ?? "A team";

  const teamRows = day.teams
    .map((team) => ({
      team,
      stopIds: plan.orders.find((order) => order.teamId === team.id)?.stopIds ?? [],
    }))
    .filter((row) => row.stopIds.length > 0);

  const lines = timelineLines(
    plan,
    { stop: stopLabel, team: teamName },
    day.settings.dayStartMinute,
  );

  // A blank address would make a blank waypoint, so leave those out before building the link.
  const addresses = bakkieStopIds(plan)
    .map((id) => day.stops.get(id)?.address.trim() ?? "")
    .filter((address) => address !== "");
  const baseAddress = day.baseAddress?.trim() ?? "";
  const tour = baseAddress !== "" && addresses.length > 0 ? tourLink(baseAddress, addresses) : null;

  return (
    <section className={`${cardClass} space-y-4`}>
      <h2 className="font-display text-lg font-semibold text-forest">{title}</h2>

      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-charcoal/60">Finish</dt>
          <dd className="font-semibold">{clockOf(plan.finishSec)}</dd>
        </div>
        <div>
          <dt className="text-charcoal/60">Bakkie driving</dt>
          <dd className="font-semibold">{Math.round(plan.driveSeconds / 60)} min</dd>
        </div>
        <div>
          <dt className="text-charcoal/60">Team waiting</dt>
          <dd className="font-semibold">{Math.round(plan.waitSeconds / 60)} min</dd>
        </div>
      </dl>

      {plan.infeasible.length > 0 || plan.overDay ? (
        <div className="space-y-2">
          {plan.infeasible.map((item) => (
            <p key={`${item.stopId}:${item.reason}`} role="alert" className={warningClass}>
              {stopLabel(item.stopId)}: {INFEASIBLE_WORDS[item.reason]}
            </p>
          ))}
          {plan.overDay ? (
            <p role="alert" className={cautionClass}>
              The day runs longer than the working day.
            </p>
          ) : null}
        </div>
      ) : null}

      {teamRows.map(({ team, stopIds }) => (
        <div key={team.id}>
          <h3 className="text-sm font-semibold text-charcoal">{team.name}</h3>
          <ol className="mt-1 space-y-1 text-sm">
            {stopIds.map((id, index) => {
              const info = day.stops.get(id);
              return (
                <li key={id}>
                  {index + 1}. {stopLabel(id)}
                  {info?.joint ? " (joint)" : ""}
                  {info?.windowText ? (
                    <span className="block pl-5 text-xs text-charcoal/60">{info.windowText}</span>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      ))}

      {lines.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold text-charcoal">The day</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {lines.map((line, index) => (
              <li key={index} className="flex gap-3">
                <span className="w-12 shrink-0 font-semibold tabular-nums">
                  {clockOf(line.atSec)}
                </span>
                <span className="min-w-0 break-words">{line.text}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {tour ? (
        <div className="space-y-1">
          <a
            href={tour.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-10 items-center text-sm font-semibold text-forest hover:underline"
          >
            Open the bakkie&apos;s tour in Google Maps
          </a>
          {tour.shown < tour.total ? (
            <p className="text-xs text-charcoal/60">
              The link shows the first {tour.shown} of {tour.total} stops.
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
