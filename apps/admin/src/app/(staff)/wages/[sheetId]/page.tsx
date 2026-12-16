import {
  ADJUSTMENT_KIND_WORDS,
  ADJUSTMENT_KINDS,
  bpsToPercent,
  formatDateSA,
  formatZAR,
  fromDateString,
  getDb,
  getSheet,
  isAddition,
  SHEET_STATUS_WORDS,
  todaySA,
  type SheetLine,
  type SheetView,
} from "@ace/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { buttonClass, inputClass } from "@/components/auth-card";
import { dangerButtonClass, secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { WAGES_ERROR_NOTICES } from "@/lib/wages-notice";
import { PendingButton } from "../../invoices/pending-button";
import { backLinkClass, cardClass, primaryLinkClass, summaryClass } from "../../jobs/ui";
import { WagesNav } from "../wages-nav";
import {
  addAdjustmentAction,
  approveAction,
  markPaidAction,
  removeAdjustmentAction,
  reopenAction,
} from "./actions";

/** "2026-01-15" -> "15 Jan 2026". */
const day = (value: string): string => formatDateSA(fromDateString(value));

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...WAGES_ERROR_NOTICES,
  adjustmentAdded: { text: "The line is added.", ok: true },
  adjustmentRemoved: { text: "The line is removed.", ok: true },
  approved: { text: "The sheet is approved. The figures are now fixed.", ok: true },
  paid: { text: "The sheet is marked as paid. The payslips are ready.", ok: true },
  reopened: { text: "The sheet is open again.", ok: true },
};

const fieldLabel = "block text-sm font-medium text-charcoal";

function daysText(line: SheetLine): string {
  const parts: string[] = [];
  if (line.fullDays > 0) parts.push(`${line.fullDays} full`);
  if (line.halfDays > 0) parts.push(`${line.halfDays} half`);
  return parts.length === 0 ? "No days" : parts.join(", ");
}

function Flags({ line }: { line: SheetLine }) {
  const flags: string[] = [];
  if (line.problems.includes("NO_RATE")) flags.push("No day rate for some days");
  if (line.problems.includes("NEGATIVE_NET")) flags.push("Net pay is below zero");
  if (line.noCheckOutDays > 0) flags.push(`${line.noCheckOutDays} without a check out`);
  if (line.noLocationDays > 0) flags.push(`${line.noLocationDays} without a location`);
  if (flags.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {flags.map((flag) => (
        <li
          key={flag}
          className="rounded-full bg-ochre/15 px-2.5 py-0.5 text-xs font-semibold text-charcoal ring-1 ring-ochre/30"
        >
          {flag}
        </li>
      ))}
    </ul>
  );
}

function AddLineForm({ sheetId, memberId }: { sheetId: string; memberId: string }) {
  return (
    <details className="mt-3 rounded-xl ring-1 ring-charcoal/10">
      <summary className={summaryClass}>Add a bonus, advance or fine</summary>
      <form action={addAdjustmentAction} className="space-y-3 p-4 pt-0">
        <input type="hidden" name="sheetId" value={sheetId} />
        <input type="hidden" name="memberId" value={memberId} />
        <label className={fieldLabel}>
          What is it?
          <select name="kind" defaultValue="BONUS" className={inputClass}>
            {ADJUSTMENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {ADJUSTMENT_KIND_WORDS[kind]}
                {isAddition(kind) ? " (added to pay)" : " (taken off after UIF)"}
              </option>
            ))}
          </select>
        </label>
        <label className={fieldLabel}>
          Amount in rand
          <input
            name="amount"
            type="text"
            inputMode="decimal"
            required
            placeholder="100.00"
            className={inputClass}
          />
        </label>
        <label className={fieldLabel}>
          Note (printed on the payslip)
          <input name="note" type="text" required maxLength={200} className={inputClass} />
        </label>
        <PendingButton
          label="Add the line"
          pendingLabel="Adding..."
          className={secondaryButtonClass}
        />
      </form>
    </details>
  );
}

