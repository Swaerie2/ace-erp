import {
  addDays,
  MOVE_AGREE_DAYS,
  MOVE_STATUS_LABELS,
  needsAttention,
  nextWeekday,
  type MoveRow,
} from "@ace/core";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { PendingButton } from "../../../invoices/pending-button";
import {
  cardClass,
  formatFullDay,
  formatShortDay,
  primaryLinkClass,
  smallButtonClass,
} from "../../ui";
import { agreedAction, applyAction, declinedAction, talkAction } from "./actions";

/** What staff see of a contact on the card. Only these three fields are ever passed in. */
export type MoveContact = { name: string; role: string | null; phone: string | null };

/** Hours to one decimal: "7.5 h". */
const hours = (minutes: number): string => `${(minutes / 60).toFixed(1)} h`;
/** Gardens to one decimal: a fortnightly round counts half. */
const gardens = (count: number): string => count.toFixed(1);

function savingLine(savedMinutes: number): string {
  const minutes = Math.round(Math.abs(savedMinutes));
  if (minutes === 0) return "Driving time stays about the same";
  return `${savedMinutes > 0 ? "Saves" : "Adds"} about ${minutes} driving ${minutes === 1 ? "minute" : "minutes"} a week`;
}

function scoreLine(scoreGain: number): string {
  const points = Math.round(scoreGain);
  return `Score improves by ${points < 1 ? "less than 1" : points}`;
}

