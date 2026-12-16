import { formatZAR, getDb, listMonthlyExpenses } from "@ace/core";
import Link from "next/link";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { EXPENSE_ERROR_NOTICES } from "@/lib/expense-notice";
import { first } from "@/lib/search-params";
import { cardClass, primaryLinkClass } from "../../jobs/ui";
import { ExpensesNav } from "../expenses-nav";
import { addDueMonthlyOrBusy } from "@/lib/expense-generate";
import { nextChargeText } from "./next-charge";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...EXPENSE_ERROR_NOTICES,
  monthlyCreated: {
    text: "The monthly expense is set up. Months that are due are added straight away.",
    ok: true,
  },
  monthlySaved: { text: "The changes are saved. They apply from the next month.", ok: true },
  monthlyOffDone: { text: "The monthly expense is switched off. Its past months stay.", ok: true },
};

export default async function MonthlyExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const actor = await toActor(await requireStaff(["OWNER"]));
  const sp = await searchParams;
  const busy = await addDueMonthlyOrBusy(actor);
  const rows = await listMonthlyExpenses(getDb(), actor);
  const notice = noticeFor(first(sp.notice), NOTICES);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Monthly expenses</h1>
        <ExpensesNav current="monthly" />
      </div>
      <Notice notice={busy ? EXPENSE_ERROR_NOTICES.busy! : notice} />
      <p className="text-sm text-charcoal/80">
        Fixed costs that go off every month, like insurance or phone contracts. The system adds each
        one to your expenses on its day.
      </p>
      <Link href="/expenses/monthly/new" className={primaryLinkClass}>
        Add a monthly expense
      </Link>
      <section className={cardClass}>
        {rows.length === 0 ? (
          <p className="text-sm text-charcoal/70">No monthly expenses yet.</p>
        ) : (
          <ul className="divide-y divide-charcoal/10">
            {rows.map((m) => {
              const next = nextChargeText(m);
              return (
                <li key={m.id} className={`py-3 ${m.active ? "" : "text-charcoal/50"}`}>
                  <Link href={`/expenses/monthly/${m.id}`} className="block">
                    <span className="font-semibold text-forest">{m.name}</span>{" "}
                    <span>{formatZAR(m.amountCents)}</span>
                    <span className="block text-sm text-charcoal/70">
                      {m.categoryName}, {m.paidWithWord}, day {m.dayOfMonth} of each month, from{" "}
                      {m.startsLabel}
                      {m.endsLabel ? ` to ${m.endsLabel}` : ""}
                      {m.active ? "" : ". Switched off"}
                    </span>
                    {m.active ? (
                      <span className="block text-sm text-charcoal/70">
                        {next ? `Next charge: ${next}` : "No more charges to come"}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