function WorkerCard({ sheet, line }: { sheet: SheetView; line: SheetLine }) {
  const draft = sheet.status === "DRAFT";
  return (
    <li className={cardClass}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-charcoal">
          {line.workerName}
          <span className="ml-2 text-sm font-normal text-charcoal/70">{line.jobTitle}</span>
        </p>
        <p className="font-display text-lg font-semibold text-forest">{formatZAR(line.netCents)}</p>
      </div>
      <p className="text-sm text-charcoal/70">
        {daysText(line)}: {formatZAR(line.daysPayCents)}
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-charcoal/70">Gross pay</dt>
          <dd className="font-medium text-charcoal">{formatZAR(line.grossCents)}</dd>
        </div>
        <div>
          <dt className="text-charcoal/70">UIF ({bpsToPercent(sheet.uifEmployeeBps)}%)</dt>
          <dd className="font-medium text-charcoal">{formatZAR(line.uifEmployeeCents)}</dd>
        </div>
        <div>
          <dt className="text-charcoal/70">Other deductions</dt>
          <dd className="font-medium text-charcoal">{formatZAR(line.deductionsCents)}</dd>
        </div>
        <div>
          <dt className="text-charcoal/70">Employer UIF</dt>
          <dd className="font-medium text-charcoal">{formatZAR(line.uifEmployerCents)}</dd>
        </div>
      </dl>
      <div className="mt-2">
        <Flags line={line} />
      </div>

      {line.adjustments.length > 0 ? (
        <ul className="mt-3 space-y-1 text-sm">
          {line.adjustments.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3">
              <span className="text-charcoal/80">
                {ADJUSTMENT_KIND_WORDS[a.kind]}: {isAddition(a.kind) ? "+" : "-"}
                {formatZAR(a.amountCents)} ({a.note})
              </span>
              {draft ? (
                <form action={removeAdjustmentAction}>
                  <input type="hidden" name="sheetId" value={sheet.id} />
                  <input type="hidden" name="adjustmentId" value={a.id} />
                  <PendingButton
                    label="Remove"
                    pendingLabel="Removing..."
                    className={secondaryButtonClass}
                  />
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {draft ? <AddLineForm sheetId={sheet.id} memberId={line.memberId} /> : null}
      {sheet.status === "PAID" ? (
        <p className="mt-3">
          <a
            href={`/wages/${sheet.id}/payslip/${line.memberId}`}
            target="_blank"
            rel="noopener noreferrer"
            className={primaryLinkClass}
          >
            Payslip (PDF)
          </a>
        </p>
      ) : null}
    </li>
  );
}

function Actions({ sheet, today }: { sheet: SheetView; today: string }) {
  if (sheet.status === "DRAFT") {
    return (
      <section className={`${cardClass} space-y-3`}>
        <h2 className="font-display text-lg font-semibold text-forest">Approve this sheet</h2>
        {sheet.approveBlock ? (
          <p className="text-sm text-charcoal/80">{sheet.approveBlock}</p>
        ) : (
          <>
            <p className="text-sm text-charcoal/80">
              Approving fixes the figures. Attendance for these dates can no longer be changed
              unless you reopen the sheet.
            </p>
            <form action={approveAction}>
              <input type="hidden" name="sheetId" value={sheet.id} />
              <PendingButton label="Approve" pendingLabel="Approving..." className={buttonClass} />
            </form>
            {today === sheet.periodEnd ? (
              <p className="text-sm text-charcoal/80">
                Approve after today&apos;s check ins are done. Approving locks today.
              </p>
            ) : null}
          </>
        )}
      </section>
    );
  }
  if (sheet.status === "APPROVED") {
    return (
      <section className={`${cardClass} space-y-4`}>
        <h2 className="font-display text-lg font-semibold text-forest">Pay this sheet</h2>
        <form action={markPaidAction} className="space-y-3">
          <input type="hidden" name="sheetId" value={sheet.id} />
          <label className={fieldLabel}>
            Date paid
            <input
              name="paidOn"
              type="date"
              required
              defaultValue={today}
              min={sheet.periodStart}
              max={today}
              className={inputClass}
            />
          </label>
          <PendingButton label="Mark as paid" pendingLabel="Saving..." className={buttonClass} />
        </form>
        <details className="rounded-xl ring-1 ring-charcoal/10">
          <summary className={summaryClass}>Reopen this sheet</summary>
          <form action={reopenAction} className="space-y-3 p-4 pt-0">
            <input type="hidden" name="sheetId" value={sheet.id} />
            <p className="text-sm text-charcoal/80">
              The fixed figures are removed and the sheet becomes a draft again. The reason is kept
              in the audit trail.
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
        This sheet was paid on {day(sheet.paidOn ?? sheet.payDate)}. A paid sheet cannot be changed.
      </p>
    </section>
  );
}

export default async function SheetPage({
  params,
  searchParams,
}: {
  params: Promise<{ sheetId: string }>;
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const { sheetId } = await params;
  if (!z.uuid().safeParse(sheetId).success) notFound();
  const actor = await toActor(staff);
  const sheet = await getSheet(getDb(), actor, sheetId);
  if (!sheet) notFound();
  const sp = await searchParams;
  const notice = noticeFor(first(sp.notice), NOTICES);
  const today = todaySA();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <Link href="/wages" className={backLinkClass}>
          All pay sheets
        </Link>
        <h1 className="font-display text-2xl font-semibold text-forest">{sheet.label}</h1>
        <p className="text-sm text-charcoal/70">
          {SHEET_STATUS_WORDS[sheet.status]}. Pay date {day(sheet.payDate)}.
        </p>
        <WagesNav current="sheets" />
      </div>

      <Notice notice={notice} />

      {sheet.status === "DRAFT" ? (
        <p className="rounded-lg bg-ochre/15 px-3 py-2 text-sm text-charcoal ring-1 ring-ochre/30">
          This is a draft. The figures change when attendance, day rates or pay lines change.
        </p>
      ) : null}

      <section className={`${cardClass} space-y-1`}>
        <h2 className="font-display text-lg font-semibold text-forest">Totals</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-charcoal/70">Workers</dt>
            <dd className="font-medium text-charcoal">{sheet.totals.workers}</dd>
          </div>
          <div>
            <dt className="text-charcoal/70">Gross pay</dt>
            <dd className="font-medium text-charcoal">{formatZAR(sheet.totals.grossCents)}</dd>
          </div>
          <div>
            <dt className="text-charcoal/70">UIF from workers</dt>
            <dd className="font-medium text-charcoal">
              {formatZAR(sheet.totals.uifEmployeeCents)}
            </dd>
          </div>
          <div>
            <dt className="text-charcoal/70">Other deductions</dt>
            <dd className="font-medium text-charcoal">{formatZAR(sheet.totals.deductionsCents)}</dd>
          </div>
          <div>
            <dt className="text-charcoal/70">Employer UIF (added)</dt>
            <dd className="font-medium text-charcoal">
              {formatZAR(sheet.totals.uifEmployerCents)}
            </dd>
          </div>
          <div>
            <dt className="text-charcoal/70">Net pay to workers</dt>
            <dd className="font-display text-lg font-semibold text-forest">
              {formatZAR(sheet.totals.netCents)}
            </dd>
          </div>
        </dl>
        <p className="pt-2">
          <a
            href={`/wages/${sheet.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className={backLinkClass}
          >
            Pay sheet (PDF)
          </a>
        </p>
      </section>

      {sheet.lines.length === 0 ? (
        <p className="text-sm text-charcoal/70">Nobody has a day on this sheet yet.</p>
      ) : (
        <ul className="space-y-3">
          {sheet.lines.map((line) => (
            <WorkerCard key={line.memberId} sheet={sheet} line={line} />
          ))}
        </ul>
      )}

      <Actions sheet={sheet} today={today} />
    </div>
  );
}
