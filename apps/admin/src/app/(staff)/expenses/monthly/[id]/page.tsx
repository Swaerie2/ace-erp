import {
  amountText,
  DomainError,
  EXPENSE_MESSAGES,
  formatMonthLabel,
  getDb,
  getMonthlyExpense,
  listActiveExpenseCategories,
  PAID_WITH,
  PAID_WITH_WORDS,
  type MonthlyExpenseView,
} from "@ace/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { dangerButtonClass } from "@/components/form";
import { Notice } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { EXPENSE_ERROR_NOTICES } from "@/lib/expense-notice";
import { PendingButton } from "../../../invoices/pending-button";
import { backLinkClass, cardClass } from "../../../jobs/ui";
import { addDueMonthlyOrBusy } from "@/lib/expense-generate";
import { switchOffMonthlyAction, updateMonthlyAction } from "../actions";
import { MonthlyForm } from "../monthly-form";

export default async function MonthlyExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await toActor(await requireStaff(["OWNER"]));
  const { id } = await params;
  // Months that are due are added first, so the facts below and the locked first month are right.
  const busy = await addDueMonthlyOrBusy(actor);
  let m: MonthlyExpenseView;
  try {
    m = await getMonthlyExpense(getDb(), actor, id);
  } catch (error) {
    if (error instanceof DomainError && error.message === EXPENSE_MESSAGES.monthlyNotFound) {
      notFound();
    }
    throw error;
  }
  const active = await listActiveExpenseCategories(getDb(), actor);
  const categories = active.map((c) => ({ value: c.id, label: c.name }));
  if (!categories.some((c) => c.value === m.categoryId)) {
    categories.unshift({ value: m.categoryId, label: `${m.categoryName} (switched off)` });
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <Link href="/expenses/monthly" className={backLinkClass}>
        Back to monthly expenses
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">{m.name}</h1>
      <Notice notice={busy ? EXPENSE_ERROR_NOTICES.busy! : null} />
      <p className="text-sm text-charcoal/80">
        {m.addedCount === 0 || m.lastAddedMonth === null
          ? "No month has been added yet."
          : `${m.addedCount} ${m.addedCount === 1 ? "month has" : "months have"} been added, up to ${formatMonthLabel(m.lastAddedMonth)}.`}
      </p>
      {m.active ? (
        <>
          <div className={cardClass}>
            <p className="mb-3 text-sm text-charcoal/70">
              A change applies from the next month that has not been added yet. Months already added
              keep their amount; change one of those on its own expense page.
            </p>
            <MonthlyForm
              action={updateMonthlyAction}
              monthlyExpenseId={m.id}
              start={{
                name: m.name,
                supplier: m.supplier,
                categoryId: m.categoryId,
                amount: amountText(m.amountCents),
                paidWith: m.paidWith,
                dayOfMonth: String(m.dayOfMonth),
                startsMonth: m.startsMonth,
                startsLabel: m.startsLabel,
                endsMonth: m.endsMonth ?? "",
                note: m.note ?? "",
              }}
              categories={categories}
              paidWith={PAID_WITH.map((p) => ({ value: p, label: PAID_WITH_WORDS[p] }))}
              startLocked={m.addedCount > 0}
            />
          </div>
          <details className="rounded-2xl bg-white/70 ring-1 ring-charcoal/10">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-semibold text-charcoal">
              Switch off this monthly expense
            </summary>
            <form action={switchOffMonthlyAction} className="space-y-3 p-4 pt-0">
              <input type="hidden" name="monthlyExpenseId" value={m.id} />
              <p className="text-sm text-charcoal/80">
                Switching off stops future months. Months already added stay in your expenses. This
                cannot be undone and it cannot be switched on again; add a new monthly expense
                instead.
              </p>
              <PendingButton
                label="Yes, switch it off for good"
                pendingLabel="Switching off..."
                className={dangerButtonClass}
              />
            </form>
          </details>
        </>
      ) : (
        <p role="status" className="rounded-lg bg-charcoal/5 px-3 py-2 text-sm">
          This monthly expense is switched off. Its past months stay in your expenses.
        </p>
      )}
    </div>
  );
}
