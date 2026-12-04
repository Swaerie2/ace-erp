"use client";

import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { useActionState, useRef } from "react";
import { fieldClass, primaryButtonClass } from "@/components/form-classes";
import type { FormState } from "@/lib/form-state";

type Props = {
  /** The server action, already bound to its invoice. */
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  /** Today in South African time, as YYYY-MM-DD: the default and the latest date. */
  today: string;
};

/** The "I have paid" form: the date paid and the bank reference used. */
export function ReportForm({ action: submit, today }: Props) {
  const [state, action, pending] = useActionState(submit, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const e = state?.fieldErrors ?? {};
  const v = state?.values ?? {};
  return (
    <form
      ref={formRef}
      action={action}
      className="space-y-5 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-charcoal/10 sm:p-8"
    >
      {state?.error ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 ring-1 ring-red-200"
        >
          {state.error}
        </p>
      ) : null}
      <div>
        <h2 className="font-display text-xl font-semibold text-forest">I have paid</h2>
        <p className="mt-1 text-sm text-charcoal/70">
          Tell us when you paid and the reference you used. We will confirm it once we see it in the
          bank.
        </p>
      </div>
      <div key={state?.nonce ?? "initial"} className="space-y-5">
        <div>
          <label htmlFor="paidOn" className="font-semibold text-charcoal">
            Date you paid
          </label>
          <input
            id="paidOn"
            name="paidOn"
            type="date"
            required
            max={today}
            defaultValue={v.paidOn ?? today}
            aria-invalid={e.paidOn ? true : undefined}
            aria-describedby={e.paidOn ? "paidOn-error" : undefined}
            className={fieldClass}
          />
          {e.paidOn ? (
            <p id="paidOn-error" className="mt-1 text-sm text-red-700">
              {e.paidOn}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="reference" className="font-semibold text-charcoal">
            Your bank reference
          </label>
          <p className="text-sm text-charcoal/60">As it shows on your bank statement.</p>
          <input
            id="reference"
            name="reference"
            required
            maxLength={60}
            autoComplete="off"
            defaultValue={v.reference ?? ""}
            aria-invalid={e.reference ? true : undefined}
            aria-describedby={e.reference ? "reference-error" : undefined}
            className={fieldClass}
          />
          {e.reference ? (
            <p id="reference-error" className="mt-1 text-sm text-red-700">
              {e.reference}
            </p>
          ) : null}
        </div>
      </div>
      <button type="submit" disabled={pending} className={primaryButtonClass}>
        {pending ? "Sending..." : "Tell us you have paid"}
      </button>
    </form>
  );
}
