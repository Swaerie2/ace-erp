import {
  ATTENDANCE_FLAG_WORDS,
  getDb,
  listBoard,
  listRecentDays,
  MANAGEMENT,
  type AttendanceFlag,
  type BoardWorker,
  type DaySummary,
  type RecentDay,
} from "@ace/core";
import Link from "next/link";
import { buttonClass, inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { ATTENDANCE_ERROR_NOTICES } from "@/lib/attendance-notice";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { PendingButton } from "../invoices/pending-button";
import {
  cardClass,
  formatFullDay,
  formatShortDay,
  primaryLinkClass,
  summaryClass,
} from "../jobs/ui";
import { addDayAction, correctDayAction, signOutAllAction, signOutEarlyAction } from "./actions";
import { CheckInForm } from "./check-in-form";
import { LocationFields } from "./location-fields";

type Param = string | string[] | undefined;

const timeFormat = new Intl.DateTimeFormat("en-ZA", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Johannesburg",
});
const formatTime = (value: Date): string => timeFormat.format(value);

/** A whole number from the address bar, or 0: nothing else is ever shown. */
function count(value: Param): number {
  const text = first(value);
  return text && /^\d{1,6}$/.test(text) ? Number(text) : 0;
}

const NOTICES: Record<string, NoticeText> = {
  ...ATTENDANCE_ERROR_NOTICES,
  checkedIn: { text: "Checked in.", ok: true },
  signedOutEarly: { text: "Signed out.", ok: true },
  corrected: { text: "The correction is saved.", ok: true },
  dayAdded: { text: "The day is added.", ok: true },
};

function signedOutAllNotice(n: number): NoticeText {
  return {
    text: n === 0 ? "Nobody was checked in." : `Signed out ${n} ${n === 1 ? "worker" : "workers"}.`,
    ok: true,
  };
}

const PART_OPTIONS = [
  { value: "FULL", label: "Full day" },
  { value: "HALF", label: "Half day" },
] as const;

const fieldLabel = "block text-sm font-medium text-charcoal";

