"use client";

import { useActionState, useRef } from "react";
import { FormMessage, secondaryButtonClass, TextAreaField } from "@/components/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { addUnitsAction } from "../../actions";

/** Adds many units at once: numbers separated by commas or new lines. */
export function UnitsForm({ propertyId }: { propertyId: string }) {
  const [state, action, pending] = useActionState(addUnitsAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="propertyId" value={propertyId} />
      <div key={state?.nonce ?? "initial"}>
        <TextAreaField
          label="Add units"
          name="units"
          rows={3}
          defaultValue={state?.values?.units}
          error={state?.fieldErrors?.units}
          hint="Unit numbers separated by commas or new lines, for example: 1, 2, 3, 4A. An archived unit typed again comes back."
        />
      </div>
      <FormMessage error={state?.error} />
      <button
        type="submit"
        disabled={pending}
        className={`${secondaryButtonClass} disabled:opacity-60`}
      >
        {pending ? "Adding…" : "Add units"}
      </button>
    </form>
  );
}
