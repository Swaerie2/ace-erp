import {
  formatDateSA,
  formatZAR,
  fromDateString,
  getDb,
  listExpenses,
  listMyExpensesToday,
  PAID_WITH,
  PAID_WITH_WORDS,
  type ExpenseRow,
} from "@ace/core";
import Link from "next/link";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { EXPENSE_ERROR_NOTICES } from "@/lib/expense-notice";
import { first } from "@/lib/search-params";
import { cardClass, primaryLinkClass } from "../jobs/ui";
import { ExpensesNav } from "./expenses-nav";
import { addDueMonthlyOrBusy } from "@/lib/expense-generate";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...EXPENSE_ERROR_NOTICES,
  logged: { text: "The expense is saved.", ok: true },
};

const day = (value: string) => formatDateSA(fromDateString(value));

function Row({ row }: { row: ExpenseRow }) {
  return (
    <li className={`py-3 ${row.voided ? "text-charcoal/50 line-through" : ""}`}>
      <Link href={`/expenses/${row.id}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-semibold text-forest">{formatZAR(row.amountCents)}</span>
        <span>{row.supplier}</span>
        <span className="text-sm text-charcoal/70">
          {row.categoryName}, {day(row.spentOn)}, {row.paidWithWord}
          {row.litres ? `, ${row.litres} L` : ""}
        </span>
        {row.monthly ? <span className="text-xs text-charcoal/60">Monthly</span> : null}
        {!row.hasSlip && !row.monthly ? (
          <span className="text-xs text-charcoal/60">No slip</span>
        ) : null}
        {row.voided ? <span className="text-xs">Voided</span> : null}
      </Link>
    </li>
  );
}

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER", "MANAGER"]);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const notice = noticeFor(first(sp.notice), NOTICES);

  if (staff.role !== "OWNER") {
    const rows = await listMyExpensesToday(getDb(), actor);
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <h1 className="font-display text-2xl font-semibold text-forest">Expenses</h1>
        <Notice notice={notice} />
        <Link href="/expenses/new" className={`${primaryLinkClass} w-full justify-center`}>
          Log an expense
        </Link>
        <section className={cardClass}>
          <h2 className="font-display text-lg font-semibold text-forest">Logged by you today</h2>
          {rows.length === 0 ? (
            <p className="mt-2 text-sm text-charcoal/70">Nothing yet today.</p>
          ) : (
            <ul className="mt-2 divide-y divide-charcoal/10">
              {rows.map((row) => (
                <Row key={row.id} row={row} />
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-charcoal/70">
            You can fix an entry on the day you logged it. After that, ask the owner.
          </p>
        </section>
      </div>
    );
  }

  // The owner's view adds the monthly expenses that are due first (safe to repeat). It takes a lock, so it
  // runs inside a transaction (inTx, see lib/expense-generate.ts). When the database is busy the list still shows.
  const busy = await addDueMonthlyOrBusy(actor);
  const list = await listExpenses(getDb(), actor, {
    month: first(sp.month) ?? null,
    categoryId: first(sp.category) ?? null,
    paidWith: first(sp.paidWith) ?? null,
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Expenses</h1>
        <ExpensesNav current="list" />
      </div>
      <Notice notice={busy ? EXPENSE_ERROR_NOTICES.busy! : notice} />
      <Link href="/expenses/new" className={primaryLinkClass}>
        Log an expense
      </Link>

      <form method="get" className={`${cardClass} grid gap-3 sm:grid-cols-4`}>
        <label className="block text-sm font-medium text-charcoal">
          Month
          <select name="month" defaultValue={list.month} className={inputClass}>
            {list.monthChoices.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-charcoal">
          Category
          <select name="category" defaultValue={list.categoryId ?? ""} className={inputClass}>
            <option value="">All</option>
            {list.categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-charcoal">
          Paid with
          <select name="paidWith" defaultValue={list.paidWith ?? ""} className={inputClass}>
            <option value="">All</option>
            {PAID_WITH.map((p) => (
              <option key={p} value={p}>
                {PAID_WITH_WORDS[p]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button type="submit" className={secondaryButtonClass}>
            Show
          </button>
        </div>
      </form>

      <section className={cardClass}>
        <h2 className="font-display text-lg font-semibold text-forest">{list.monthLabel}</h2>
        <p className="mt-1 text-2xl font-semibold text-forest">{formatZAR(list.totalCents)}</p>
        <p className="text-sm text-charcoal/70">
          {list.count} {list.count === 1 ? "expense" : "expenses"}
          {list.voidedCount > 0 ? ` (voided ones are not counted)` : ""}
        </p>
        {list.byCategory.length > 0 ? (
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="text-left text-charcoal/70">
                <th className="py-1 font-medium">Category</th>
                <th className="py-1 text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {list.byCategory.map((c) => (
                <tr key={c.categoryId} className="border-t border-charcoal/10">
                  <td className="py-1">{c.name}</td>
                  <td className="py-1 text-right">{formatZAR(c.totalCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>

      <section className={cardClass}>
        {list.rows.length === 0 ? (
          <p className="text-sm text-charcoal/70">No expenses for this month.</p>
        ) : (
          <ul className="divide-y divide-charcoal/10">
            {list.rows.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
