import { getDb, listDays, MANAGEMENT, resolveDayRange, todaySA } from "@ace/core";
import Link from "next/link";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { ATTENDANCE_ERROR_NOTICES } from "@/lib/attendance-notice";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { backLinkClass } from "../../jobs/ui";
import { DayCard, fieldLabel } from "../day-parts";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...ATTENDANCE_ERROR_NOTICES,
  corrected: { text: "The correction is saved.", ok: true },
};

export default async function DaysPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(MANAGEMENT);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const today = todaySA();
  const range = resolveDayRange(first(sp.from), first(sp.to), today);
  const days = await listDays(getDb(), actor, range);
  const notice = noticeFor(first(sp.notice), NOTICES);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/attendance" className={backLinkClass}>
          Attendance
        </Link>
        <h1 className="font-display text-2xl font-semibold text-forest">All days</h1>
        <p className="text-sm text-charcoal/70">
          {range.from} to {range.to}. Any day can be corrected, today included, unless its pay sheet
          has been approved.
        </p>
      </div>

      <Notice notice={notice} />

      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className={fieldLabel}>
          From
          <input
            name="from"
            type="date"
            defaultValue={range.from}
            max={today}
            className={inputClass}
          />
        </label>
        <label className={fieldLabel}>
          To
          <input name="to" type="date" defaultValue={range.to} max={today} className={inputClass} />
        </label>
        <button type="submit" className={secondaryButtonClass}>
          Show
        </button>
      </form>

      {days.length === 0 ? (
        <p className="text-sm text-charcoal/70">No days in this range.</p>
      ) : (
        <ul className="space-y-3">
          {days.map((day) => (
            <DayCard key={day.attendanceId} day={day} back={range} />
          ))}
        </ul>
      )}
    </div>
  );
}
