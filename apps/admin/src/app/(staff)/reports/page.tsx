import {
  CLIENT_STATUS_WORDS,
  CLIENT_STATUSES,
  formatMonthLabel,
  formatZAR,
  getBusinessReport,
  getDb,
  REPORT_NOTES,
} from "@ace/core";
import Link from "next/link";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { addDueMonthlyOrBusy } from "@/lib/expense-generate";
import { EXPENSE_ERROR_NOTICES } from "@/lib/expense-notice";
import { first } from "@/lib/search-params";
import { cardClass, formatFullDay } from "../jobs/ui";

type Param = string | string[] | undefined;

const headingClass = "font-display text-lg font-semibold text-forest";
const emptyClass = "text-sm text-charcoal/60";
const thClass = "py-1.5 pr-3 font-medium";
const numClass = "py-1.5 pr-3 text-right tabular-nums";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt className="text-sm text-charcoal/70">{label}</dt>
      <dd className="font-display text-xl font-semibold text-charcoal">{value}</dd>
      {note ? <dd className="text-sm text-charcoal/60">{note}</dd> : null}
    </div>
  );
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  // Adds the monthly expenses that are due first (owner only, safe to repeat), so Expenses are current.
  const busy = await addDueMonthlyOrBusy(actor);
  const sp = await searchParams;
  const r = await getBusinessReport(getDb(), actor, { month: first(sp.month) ?? null });
  const m = r.thisMonth;
  const yearEmpty = r.year.every(
    (y) =>
      y.billedCents === 0 &&
      y.receivedCents === 0 &&
      y.staffCostCents === 0 &&
      y.expensesCents === 0,
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Reports</h1>
        <p className="text-sm text-charcoal/70">
          How the business is doing. Nothing here can be changed. Today is {formatFullDay(r.today)}.
        </p>
        <p className="text-sm">
          <Link href="/reports/export" className="font-semibold text-forest underline">
            Download for your accountant
          </Link>
        </p>
        <form method="get" action="/reports" className="flex flex-wrap items-end gap-2">
          <label className="block text-sm font-medium text-charcoal">
            Month
            <select name="month" defaultValue={r.month} className={`${inputClass} min-h-10`}>
              {r.monthChoices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={secondaryButtonClass}>
            Show
          </button>
        </form>
        <Notice notice={busy ? (EXPENSE_ERROR_NOTICES.busy ?? null) : null} />
      </div>

      <section aria-labelledby="money-heading" className={`${cardClass} space-y-3`}>
        <h2 id="money-heading" className={headingClass}>
          Money in {r.monthLabel}
        </h2>
        {m.billedCount === 0 && m.receivedCount === 0 ? (
          <p className={emptyClass}>No invoices were issued and no payments came in this month.</p>
        ) : (
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Figure
              label="Billed"
              value={formatZAR(m.billedCents)}
              note={plural(m.billedCount, "invoice issued", "invoices issued")}
            />
            <Figure
              label="Received"
              value={formatZAR(m.receivedCents)}
              note={plural(m.receivedCount, "payment", "payments")}
            />
          </dl>
        )}
      </section>

      <section aria-labelledby="owed-heading" className={`${cardClass} space-y-3`}>
        <h2 id="owed-heading" className={headingClass}>
          Owed to you today
        </h2>
        {r.owed.invoiceCount === 0 ? (
          <p className={emptyClass}>Nothing is owed right now.</p>
        ) : (
          <>
            <dl>
              <Figure
                label="Total owed"
                value={formatZAR(r.owed.totalCents)}
                note={plural(r.owed.invoiceCount, "unpaid invoice", "unpaid invoices")}
              />
            </dl>
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {r.owed.buckets.map((b) => (
                <div key={b.key}>
                  <dt className="text-sm text-charcoal/70">{b.label}</dt>
                  <dd className="font-semibold text-charcoal">{formatZAR(b.amountCents)}</dd>
                  <dd className="text-sm text-charcoal/60">
                    {plural(b.count, "invoice", "invoices")}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="overflow-x-auto">
              <table className="w-full min-w-96 text-left text-sm">
                <caption className="pb-1 text-left text-sm font-semibold text-charcoal">
                  The clients who owe the most
                </caption>
                <thead>
                  <tr className="text-xs text-charcoal/60">
                    <th scope="col" className={thClass}>
                      Client
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Owed
                    </th>
                    <th scope="col" className={`${thClass} text-right`}>
                      Oldest invoice, days late
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {r.owed.topDebtors.map((d) => (
                    <tr key={d.customerId} className="border-t border-charcoal/10">
                      <th scope="row" className="py-1.5 pr-3 font-medium text-charcoal">
                        {d.name}
                      </th>
                      <td className={numClass}>{formatZAR(d.owedCents)}</td>
                      <td className={numClass}>{d.daysLate}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="clients-heading" className={`${cardClass} space-y-3`}>
        <h2 id="clients-heading" className={headingClass}>
          Clients today
        </h2>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          {CLIENT_STATUSES.map((s) => (
            <Figure key={s} label={CLIENT_STATUS_WORDS[s]} value={String(r.clients[s])} />
          ))}
          <Figure label={`New in ${r.monthLabel}`} value={String(r.clients.newThisMonth)} />
        </dl>
      </section>

      <section aria-labelledby="work-heading" className={`${cardClass} space-y-3`}>
        <h2 id="work-heading" className={headingClass}>
          Work in {r.monthLabel}
        </h2>
        {r.work.done === 0 && r.work.missed === 0 ? (
          <p className={emptyClass}>No visits were done or missed this month.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-4">
            <Figure label="Visits done" value={String(r.work.done)} />
            <Figure label="Visits missed" value={String(r.work.missed)} />
          </dl>
        )}
      </section>

      <section aria-labelledby="staff-heading" className={`${cardClass} space-y-3`}>
        <h2 id="staff-heading" className={headingClass}>
          Staff costs in {r.monthLabel}
        </h2>
        <p className="text-sm text-charcoal/70">By pay date. {REPORT_NOTES.drafts}</p>
        {m.paySheetCount === 0 && m.statementCount === 0 ? (
          <p className={emptyClass}>
            No approved pay sheets or commission have a pay date this month.
          </p>
        ) : (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Figure
              label="Gross wages"
              value={formatZAR(m.grossCents)}
              note={plural(m.paySheetCount, "pay sheet", "pay sheets")}
            />
            <Figure label="Employer UIF" value={formatZAR(m.uifEmployerCents)} />
            <Figure label="Net pay to workers" value={formatZAR(m.netCents)} />
            <Figure label="Commission" value={formatZAR(m.commissionCents)} />
          </dl>
        )}
      </section>

      <section aria-labelledby="expenses-heading" className={`${cardClass} space-y-3`}>
        <h2 id="expenses-heading" className={headingClass}>
          Expenses in {r.monthLabel}
        </h2>
        <p className="text-sm text-charcoal/70">
          By the date spent. Voided expenses are not counted.
        </p>
        {r.expenses.count === 0 ? (
          <p className={emptyClass}>No expenses have a date in this month.</p>
        ) : (
          <>
            <dl>
              <Figure
                label="Total"
                value={formatZAR(r.expenses.totalCents)}
                note={plural(r.expenses.count, "expense", "expenses")}
              />
            </dl>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Expenses by category, largest first</caption>
              <thead>
                <tr className="text-xs text-charcoal/60">
                  <th scope="col" className={thClass}>
                    Category
                  </th>
                  <th scope="col" className={`${thClass} text-right`}>
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {r.expenses.byCategory.map((c) => (
                  <tr key={c.categoryId} className="border-t border-charcoal/10">
                    <th scope="row" className="py-1.5 pr-3 font-medium text-charcoal">
                      {c.name}
                    </th>
                    <td className={numClass}>{formatZAR(c.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-sm">
              <Link
                href={`/expenses?month=${r.month}`}
                className="font-semibold text-forest underline"
              >
                See every expense this month
              </Link>
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="year-heading" className={`${cardClass} space-y-3`}>
        <h2 id="year-heading" className={headingClass}>
          The last 12 months
        </h2>
        {yearEmpty ? (
          <p className={emptyClass}>No money in or out in these 12 months yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] text-left text-sm">
              <caption className="pb-1 text-left text-sm text-charcoal/70">
                Staff cost is gross wages, employer UIF and commission, by pay date. Expenses are by
                the date spent. Left over is Received less Staff cost less Expenses.{" "}
                {REPORT_NOTES.leftOver}
              </caption>
              <thead>
                <tr className="text-xs text-charcoal/60">
                  <th scope="col" className={thClass}>
                    Month
                  </th>
                  <th scope="col" className={`${thClass} text-right`}>
                    Billed
                  </th>
                  <th scope="col" className={`${thClass} text-right`}>
                    Received
                  </th>
                  <th scope="col" className={`${thClass} text-right`}>
                    Staff cost
                  </th>
                  <th scope="col" className={`${thClass} text-right`}>
                    Expenses
                  </th>
                  <th scope="col" className={`${thClass} text-right`}>
                    Left over
                  </th>
                </tr>
              </thead>
              <tbody>
                {r.year.map((y) => (
                  <tr key={y.month} className="border-t border-charcoal/10">
                    <th scope="row" className="py-1.5 pr-3 font-medium text-charcoal">
                      {formatMonthLabel(y.month)}
                    </th>
                    <td className={numClass}>{formatZAR(y.billedCents)}</td>
                    <td className={numClass}>{formatZAR(y.receivedCents)}</td>
                    <td className={numClass}>{formatZAR(y.staffCostCents)}</td>
                    <td className={numClass}>{formatZAR(y.expensesCents)}</td>
                    <td className={numClass}>{formatZAR(y.leftCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
