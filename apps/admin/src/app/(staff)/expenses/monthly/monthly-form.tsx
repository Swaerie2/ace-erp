"use client";

import { useActionState, useRef } from "react";
import { buttonClass } from "@/components/auth-card";
import { FormMessage, SelectField, TextAreaField, TextField } from "@/components/form";
import type { FormState } from "@/lib/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";

type Choice = { value: string; label: string };

/**
 * Add (no `monthlyExpenseId`) or change a monthly expense. Months are typed in a month box ("2099-01").
 * `startLocked`: a month was already added, so the first month cannot change.
 */
export function MonthlyForm({
  action: serverAction,
  monthlyExpenseId,
  start,
  categories,
  paidWith,
  startLocked,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  monthlyExpenseId?: string;
  start: Record<string, string>;
  categories: Choice[];
  paidWith: Choice[];
  startLocked: boolean;
}) {
  const [state, action, pending] = useActionState(serverAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const values = state?.values ?? start;
  // 28 must match MAX_DAY_OF_MONTH in @ace/core (the root entry is server code, so it is not imported here).
  const days = Array.from({ length: 28 }, (_, i) => ({
    value: String(i + 1),
    label: String(i + 1),
  }));

  return (
    <form ref={formRef} action={action} className="space-y-4">
      {monthlyExpenseId ? (
        <input type="hidden" name="monthlyExpenseId" value={monthlyExpenseId} />
      ) : null}
      {startLocked ? <input type="hidden" name="startsMonth" value={start.startsMonth} /> : null}
      <div key={state?.nonce ?? "initial"} className="space-y-4">
        <TextField
          label="Name"
          name="name"
          defaultValue={values.name}
          required
          hint="For example: Vehicle insurance"
        />
        <TextField label="Supplier" name="supplier" defaultValue={values.supplier} required />
        <SelectField
          label="Category"
          name="categoryId"
          options={categories}
          defaultValue={values.categoryId}
          required
        />
        <TextField
          label="Amount (rand)"
          name="amount"
          inputMode="decimal"
          defaultValue={values.amount}
          required
        />
        <SelectField
          label="Paid with"
          name="paidWith"
          options={paidWith}
          defaultValue={values.paidWith}
          required
        />
        <SelectField
          label="Day of the month it goes off"
          name="dayOfMonth"
          options={days}
          defaultValue={values.dayOfMonth}
          hint="Up to the 28th, so every month has it."
        />
        {startLocked ? (
          <p className="text-sm text-charcoal/80">
            First month: {start.startsLabel}. It cannot change, because a month was already added.
          </p>
        ) : (
          <TextField
            label="First month"
            name="startsMonth"
            type="month"
            defaultValue={values.startsMonth}
            required
            hint="Within 12 months of this month."
          />
        )}
        <TextField
          label="Last month (leave empty if it keeps going)"
          name="endsMonth"
          type="month"
          defaultValue={values.endsMonth}
        />
        <TextAreaField label="Note" name="note" defaultValue={values.note} />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={`${buttonClass} disabled:opacity-60`}>
        {pending ? "Saving..." : "Save monthly expense"}
      </button>
    </form>
  );
}
