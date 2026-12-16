import {
  changeWords,
  FIGURE_WORDS,
  formatMonthLabel,
  formatZAR,
  getBusinessReport,
  getDb,
  REPORT_NOTES,
  type FigureChange,
} from "@ace/core";
import Link from "next/link";
import type { ReactNode } from "react";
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

const noteClass = "text-sm text-charcoal/70";
const linkClass = "text-sm font-semibold text-forest underline";
const thClass = "py-1.5 pr-3 font-medium";
const numClass = "py-1.5 pr-3 text-right tabular-nums";

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** One headline card: the figure, notes, and how it compares with last month (when it can). */
function Headline({
  id,
  label,
  cents,
  change,
  lastMonthLabel,
  wide,
  children,
}: {
  id: string;
  label: string;
  cents: number;
  change?: FigureChange;
  lastMonthLabel?: string;
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className={`${cardClass} space-y-2 ${wide ? "sm:col-span-2" : ""}`}
    >
      <h2 id={id} className="text-sm font-medium text-charcoal/70">
        {label}
      </h2>
      <p className="font-display text-2xl font-semibold text-charcoal">{formatZAR(cents)}</p>
      {change && lastMonthLabel !== undefined ? (
        <p className="text-sm text-charcoal/60">{changeWords(change, lastMonthLabel)}</p>
      ) : null}
      {children}
    </section>
  );
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const sp = await searchParams;
  // Adds the monthly expenses that are due first (owner only, safe to repeat), so Expenses and Left over are
  // current. When the database is busy the figures still show, with the fixed notice.
  const busy = await addDueMonthlyOrBusy(actor);
  const r = await getBusinessReport(getDb(), actor, { month: first(sp.month) ?? null });
  const m = r.thisMonth;
  const c = r.changes;
  const last = r.lastMonthLabel;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Dashboard</h1>
        <p className={noteClass}>
          Your business at a glance for {r.monthLabel}. Nothing here can be changed. Today is{" "}
          {formatFullDay(r.today)}.
        </p>
        <form method="get" action="/dashboard" className="flex flex-wrap items-end gap-2">
          <label className="block text-sm font-medium text-charcoal">
            Month
            <select name="month" defaultValue={r.month} className={`${inputClass} min-h-10`}>
              {r.monthChoices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={secondaryButtonClass}>
            Show
          </button>
        </form>
        <Notice notice={busy ? (EXPENSE_ERROR_NOTICES.busy ?? null) : null} />
        <p>
          <Link href={`/reports?month=${r.month}`} className={linkClass}>
            See the full Reports
          </Link>
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Headline
          id="billed"
          label={FIGURE_WORDS.billed}
          cents={m.billedCents}
          change={c.billed}
          lastMonthLabel={last}
        >
          <p className={noteClass}>
            {REPORT_NOTES.billed} {plural(m.billedCount, "invoice", "invoices")}.
          </p>
        </Headline>
        <Headline
          id="collected"
          label={FIGURE_WORDS.collected}
          cents={m.receivedCents}
          change={c.collected}
          lastMonthLabel={last}
        >
          <p className={noteClass}>
            {r.collectedPercent === null
              ? "Nothing was billed this month, so there is no percentage."
              : `${r.collectedPercent}% of what was billed this month.`}{" "}
            {plural(m.receivedCount, "payment", "payments")}.
          </p>
        </Headline>
        <Headline id="outstanding" label={FIGURE_WORDS.outstanding} cents={r.owed.totalCents} wide>
          <p className={noteClass}>
            {REPORT_NOTES.outstanding}{" "}
            {plural(r.owed.invoiceCount, "unpaid invoice", "unpaid invoices")}.
          </p>
          <p className="text-sm font-semibold text-charcoal">
            Late: {formatZAR(r.owed.lateCents)} ({plural(r.owed.lateCount, "invoice", "invoices")})
          </p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {r.owed.buckets.map((b) => (
              <div key={b.key}>
                <dt className="text-sm text-charcoal/70">{b.label}</dt>
                <dd className="font-semibold text-charcoal">{formatZAR(b.amountCents)}</dd>
              </div>
            ))}
          </dl>
          <Link href={`/reports?month=${r.month}`} className={linkClass}>
            See who owes the most on Reports
          </Link>
        </Headline>
        <Headline
          id="expenses"
          label={FIGURE_WORDS.expenses}
          cents={m.expensesCents}
          change={c.expenses}
          lastMonthLabel={last}
        >
          {r.expenses.byCategory.length === 0 ? (
            <p className={noteClass}>No expenses have a date in this month.</p>
          ) : (
            <ul className="divide-y divide-charcoal/10 text-sm">
              {r.expenses.byCategory.map((e) => (
                <li key={e.categoryId} className="flex justify-between gap-3 py-1">
                  <span>{e.name}</span>
                  <span className="tabular-nums">{formatZAR(e.amountCents)}</span>
                </li>
              ))}
            </ul>
          )}
          <Link href={`/expenses?month=${r.month}`} className={linkClass}>
            See every expense this month
          </Link>
        </Headline>
        <Headline
          id="staff"
          label={FIGURE_WORDS.staffCosts}
          cents={m.staffCostCents}
          change={c.staffCosts}
          lastMonthLabel={last}
        >
          <p className={noteClass}>
            Gross wages, employer UIF and commission, by pay date. {REPORT_NOTES.drafts}
          </p>
          <Link href={`/reports?month=${r.month}`} className={linkClass}>
            See staff costs on Reports
          </Link>
        </Headline>
        <Headline
          id="left"
          label={FIGURE_WORDS.leftOver}
          cents={m.leftCents}
          change={c.leftOver}
          lastMonthLabel={last}
        >
          <p className={noteClass}>
            {REPORT_NOTES.leftOverSum} {REPORT_NOTES.leftOver}
          </p>
        </Headline>
      </div>

      <section aria-labelledby="year-heading" className={`${cardClass} space-y-3`}>
        <h2 id="year-heading" className="font-display text-lg font-semibold text-forest">
          The last 12 months
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <caption className="pb-1 text-left text-sm text-charcoal/70">
              Oldest first, ending at {r.monthLabel}. On a phone, slide the table sideways.
            </caption>
            <thead>
              <tr className="text-xs text-charcoal/60">
                <th scope="col" className={thClass}>
                  Month
                </th>
                <th scope="col" className={`${thClass} text-right`}>
                  {FIGURE_WORDS.billed}
                </th>
                <th scope="col" className={`${thClass} text-right`}>
                  {FIGURE_WORDS.collected}
                </th>
                <th scope="col" className={`${thClass} text-right`}>
                  {FIGURE_WORDS.expenses}
                </th>
                <th scope="col" className={`${thClass} text-right`}>
                  {FIGURE_WORDS.staffCosts}
                </th>
                <th scope="col" className={`${thClass} text-right`}>
                  {FIGURE_WORDS.leftOver}
                </th>
              </tr>
            </thead>
            <tbody>
              {r.year.map((y) => {
                const chosen = y.month === r.month;
                return (
                  <tr
                    key={y.month}
                    aria-current={chosen ? "true" : undefined}
                    className={`border-t border-charcoal/10 ${chosen ? "bg-forest/10 font-semibold" : ""}`}
                  >
                    <th scope="row" className="py-1.5 pr-3 font-medium text-charcoal">
                      {formatMonthLabel(y.month)}
                    </th>
                    <td className={numClass}>{formatZAR(y.billedCents)}</td>
                    <td className={numClass}>{formatZAR(y.receivedCents)}</td>
                    <td className={numClass}>{formatZAR(y.expensesCents)}</td>
                    <td className={numClass}>{formatZAR(y.staffCostCents)}</td>
                    <td className={numClass}>{formatZAR(y.leftCents)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
