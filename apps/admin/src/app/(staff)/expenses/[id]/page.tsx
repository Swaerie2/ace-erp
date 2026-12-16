import {
  amountText,
  DomainError,
  EXPENSE_MESSAGES,
  formatDateSA,
  formatZAR,
  fromDateString,
  getDb,
  getExpense,
  listActiveExpenseCategories,
  PAID_WITH,
  PAID_WITH_WORDS,
  todaySA,
  type ExpenseView,
} from "@ace/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { inputClass } from "@/components/auth-card";
import { dangerButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { EXPENSE_ERROR_NOTICES } from "@/lib/expense-notice";
import { formatDateTime } from "@/lib/format";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { backLinkClass, cardClass } from "../../jobs/ui";
import { voidExpenseAction } from "../actions";
import { EditExpenseForm } from "./edit-form";
import { SlipForm } from "./slip-form";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...EXPENSE_ERROR_NOTICES,
  logged: { text: "The expense is saved.", ok: true },
  saved: { text: "The changes are saved.", ok: true },
  slipSaved: { text: "The slip photo is saved.", ok: true },
  voidDone: { text: "The expense is voided. It is no longer counted.", ok: true },
};

export default async function ExpensePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER", "MANAGER"]);
  const actor = await toActor(staff);
  const { id } = await params;
  const sp = await searchParams;
  let expense: ExpenseView;
  try {
    expense = await getExpense(getDb(), actor, id);
  } catch (error) {
    if (error instanceof DomainError && error.message === EXPENSE_MESSAGES.expenseNotFound) {
      notFound();
    }
    throw error;
  }
  const notice = noticeFor(first(sp.notice), NOTICES);
  const today = todaySA(new Date());
  const active = await listActiveExpenseCategories(getDb(), actor);
  const categories = active.map((c) => ({ value: c.id, label: c.name }));
  if (!categories.some((c) => c.value === expense.categoryId)) {
    categories.unshift({
      value: expense.categoryId,
      label: `${expense.categoryName} (switched off)`,
    });
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <Link href="/expenses" className={backLinkClass}>
        Back to expenses
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">
        {formatZAR(expense.amountCents)} at {expense.supplier}
      </h1>
      <Notice notice={notice} />

      {expense.voided ? (
        <p role="status" className="rounded-lg bg-charcoal/5 px-3 py-2 text-sm">
          Voided{expense.voidedAt ? ` on ${formatDateTime(new Date(expense.voidedAt))}` : ""}.
          Reason: {expense.voidReason}
        </p>
      ) : null}

      <dl className={`${cardClass} grid grid-cols-2 gap-x-4 gap-y-2 text-sm`}>
        <dt className="text-charcoal/70">Category</dt>
        <dd>{expense.categoryName}</dd>
        <dt className="text-charcoal/70">Date</dt>
        <dd>{formatDateSA(fromDateString(expense.spentOn))}</dd>
        <dt className="text-charcoal/70">Paid with</dt>
        <dd>{expense.paidWithWord}</dd>
        {expense.litres ? (
          <>
            <dt className="text-charcoal/70">Litres</dt>
            <dd>{expense.litres}</dd>
          </>
        ) : null}
        <dt className="text-charcoal/70">Where it came from</dt>
        <dd>
          {expense.sourceWord}
          {expense.monthlyName ? ` (${expense.monthlyName})` : ""}
        </dd>
        <dt className="text-charcoal/70">Logged by</dt>
        <dd>
          {expense.loggedByName}, {formatDateTime(new Date(expense.createdAt))}
        </dd>
        {expense.note ? (
          <>
            <dt className="text-charcoal/70">Note</dt>
            <dd className="whitespace-pre-wrap">{expense.note}</dd>
          </>
        ) : null}
      </dl>

      <section className={cardClass}>
        <h2 className="font-display text-lg font-semibold text-forest">Slip</h2>
        {expense.hasSlip ? (
          <a href={`/api/expenses/${expense.id}/slip`} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element -- private route, no image optimisation */}
            <img
              src={`/api/expenses/${expense.id}/slip`}
              alt="Slip photo"
              className="mt-2 max-h-96 rounded-lg ring-1 ring-charcoal/10"
            />
            <span className="mt-1 block text-xs text-charcoal/70">Open full size</span>
          </a>
        ) : (
          <p className="mt-1 text-sm text-charcoal/70">
            {expense.slipRequired ? "No slip yet. This category needs one." : "No slip."}
          </p>
        )}
        {expense.canEdit ? (
          <div className="mt-4">
            <SlipForm expenseId={expense.id} hasSlip={expense.hasSlip} />
          </div>
        ) : null}
      </section>

      {expense.canEdit ? (
        <section className={cardClass}>
          <h2 className="font-display text-lg font-semibold text-forest">
            {expense.managerFix ? "Fix this entry" : "Change this entry"}
          </h2>
          {expense.managerFix ? (
            <p className="mb-3 text-xs text-charcoal/70">
              You can fix it today only. The date can stay as it is or become today.
            </p>
          ) : null}
          <EditExpenseForm
            expenseId={expense.id}
            start={{
              categoryId: expense.categoryId,
              amount: amountText(expense.amountCents),
              spentOn: expense.spentOn,
              supplier: expense.supplier,
              paidWith: expense.paidWith,
              litres: expense.litres ?? "",
              note: expense.note ?? "",
            }}
            categories={categories}
            paidWith={PAID_WITH.map((p) => ({ value: p, label: PAID_WITH_WORDS[p] }))}
            fix={expense.managerFix}
            today={today}
            startDateWords={formatDateSA(fromDateString(expense.spentOn))}
          />
        </section>
      ) : null}

      {expense.canVoid ? (
        <form action={voidExpenseAction} className={`${cardClass} space-y-3`}>
          <h2 className="font-display text-lg font-semibold text-forest">Void this expense</h2>
          <p className="text-xs text-charcoal/70">
            A voided expense stays on record with its slip, but is never counted. This cannot be
            undone.
          </p>
          <input type="hidden" name="expenseId" value={expense.id} />
          <label className="block text-sm font-medium text-charcoal">
            Reason
            <input name="reason" type="text" required maxLength={200} className={inputClass} />
          </label>
          <PendingButton
            label="Void expense"
            pendingLabel="Voiding..."
            className={dangerButtonClass}
          />
        </form>
      ) : null}

      <section className={cardClass}>
        <h2 className="font-display text-lg font-semibold text-forest">What happened</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {expense.trail.map((line, index) => (
            <li key={`${line.at}-${index}`}>
              {formatDateTime(new Date(line.at))}: {line.words} ({line.who})
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
