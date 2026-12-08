"use client";

import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { useActionState, useRef } from "react";
import { buttonClass } from "@/components/auth-card";
import { FormMessage, SelectField } from "@/components/form";
import { saveJobSettingsAction } from "./actions";

const MONTH_OPTIONS = [
  { value: "12", label: "12 months" },
  { value: "6", label: "6 months" },
];

/** How long photos and signatures are kept (owner only). */
export function JobSettingsForm({ months }: { months: string }) {
  const [state, action, pending] = useActionState(saveJobSettingsAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const value = state?.values?.photoRetentionMonths ?? months;
  return (
    <form ref={formRef} action={action} className="space-y-4">
      <div key={state?.nonce ?? "initial"}>
        <SelectField
          label="Keep job photos and signatures for"
          name="photoRetentionMonths"
          required
          options={MONTH_OPTIONS}
          defaultValue={value}
          error={state?.fieldErrors?.photoRetentionMonths}
          hint="Counted from the day of the visit. After that the photos and signatures are deleted. The visit, its times, names and work list are kept, and the report says the photos have been removed."
        />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={`${buttonClass} sm:w-auto`}>
        {pending ? "Saving..." : "Save"}
      </button>
    </form>
  );
}
