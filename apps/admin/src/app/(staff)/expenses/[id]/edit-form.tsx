"use client";

import { useActionState, useRef } from "react";
import { buttonClass } from "@/components/auth-card";
import { FormMessage, SelectField, TextAreaField, TextField } from "@/components/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { updateExpenseAction } from "../actions";

/**
 * The owner's change form, or the manager's fix form (`fix`: the date can only stay or become today).
 * The litres box shows when the entry has litres or its category asks for them.
 */
export function EditExpenseForm({
  expenseId,
  start,
  categories,
  paidWith,
  showLitres,
  fix,
  today,
}: {
  expenseId: string;
  start: Record<string, string>;
  categories: { value: string; label: string }[];
  paidWith: { value: string; label: string }[];
  showLitres: boolean;
  fix: boolean;
  today: string;
}) {
  const [state, action, pending] = useActionState(updateExpenseAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const values = state?.values ?? start;
  const dateChoices = [
    { value: start.spentOn ?? today, label: "Keep the date" },
    ...(start.spentOn === today ? [] : [{ value: today, label: "Today" }]),
  ];

  return (
    <form ref={formRef} action={action} className="space-y-4">
      <input type="hidden" name="expenseId" value={expenseId} />
      <div key={state?.nonce ?? "initial"} className="space-y-4">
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
        {fix ? (
          <SelectField
            label="Date"
            name="spentOn"
            options={dateChoices}
            defaultValue={values.spentOn}
          />
        ) : (
          <TextField
            label="Date"
            name="spentOn"
            type="date"
            defaultValue={values.spentOn}
            required
          />
        )}
        <TextField label="Supplier" name="supplier" defaultValue={values.supplier} required />
        <SelectField
          label="Paid with"
          name="paidWith"
          options={paidWith}
          defaultValue={values.paidWith}
          required
        />
        {showLitres ? (
          <TextField
            label="Litres"
            name="litres"
            inputMode="decimal"
            defaultValue={values.litres}
            hint="Needed for fuel. For example 45.5"
          />
        ) : null}
        <TextAreaField label="Note" name="note" defaultValue={values.note} />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={`${buttonClass} disabled:opacity-60`}>
        {pending ? "Saving..." : fix ? "Save the fix" : "Save changes"}
      </button>
    </form>
  );
}
