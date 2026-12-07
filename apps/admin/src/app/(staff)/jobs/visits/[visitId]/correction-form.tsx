"use client";

import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { useActionState, useRef } from "react";
import { FormMessage, secondaryButtonClass, TextAreaField } from "@/components/form";
import { addCorrectionAction } from "./actions";

/** "Add correction": a note added to a completed job's report. The job record itself never changes. */
export function CorrectionForm({ visitId }: { visitId: string }) {
  const [state, action, pending] = useActionState(addCorrectionAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="visitId" value={visitId} />
      <div key={state?.nonce ?? "initial"}>
        <TextAreaField
          label="Correction"
          name="text"
          required
          rows={3}
          defaultValue={state?.values?.text}
          error={state?.fieldErrors?.text}
          hint="Shown on the report with today's date. The client sees it on the report and its link."
        />
      </div>
      <FormMessage error={state?.error} />
      <button
        type="submit"
        disabled={pending}
        className={`${secondaryButtonClass} min-h-10 disabled:cursor-wait disabled:opacity-60`}
      >
        {pending ? "Adding..." : "Add correction"}
      </button>
    </form>
  );
}
