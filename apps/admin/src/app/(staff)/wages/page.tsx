import {
  ensureSheets,
  formatDateSA,
  formatZAR,
  fromDateString,
  getDb,
  inTx,
  listSheets,
  SHEET_STATUS_WORDS,
  todaySA,
} from "@ace/core";
import Link from "next/link";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { WAGES_ERROR_NOTICES } from "@/lib/wages-notice";
import { PendingButton } from "../invoices/pending-button";
import { cardClass } from "../jobs/ui";
import { openPeriodAction } from "./actions";
import { WagesNav } from "./wages-nav";

/** "2026-01-15" -> "15 Jan 2026". */
const day = (value: string): string => formatDateSA(fromDateString(value));

type Param = string | string[] | undefined;

export default async function WagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const sp = await searchParams;
  // Opening Wages makes the current and the previous pay period when they are missing (a quiet, safe write).
  await inTx((tx) => ensureSheets(tx, actor));
  const sheets = await listSheets(getDb(), actor);
  const notice = noticeFor(first(sp.notice), WAGES_ERROR_NOTICES);
  const today = todaySA();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Wages</h1>
        <WagesNav current="sheets" />
      </div>

      <Notice notice={notice} />

      <ul className="space-y-3">
        {sheets.map((sheet) => (
          <li key={sheet.id}>
            <Link
              href={`/wages/${sheet.id}`}
              className={`${cardClass} flex items-center justify-between gap-3 hover:ring-forest/40`}
            >
              <span>
                <span className="block font-semibold text-charcoal">{sheet.label}</span>
                <span className="block text-sm text-charcoal/70">
                  Pay date {day(sheet.payDate)}
                </span>
              </span>
              <span className="text-right">
                <span className="block text-sm font-medium text-forest">
                  {SHEET_STATUS_WORDS[sheet.status]}
                </span>
                {sheet.netCents !== null ? (
                  <span className="block text-sm text-charcoal/70">
                    {sheet.workers} {sheet.workers === 1 ? "worker" : "workers"},{" "}
                    {formatZAR(sheet.netCents)} net
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <details className="rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
        <summary className="flex min-h-10 cursor-pointer items-center px-4 text-sm font-semibold text-charcoal">
          Open an older pay period
        </summary>
        <form action={openPeriodAction} className="space-y-3 p-4 pt-0">
          <label className="block text-sm font-medium text-charcoal">
            Any date inside the period
            <input name="date" type="date" required max={today} className={inputClass} />
          </label>
          <PendingButton label="Open" pendingLabel="Opening..." className={secondaryButtonClass} />
        </form>
      </details>
    </div>
  );
}
