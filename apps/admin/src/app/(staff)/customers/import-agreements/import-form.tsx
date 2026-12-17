"use client";

import { useActionState, useRef, useState } from "react";
import { buttonClass, inputClass } from "@/components/auth-card";
import { FormMessage, secondaryButtonClass } from "@/components/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import {
  commitAgreementsAction,
  previewAgreementsAction,
  type AgreementImportState,
} from "./actions";

type State = NonNullable<AgreementImportState>;

export function AgreementImportForm({
  months,
  defaultMonth,
}: {
  months: { value: string; label: string }[];
  defaultMonth: string;
}) {
  const [state, action, checking] = useActionState(previewAgreementsAction, undefined);
  const [month, setMonth] = useState(defaultMonth);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);

  return (
    <div className="mt-6 space-y-8">
      <form ref={formRef} action={action} className="space-y-4">
        <label className="block text-sm font-medium text-charcoal">
          First month to bill (the month the service is for)
          <select
            name="firstMonth"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className={inputClass}
          >
            {months.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-charcoal">
          Filled-in CSV file
          <input type="file" name="file" accept=".csv,text/csv" required className={inputClass} />
        </label>
        <FormMessage error={state?.error} />
        <button type="submit" disabled={checking} className={secondaryButtonClass}>
          {checking ? "Checking…" : "Preview"}
        </button>
      </form>

      <div aria-live="polite">
        {state?.preview ? (
          // A fresh preview starts a fresh confirm form (no stale error from the last one).
          <PreviewResult key={state.nonce} state={state} checking={checking} />
        ) : null}
      </div>
    </div>
  );
}

function PreviewResult({ state, checking }: { state: State; checking: boolean }) {
  const [commitState, commitAction, committing] = useActionState(commitAgreementsAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, commitState?.nonce);
  const preview = state.preview;
  if (!preview) return null;
  const agreements = preview.createCount === 1 ? "agreement" : "agreements";

  return (
    <section className="space-y-5 rounded-2xl bg-white/70 p-5 ring-1 ring-charcoal/10">
      <div>
        <h2 className="font-display text-lg font-semibold text-forest">Preview</h2>
        <p className="mt-1 break-words text-xs text-charcoal/60">
          Preview of {state.fileName}. To use a changed file or month, press Preview again.
        </p>
      </div>
      <p className="text-sm">
        <strong>{preview.createCount}</strong> {agreements} will be added, totalling{" "}
        <strong>{preview.total}</strong> a month. {preview.blank} without a price left alone,{" "}
        {preview.errorCount} with mistakes skipped.
      </p>

      {preview.errors.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold text-red-800">
            Mistakes (fix in the file to include these)
          </h3>
          <ul className="mt-1 list-disc pl-5 text-sm text-charcoal/80">
            {preview.errors.map((e) => (
              <li key={e.line}>
                Row {e.line}: {e.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {preview.rows.length > 0 ? (
        <div>
          <h3 className="text-sm font-semibold">To be added</h3>
          <ul className="mt-1 divide-y divide-charcoal/10 text-sm text-charcoal/80">
            {preview.rows.map((r) => (
              <li key={r.line} className="flex flex-wrap justify-between gap-2 py-1">
                <span className="min-w-0 break-words">
                  {r.name}, {r.property}
                </span>
                <span>
                  {r.price} from {r.month}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {preview.createCount > 0 ? (
        <form ref={formRef} action={commitAction} className="space-y-3">
          <input type="hidden" name="text" value={state.text ?? ""} />
          <input type="hidden" name="firstMonth" value={state.firstMonth ?? ""} />
          <FormMessage error={commitState?.error} />
          <button type="submit" disabled={committing || checking} className={buttonClass}>
            {committing ? "Importing…" : `Add ${preview.createCount} ${agreements}`}
          </button>
        </form>
      ) : (
        <p className="text-sm text-charcoal/60">Nothing to add from this file.</p>
      )}
    </section>
  );
}
