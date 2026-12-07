"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { buttonClass, inputClass } from "@/components/auth-card";
import { FormMessage, SelectField, TextField } from "@/components/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { createJobAction } from "../actions";
import type { TeamOption } from "../move-form";

/** An accepted quote with once-off work: its reference and that work as lines. No prices. */
export type QuoteChoice = { id: string; label: string; lines: string[] };

function Fields({
  values,
  errors,
  teams,
  quotes,
}: {
  values: Record<string, string>;
  errors: Record<string, string>;
  teams: TeamOption[];
  quotes: QuoteChoice[];
}) {
  const [quoteId, setQuoteId] = useState(values.sourceQuoteId ?? "");
  const [items, setItems] = useState(values.items ?? "");

  /** Choosing a quote fills the work lines in from it; they can still be changed. */
  function chooseQuote(id: string) {
    setQuoteId(id);
    const quote = quotes.find((q) => q.id === id);
    if (quote) setItems(quote.lines.join("\n"));
  }

  return (
    <div className="space-y-4">
      {quotes.length > 0 ? (
        <label className="block text-sm font-medium text-charcoal">
          Accepted once-off quote (optional)
          <select
            name="sourceQuoteId"
            value={quoteId}
            onChange={(event) => chooseQuote(event.target.value)}
            aria-describedby="quote-hint"
            className={inputClass}
          >
            <option value="">No quote</option>
            {quotes.map((q) => (
              <option key={q.id} value={q.id}>
                {q.label}
              </option>
            ))}
          </select>
          <span id="quote-hint" className="mt-1 block text-xs font-normal text-charcoal/60">
            Choosing a quote fills in the work lines from it. You can change them.
          </span>
        </label>
      ) : (
        <input type="hidden" name="sourceQuoteId" value="" />
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Team"
          name="teamId"
          required
          options={[{ value: "", label: "Choose a team" }, ...teams]}
          defaultValue={values.teamId}
          error={errors.teamId}
        />
        <TextField
          label="Date"
          name="date"
          type="date"
          required
          defaultValue={values.date}
          error={errors.date}
        />
      </div>
      <label className="block text-sm font-medium text-charcoal">
        Work lines
        <span aria-hidden="true" className="text-ochre">
          {" "}
          *
        </span>
        <textarea
          name="items"
          rows={6}
          value={items}
          onChange={(event) => setItems(event.target.value)}
          aria-invalid={errors.items ? true : undefined}
          aria-describedby="items-hint"
          className={inputClass}
        />
        <span id="items-hint" className="mt-1 block text-xs font-normal text-charcoal/60">
          One line of work per line, up to 30 lines. The team sees these as the work list.
        </span>
        {errors.items ? (
          <span role="alert" className="mt-1 block text-xs font-normal text-red-700">
            {errors.items}
          </span>
        ) : null}
      </label>
    </div>
  );
}

/** Add a single job for one property: a team, a day and the work lines. */
export function NewJobForm({
  propertyId,
  backHref,
  teams,
  quotes,
  today,
}: {
  propertyId: string;
  backHref: string;
  teams: TeamOption[];
  quotes: QuoteChoice[];
  today: string;
}) {
  const [state, action, pending] = useActionState(createJobAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);

  return (
    <form
      ref={formRef}
      action={action}
      className="space-y-5 rounded-2xl bg-white/70 p-5 ring-1 ring-charcoal/10"
    >
      <input type="hidden" name="propertyId" value={propertyId} />
      <Fields
        key={state?.nonce ?? "initial"}
        values={state?.values ?? { date: today }}
        errors={state?.fieldErrors ?? {}}
        teams={teams}
        quotes={quotes}
      />
      <FormMessage error={state?.error} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={`${buttonClass} sm:w-auto`}>
          {pending ? "Adding…" : "Add job"}
        </button>
        <Link
          href={backHref}
          className="inline-flex min-h-10 items-center text-sm text-forest hover:underline"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
