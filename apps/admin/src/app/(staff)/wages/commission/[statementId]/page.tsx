import {
  commissionApproveBlocker,
  bpsToPercent,
  DomainError,
  formatDateSA,
  formatZAR,
  fromDateString,
  getDb,
  getCommissionStatement,
  COMMISSION_STATUS_WORDS,
  todaySA,
  type CommissionStatementItem,
  type CommissionStatementView,
} from "@ace/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { buttonClass, inputClass } from "@/components/auth-card";
import { dangerButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { COMMISSION_ERROR_NOTICES } from "@/lib/commission-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../../invoices/pending-button";
import { backLinkClass, cardClass, summaryClass } from "../../../jobs/ui";
import { WagesNav } from "../../wages-nav";
import { approveAction, markPaidAction, reopenAction } from "./actions";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...COMMISSION_ERROR_NOTICES,
  approved: { text: "The statement is approved. The figures are now fixed.", ok: true },
  paid: { text: "The statement is marked as paid.", ok: true },
  reopened: { text: "The statement is open again.", ok: true },
};

const fieldLabel = "block text-sm font-medium text-charcoal";
const day = (date: string): string => formatDateSA(fromDateString(date));

function ItemCard({ item }: { item: CommissionStatementItem }) {
  return (
    <li className={`${cardClass} ${item.isClawback ? "ring-1 ring-red-200" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-charcoal">
          {item.customerName}
          <span className="ml-2 text-sm font-normal text-charcoal/70">{item.invoiceReference}</span>
        </p>
        <p
          className={`font-display text-lg font-semibold ${item.commissionCents < 0 ? "text-red-800" : "text-forest"}`}
        >
          {formatZAR(item.commissionCents)}
        </p>
      </div>
      <p className="text-sm text-charcoal/70">
        {item.ruleWord}. Received {day(item.receivedOn)}.
      </p>
      <p className="text-sm text-charcoal/70">
        Paid {formatZAR(item.allocatedCents)}, counted {formatZAR(item.baseCents)} at{" "}
        {bpsToPercent(item.rateBps)}%.
      </p>
    </li>
  );
}

function Actions({ view, today }: { view: CommissionStatementView; today: string }) {
  if (view.status === "DRAFT") {
    const blocked = commissionApproveBlocker(view, today);
    return (
      <section className={`${cardClass} space-y-3`}>
        <h2 className="font-display text-lg font-semibold text-forest">Approve this statement</h2>
        {blocked ? (
          <p className="text-sm text-charcoal/80">{blocked}</p>
        ) : (
          <>
            <p className="text-sm text-charcoal/80">
              Approving fixes the lines. They are worked out again at the moment you approve, so
              they can differ slightly from what is on screen if a payment arrived in between. A
              payment recorded later for this month goes on the earliest open statement. Months are
              approved in order.
            </p>
            <form action={approveAction}>
              <input type="hidden" name="statementId" value={view.id} />
              <PendingButton label="Approve" pendingLabel="Approving..." className={buttonClass} />
            </form>
          </>
        )}
      </section>
    );
  }
  if (view.status === "APPROVED") {
    return (
      <section className={`${cardClass} space-y-4`}>
        <h2 className="font-display text-lg font-semibold text-forest">Pay this statement</h2>
        <form action={markPaidAction} className="space-y-3">
          <input type="hidden" name="statementId" value={view.id} />
          <label className={fieldLabel}>
            Date paid
            <input
              name="paidOn"
              type="date"
              required
              defaultValue={today < view.end ? view.end : today}
              min={view.end}
              max={today}
              className={inputClass}
            />
          </label>
          <PendingButton label="Mark as paid" pendingLabel="Saving..." className={buttonClass} />
        </form>
        <details className="rounded-xl ring-1 ring-charcoal/10">
          <summary className={summaryClass}>Reopen this statement</summary>
          <form action={reopenAction} className="space-y-3 p-4 pt-0">
            <input type="hidden" name="statementId" value={view.id} />
            <p className="text-sm text-charcoal/80">
              The fixed lines are removed and the statement becomes a draft again. A later month
              that is already approved must be reopened first. The reason is kept in the audit
              trail.
            </p>
            <label className={fieldLabel}>
              Reason
              <input name="reason" type="text" required maxLength={200} className={inputClass} />
            </label>
            <PendingButton
              label="Reopen"
              pendingLabel="Reopening..."
              className={dangerButtonClass}
            />
          </form>
        </details>
      </section>
    );
  }
  return (
    <section className={cardClass}>
      <p className="text-sm text-charcoal/80">
        This statement was paid on {view.paidOn ? day(view.paidOn) : "an earlier date"}. A paid
        statement cannot be changed.
      </p>
    </section>
  );
}

export default async function StatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ statementId: string }>;
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const { statementId } = await params;
  if (!z.uuid().safeParse(statementId).success) notFound();
  const actor = await toActor(staff);
  let view: CommissionStatementView;
  try {
    view = await getCommissionStatement(getDb(), actor, statementId);
  } catch (error) {
    if (error instanceof DomainError) notFound();
    throw error;
  }
  const sp = await searchParams;
  const notice = noticeFor(first(sp.notice), NOTICES);
  const today = todaySA();
  const owedBack = view.totalCents < 0;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <Link href="/wages/commission" className={backLinkClass}>
          All commission statements
        </Link>
        <h1 className="font-display text-2xl font-semibold text-forest">
          Commission for {view.monthLabel}
        </h1>
        <p className="text-sm text-charcoal/70">
          {view.staffName}. {COMMISSION_STATUS_WORDS[view.status]}. Pay date {day(view.payDate)}.
        </p>
        <WagesNav current="commission" />
      </div>

      <Notice notice={notice} />

      {view.status === "DRAFT" ? (
        view.enabled ? (
          <p className="rounded-lg bg-ochre/15 px-3 py-2 text-sm text-charcoal ring-1 ring-ochre/30">
            This is a draft. The figures change when payments, rates or who brought a client in
            change.
          </p>
        ) : (
          <Link
            href="/wages/settings"
            className="block rounded-lg bg-ochre/15 px-3 py-2 text-sm text-charcoal ring-1 ring-ochre/30 hover:ring-ochre/60"
          >
            Commission is switched off, so nothing is counted. Switch it on under{" "}
            <span className="font-semibold text-forest underline">Settings</span>.
          </Link>
        )
      ) : null}

      <section className={`${cardClass} space-y-1`}>
        <h2 className="font-display text-lg font-semibold text-forest">
          {owedBack ? "Owed back to ACE" : "Total commission"}
        </h2>
        <p className="font-display text-2xl font-semibold text-forest">
          {formatZAR(Math.abs(view.totalCents))}
        </p>
        <p className="text-sm text-charcoal/70">
          {view.items.length} {view.items.length === 1 ? "line" : "lines"}. Commission is worked out
          on money received. Late fees are left out. A payment that is later reversed comes back as
          a minus line on the next statement.
        </p>
        <p className="pt-2">
          <a
            href={`/wages/commission/${view.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className={backLinkClass}
          >
            Statement (PDF)
          </a>
        </p>
      </section>

      {view.items.length === 0 ? (
        <p className="text-sm text-charcoal/70">No payments are counted this month.</p>
      ) : (
        <ul className="space-y-3">
          {view.items.map((item) => (
            <ItemCard key={item.key} item={item} />
          ))}
        </ul>
      )}

      <Actions view={view} today={today} />
    </div>
  );
}