function Chips({ flags }: { flags: readonly AttendanceFlag[] }) {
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

function Selfie({ day }: { day: DaySummary }) {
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

function MapLinks({ day }: { day: DaySummary }) {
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

function statusOf(day: DaySummary | null): string {
  if (day === null) return "Not in";
  if (day.checkOutAt) return `Out at ${formatTime(day.checkOutAt)}`;
  if (day.checkInAt) return `In since ${formatTime(day.checkInAt)}`;
  return "Day added";
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold text-forest">{title}</h2>
      {children}
    </section>
  );
}

function SignOutEarlyForm({ day, today }: { day: DaySummary; today: string }) {
  return (
    <details className="mt-3 rounded-xl ring-1 ring-charcoal/10">
      <summary className={summaryClass}>Sign out early</summary>
      <form action={signOutEarlyAction} className="space-y-3 p-4 pt-0">
        <input type="hidden" name="attendanceId" value={day.attendanceId} />
        <input type="hidden" name="day" value={today} />
        <LocationFields />
        <label className={fieldLabel}>
          Time (leave empty for now)
          <input name="time" type="time" className={inputClass} />
        </label>
        <label className={fieldLabel}>
          Where did the worker leave?
          <input name="place" type="text" required maxLength={200} className={inputClass} />
        </label>
        <label className={fieldLabel}>
          Reason
          <input name="reason" type="text" required maxLength={500} className={inputClass} />
        </label>
        <PendingButton
          label="Sign out"
          pendingLabel="Signing out..."
          className={secondaryButtonClass}
        />
      </form>
    </details>
  );
}

function WorkerCard({
  worker,
  today,
  teams,
  selected,
}: {
  worker: BoardWorker;
  today: string;
  teams: { id: string; name: string }[];
  selected: boolean;
}) {
  const day = worker.today;
  const teamDiffers = day !== null && day.teamId !== worker.usualTeamId;
  const open = day !== null && day.source === "CHECKED_IN" && day.checkOutAt === null;
  return (
    <li className={cardClass}>
      <div className="flex items-start gap-3">
        {day ? <Selfie day={day} /> : null}
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold text-charcoal">{worker.name}</p>
          <p className="text-sm text-charcoal/70">
            {worker.usualTeamName}
            {teamDiffers ? ` (Today: ${day.teamName})` : ""}
          </p>
          <p className="text-sm font-medium text-forest">{statusOf(day)}</p>
          {day ? <Chips flags={day.flags} /> : null}
          {day ? <MapLinks day={day} /> : null}
        </div>
      </div>

      {day === null ? (
        !worker.hasPin ? (
          <p className="mt-3 text-sm text-charcoal/70">No PIN yet. Ask the owner.</p>
        ) : worker.locked ? (
          <p className="mt-3 text-sm text-charcoal/70">Locked for a few minutes.</p>
        ) : selected ? (
          <CheckInForm
            memberId={worker.memberId}
            workerName={worker.name}
            teams={teams}
            defaultTeamId={worker.usualTeamId}
          />
        ) : (
          <p className="mt-3">
            <Link href={`/attendance?worker=${worker.memberId}`} className={primaryLinkClass}>
              Check in
            </Link>
          </p>
        )
      ) : null}

      {open && day ? <SignOutEarlyForm day={day} today={today} /> : null}
    </li>
  );
}

function RecentRow({ row }: { row: RecentDay }) {
  return (
    <li className={cardClass}>
      <div className="flex items-start gap-3">
        <Selfie day={row} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold text-charcoal">
            {row.memberName}
            <span className="ml-2 text-sm font-normal text-charcoal/70">
              {formatShortDay(row.date)}
            </span>
          </p>
          <p className="text-sm text-charcoal/70">
            {row.teamName}. {row.dayPart === "HALF" ? "Half day" : "Full day"}.{" "}
            {row.checkInAt ? `In ${formatTime(row.checkInAt)}` : "No check in"}
            {row.checkOutAt ? `, out ${formatTime(row.checkOutAt)}` : ""}
          </p>
          {row.checkOutPlace ? (
            <p className="text-sm text-charcoal/70">Left from: {row.checkOutPlace}</p>
          ) : null}
          <Chips flags={row.flags} />
          <MapLinks day={row} />
        </div>
      </div>
      <details className="mt-3 rounded-xl ring-1 ring-charcoal/10">
        <summary className={summaryClass}>Correct this day</summary>
        <form action={correctDayAction} className="space-y-3 p-4 pt-0">
          <input type="hidden" name="attendanceId" value={row.attendanceId} />
          <input type="hidden" name="day" value={row.date} />
          <label className={fieldLabel}>
            Day part
            <select name="dayPart" defaultValue={row.dayPart} className={inputClass}>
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
    </li>
  );
}

export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(MANAGEMENT);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const db = getDb();
  const board = await listBoard(db, actor);
  const recent = await listRecentDays(db, actor);

  const code = first(sp.notice);
  const notice =
    code === "signedOutAll" ? signedOutAllNotice(count(sp.n)) : noticeFor(code, NOTICES);
  const selectedWorker = first(sp.worker);
  const anyOpen = board.workers.some(
    (w) => w.today !== null && w.today.source === "CHECKED_IN" && w.today.checkOutAt === null,
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-forest">Attendance</h1>
        <p className="text-sm text-charcoal/70">{formatFullDay(board.date)}</p>
      </div>

      <Notice notice={notice} />

      <Section title="Today">
        {board.workers.length === 0 ? (
          <p className="text-sm text-charcoal/70">There are no workers yet.</p>
        ) : (
          <ul className="space-y-3">
            {board.workers.map((worker) => (
              <WorkerCard
                key={worker.memberId}
                worker={worker}
                today={board.date}
                teams={board.teams}
                selected={selectedWorker === worker.memberId}
              />
            ))}
          </ul>
        )}
      </Section>

      {anyOpen ? (
        <form action={signOutAllAction} className={`${cardClass} space-y-3`}>
          <LocationFields />
          <p className="text-sm text-charcoal/70">Use this once you have dropped everyone off.</p>
          <PendingButton
            label="Sign out everyone"
            pendingLabel="Signing out..."
            className={buttonClass}
          />
        </form>
      ) : null}

      <Section title="Earlier days">
        {recent.length === 0 ? (
          <p className="text-sm text-charcoal/70">No earlier days in the last two weeks.</p>
        ) : (
          <ul className="space-y-3">
            {recent.map((row) => (
              <RecentRow key={row.attendanceId} row={row} />
            ))}
          </ul>
        )}
      </Section>

      <details className="rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
        <summary className={summaryClass}>Add a day nobody checked in</summary>
        <form action={addDayAction} className="space-y-3 p-4 pt-0">
          <label className={fieldLabel}>
            Worker
            <select name="memberId" required className={inputClass}>
              {board.workers.map((w) => (
                <option key={w.memberId} value={w.memberId}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          <label className={fieldLabel}>
            Date
            <input name="date" type="date" required max={board.date} className={inputClass} />
          </label>
          <label className={fieldLabel}>
            Team
            <select name="teamId" required className={inputClass}>
              {board.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className={fieldLabel}>
            Day part
            <select name="dayPart" defaultValue="FULL" className={inputClass}>
              {PART_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className={fieldLabel}>
            Note (why is this being added?)
            <input name="note" type="text" required maxLength={500} className={inputClass} />
          </label>
          <PendingButton
            label="Add the day"
            pendingLabel="Adding..."
            className={secondaryButtonClass}
          />
        </form>
      </details>
    </div>
  );
}