/** Each team's weekly hours and gardens before and after the move. */
function LoadTable({ move }: { move: MoveRow }) {
  const before = new Map(move.teamsBefore.map((load) => [load.teamId, load]));
  const rows = move.teamsAfter.map((after) => ({
    id: after.teamId,
    name: after.teamName || before.get(after.teamId)?.teamName || "Team",
    before: before.get(after.teamId),
    after,
  }));
  if (rows.length === 0) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-80 text-left text-sm">
        <caption className="sr-only">
          Weekly hours and gardens for each team, before and after
        </caption>
        <thead>
          <tr className="text-xs text-charcoal/60">
            <th scope="col" className="py-1 pr-3 font-medium">
              Team
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Hours a week
            </th>
            <th scope="col" className="py-1 font-medium">
              Gardens
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-charcoal/10">
              <th scope="row" className="py-1 pr-3 font-medium">
                {row.name}
              </th>
              <td className="py-1 pr-3">
                {row.before ? hours(row.before.minutes) : "-"} to {hours(row.after.minutes)}
              </td>
              <td className="py-1">
                {row.before ? gardens(row.before.gardens) : "-"} to {gardens(row.after.gardens)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Client said no": the reason, and for a change of weekday the choice to stop suggesting that weekday. */
function DeclineForm({ move }: { move: MoveRow }) {
  const weekdayChanges = move.from.weekday !== move.to.weekday;
  return (
    <details className="min-w-60 flex-1">
      <summary className={`${smallButtonClass} cursor-pointer`}>Client said no</summary>
      <form action={declinedAction} className="mt-2 space-y-2">
        <input type="hidden" name="moveId" value={move.id} />
        <label className="block text-sm font-medium text-charcoal">
          What did the client say?
          <textarea name="reason" rows={2} required maxLength={1000} className={inputClass} />
        </label>
        {weekdayChanges ? (
          <label className="flex items-start gap-3 text-sm text-charcoal">
            <input
              type="checkbox"
              name="addLimit"
              className="mt-1 h-4 w-4 rounded border-charcoal/30 text-forest focus:ring-forest/30"
            />
            <span>Also stop suggesting {move.to.weekday} for the property</span>
          </label>
        ) : null}
        <PendingButton label="Save" pendingLabel="Saving..." className={secondaryButtonClass} />
      </form>
    </details>
  );
}

/** One suggested move and the step buttons its status allows. */
export function MoveCard({
  move,
  contacts,
  today,
}: {
  move: MoveRow;
  /** The customer's contacts, for the To discuss step only. */
  contacts?: readonly MoveContact[];
  /** "YYYY-MM-DD", South African today. */
  today: string;
}) {
  const maxDate = addDays(today, MOVE_AGREE_DAYS);
  // The next time the round runs on its new weekday: at most 6 days ahead, so inside the allowed range.
  const suggested = nextWeekday(today, move.to.weekday);
  const placeChange = `From ${move.from.weekday}, ${move.fromTeamName} to ${move.to.weekday}, ${move.toTeamName}`;

  return (
    <li className={`${cardClass} space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-charcoal">
            {move.customerName}, {move.propertyLabel}
          </p>
          <p className="text-sm text-charcoal">{placeChange}</p>
        </div>
        <span className="rounded-full bg-charcoal/10 px-3 py-1 text-xs font-semibold text-charcoal/70">
          {MOVE_STATUS_LABELS[move.status]}
        </span>
      </div>

      <p className="text-sm text-charcoal">
        {savingLine(move.savedMinutes)}. {scoreLine(move.scoreGain)}.
      </p>
      <LoadTable move={move} />
      {move.note ? (
        <p className="text-sm text-charcoal">
          <span className="text-charcoal/60">
            {move.status === "DECLINED" ? "Reason: " : "Note: "}
          </span>
          {move.note}
        </p>
      ) : null}
      {move.effectiveDate && (move.status === "AGREED" || move.status === "APPLIED") ? (
        <p className="text-sm text-charcoal">
          {move.status === "AGREED" ? "Agreed from " : "Applied from "}
          {formatFullDay(move.effectiveDate)}.
        </p>
      ) : null}

      {move.status === "SUGGESTED" ? (
        <div className="flex flex-wrap items-start gap-4">
          <form action={talkAction} className="min-w-60 flex-1 space-y-2">
            <input type="hidden" name="moveId" value={move.id} />
            <label className="block text-sm font-medium text-charcoal">
              Note (optional)
              <textarea name="note" rows={2} maxLength={1000} className={inputClass} />
            </label>
            <PendingButton
              label="I'll talk to the client"
              pendingLabel="Saving..."
              className={primaryLinkClass}
            />
          </form>
          <DeclineForm move={move} />
        </div>
      ) : null}

      {move.status === "TO_DISCUSS" ? (
        <div className="space-y-3">
          {contacts && contacts.length > 0 ? (
            <div className="space-y-1 rounded-lg bg-cream/60 px-3 py-2 text-sm ring-1 ring-charcoal/10">
              <p className="font-semibold text-charcoal">Who to call</p>
              <ul className="space-y-0.5">
                {contacts.map((contact, index) => (
                  <li key={index}>
                    {contact.name}
                    {contact.role ? `, ${contact.role}` : ""}
                    {contact.phone ? `: ${contact.phone}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-sm text-charcoal/70">
              There are no contacts on file for this client.
            </p>
          )}
          <div className="flex flex-wrap items-start gap-4">
            <form action={agreedAction} className="min-w-60 flex-1 space-y-2">
              <input type="hidden" name="moveId" value={move.id} />
              <label className="block text-sm font-medium text-charcoal">
                Starting from
                <input
                  type="date"
                  name="date"
                  min={today}
                  max={maxDate}
                  defaultValue={suggested}
                  required
                  className={inputClass}
                />
                <span className="mt-1 block text-xs font-normal text-charcoal/60">
                  Today up to {formatShortDay(maxDate)}. The first {move.to.weekday} is{" "}
                  {formatShortDay(suggested)}.
                </span>
              </label>
              <PendingButton
                label="Client agreed"
                pendingLabel="Saving..."
                className={primaryLinkClass}
              />
            </form>
            <DeclineForm move={move} />
          </div>
        </div>
      ) : null}

      {move.status === "AGREED" ? (
        <div className="flex flex-wrap items-start gap-4">
          <form action={applyAction} className="space-y-1">
            <input type="hidden" name="moveId" value={move.id} />
            <PendingButton
              label="Apply now"
              pendingLabel="Applying..."
              className={primaryLinkClass}
            />
            <p className="text-xs text-charcoal/60">
              Moves the round to {move.toTeamName} on {move.to.weekday}
              {move.effectiveDate && move.effectiveDate > today
                ? ` from ${formatShortDay(move.effectiveDate)}`
                : " from today"}
              .
            </p>
          </form>
          <DeclineForm move={move} />
        </div>
      ) : null}

      {move.status === "OUT_OF_DATE" ? (
        needsAttention(move) ? (
          <p className="text-sm font-medium text-charcoal">
            This changed after you spoke to the client. Tell the client the plan has changed, then
            run Find improvements again.
          </p>
        ) : (
          <p className="text-sm text-charcoal/70">
            This changed after the suggestion. Find improvements again.
          </p>
        )
      ) : null}
    </li>
  );
}
