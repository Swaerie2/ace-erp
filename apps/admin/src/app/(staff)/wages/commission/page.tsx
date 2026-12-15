import {
  commissionOn,
  ensureCommissionStatements,
  formatDateSA,
  formatZAR,
  fromDateString,
  getCommissionSettings,
  getDb,
  inTx,
  listCommissionStatements,
} from "@ace/core";
import Link from "next/link";
import { Notice, noticeFor } from "@/components/notice";
import { COMMISSION_ERROR_NOTICES } from "@/lib/commission-notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { cardClass } from "../../jobs/ui";
import { WagesNav } from "../wages-nav";

type Param = string | string[] | undefined;

export default async function CommissionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const sp = await searchParams;
  // Opening this page makes the draft statements that are missing (a quiet, safe write).
  await inTx((tx) => ensureCommissionStatements(tx, actor));
  const settings = await getCommissionSettings(getDb(), actor);
  const rows = await listCommissionStatements(getDb(), actor);
  const notice = noticeFor(first(sp.notice), COMMISSION_ERROR_NOTICES);
  const on = commissionOn(settings);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Commission</h1>
        <WagesNav current="commission" />
      </div>

      <Notice notice={notice} />

      {on === null ? (
        <Link
          href="/wages/settings"
          className="block rounded-lg bg-ochre/15 px-3 py-2 text-sm text-charcoal ring-1 ring-ochre/30 hover:ring-ochre/60"
        >
          Commission is switched off. Choose who earns it and the start date under{" "}
          <span className="font-semibold text-forest underline">Settings</span>.
        </Link>
      ) : null}

      {rows.length === 0 && on !== null ? (
        <p className="text-sm text-charcoal/70">
          No statements yet. The first one appears when the start date is reached.
        </p>
      ) : null}

      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.id}>
            <Link
              href={`/wages/commission/${row.id}`}
              className={`${cardClass} flex items-center justify-between gap-3 hover:ring-forest/40`}
            >
              <span>
                <span className="block font-semibold text-charcoal">{row.monthLabel}</span>
                <span className="block text-sm text-charcoal/70">
                  {row.earnerName}. Pay date {formatDateSA(fromDateString(row.payDate))}
                </span>
              </span>
              <span className="text-right">
                <span className="block text-sm font-medium text-forest">{row.statusWord}</span>
                <span className="block text-sm text-charcoal/70">
                  {row.itemCount} {row.itemCount === 1 ? "payment" : "payments"},{" "}
                  {row.totalCents < 0
                    ? `${formatZAR(Math.abs(row.totalCents))} owed back`
                    : formatZAR(row.totalCents)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
