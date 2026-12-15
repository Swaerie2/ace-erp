import {
  ATTENDANCE_FLAG_WORDS,
  type AttendanceFlag,
  type DaySummary,
  type TrailDay,
} from "@ace/core";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { PendingButton } from "../invoices/pending-button";
import { cardClass, formatShortDay, summaryClass } from "../jobs/ui";
import { correctDayAction } from "./actions";

const timeFormat = new Intl.DateTimeFormat("en-ZA", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Johannesburg",
});
export const formatTime = (value: Date): string => timeFormat.format(value);

export const PART_OPTIONS = [
  { value: "FULL", label: "Full day" },
  { value: "HALF", label: "Half day" },
] as const;

export const fieldLabel = "block text-sm font-medium text-charcoal";

export function Chips({ flags }: { flags: readonly AttendanceFlag[] }) {
  if (flags.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {flags.map((flag) => (
        <li
          key={flag}
          className="rounded-full bg-ochre/15 px-2.5 py-0.5 text-xs font-semibold text-charcoal ring-1 ring-ochre/30"
        >
          {ATTENDANCE_FLAG_WORDS[flag]}
        </li>
      ))}
    </ul>
  );
}

export function Selfie({ day }: { day: DaySummary }) {
  if (!day.hasPhoto) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- private route, no image optimisation
    <img
      src={`/api/attendance/photo/${day.attendanceId}`}
      width={56}
      height={56}
      alt="Selfie at check in"
      className="h-14 w-14 rounded-lg object-cover"
    />
  );
}

export function MapLinks({ day }: { day: DaySummary }) {
  if (!day.checkInMap && !day.checkOutMap) return null;
  return (
    <p className="flex flex-wrap gap-x-4 text-sm">
      {day.checkInMap ? (
        <a
          href={day.checkInMap}
          target="_blank"
          rel="noopener noreferrer"
          className="text-forest hover:underline"
        >
          Check in place
        </a>
      ) : null}
      {day.checkOutMap ? (
        <a
          href={day.checkOutMap}
          target="_blank"
          rel="noopener noreferrer"
          className="text-forest hover:underline"
        >
          Sign out place
        </a>
      ) : null}
    </p>
  );
}

/** The form that changes a day. `back` makes the action return to the days page for this range. */
export function CorrectForm({ day, back }: { day: TrailDay; back?: { from: string; to: string } }) {
  return (
    <details className="mt-3 rounded-xl ring-1 ring-charcoal/10">
      <summary className={summaryClass}>Correct this day</summary>
      <form action={correctDayAction} className="space-y-3 p-4 pt-0">
        <input type="hidden" name="attendanceId" value={day.attendanceId} />
        <input type="hidden" name="day" value={day.date} />
        {back ? (
          <>
            <input type="hidden" name="back" value="days" />
            <input type="hidden" name="from" value={back.from} />
            <input type="hidden" name="to" value={back.to} />
          </>
        ) : null}
        <label className={fieldLabel}>
          Day part
          <select name="dayPart" defaultValue={day.dayPart} className={inputClass}>
            {PART_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className={fieldLabel}>
          Check out time (leave empty to keep it)
          <input name="time" type="time" className={inputClass} />
        </label>
        <label className={fieldLabel}>
          Note (why is this changing?)
          <input name="note" type="text" required maxLength={500} className={inputClass} />
        </label>
        <PendingButton
          label="Save correction"
          pendingLabel="Saving..."
          className={secondaryButtonClass}
        />
      </form>
    </details>
  );
}

const trailTime = new Intl.DateTimeFormat("en-ZA", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

/** One day: who, when, where, the flags, the correction trail, and the form (or the lock notice). */
export function DayCard({ day, back }: { day: TrailDay; back?: { from: string; to: string } }) {
  return (
    <li className={cardClass}>
      <div className="flex items-start gap-3">
        <Selfie day={day} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold text-charcoal">
            {day.memberName}
            <span className="ml-2 text-sm font-normal text-charcoal/70">
              {formatShortDay(day.date)}
            </span>
          </p>
          <p className="text-sm text-charcoal/70">
            {day.teamName}. {day.dayPart === "HALF" ? "Half day" : "Full day"}.{" "}
            {day.checkInAt ? `In ${formatTime(day.checkInAt)}` : "No check in"}
            {day.checkOutAt ? `, out ${formatTime(day.checkOutAt)}` : ""}
          </p>
          {day.checkOutPlace ? (
            <p className="text-sm text-charcoal/70">Left from: {day.checkOutPlace}</p>
          ) : null}
          <Chips flags={day.flags} />
          <MapLinks day={day} />
        </div>
      </div>

      {day.trail.length > 0 ? (
        <details className="mt-3 rounded-xl ring-1 ring-charcoal/10">
          <summary className={summaryClass}>
            {day.trail.length === 1 ? "1 correction" : `${day.trail.length} corrections`}
          </summary>
          <ul className="space-y-2 p-4 pt-0 text-sm text-charcoal/80">
            {day.trail.map((entry) => (
              <li key={`${entry.at.toISOString()}-${entry.note}`}>
                <p>
                  {trailTime.format(entry.at)}, {entry.byName}: {entry.note}
                </p>
                {entry.changes.map((change) => (
                  <p key={change} className="text-charcoal/70">
                    {change}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {day.locked ? (
        <p className="mt-3 text-sm text-charcoal/70">
          This day is on a pay sheet that has been approved, so it cannot be changed. Ask the owner
          to reopen the sheet.
        </p>
      ) : (
        <CorrectForm day={day} back={back} />
      )}
    </li>
  );
}
