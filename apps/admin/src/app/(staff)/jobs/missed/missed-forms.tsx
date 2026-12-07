"use client";

import { NOT_DONE_REASON_LABELS, NOT_DONE_REASONS } from "@ace/core/jobs-client";
import { useActionState, useRef } from "react";
import {
  secondaryButtonClass,
  FormMessage,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { markMissedAction, rescheduleVisitAction } from "../actions";
import type { TeamOption } from "../move-form";

const REASON_OPTIONS = [
  { value: "", label: "Choose a reason" },
  ...NOT_DONE_REASONS.map((reason) => ({ value: reason, label: NOT_DONE_REASON_LABELS[reason] })),
];

/** Reschedule: a new job for this visit, on the team and day chosen. */
export function RescheduleForm({
  visitId,
  teams,
  initial,
}: {
  visitId: string;
  teams: TeamOption[];
  initial: { teamId: string; date: string };
}) {
  const [state, action, pending] = useActionState(rescheduleVisitAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const values = state?.values ?? initial;
  const errors = state?.fieldErrors ?? {};
  return (
    <form ref={formRef} action={action} className="space-y-3 px-4 pb-4">
      <input type="hidden" name="visitId" value={visitId} />
      <div key={state?.nonce ?? "initial"} className="grid gap-3 sm:grid-cols-2">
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
      <FormMessage error={state?.error} />
      <button
        type="submit"
        disabled={pending}
        className={`${secondaryButtonClass} disabled:opacity-60`}
      >
        {pending ? "Rescheduling…" : "Reschedule"}
      </button>
    </form>
  );
}

/** Mark missed: the reason (and a note) for a visit nobody recorded. */
export function MarkMissedForm({ visitId }: { visitId: string }) {
  const [state, action, pending] = useActionState(markMissedAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const values = state?.values ?? {};
  const errors = state?.fieldErrors ?? {};
  return (
    <form ref={formRef} action={action} className="space-y-3 px-4 pb-4">
      <input type="hidden" name="visitId" value={visitId} />
      <div key={state?.nonce ?? "initial"} className="space-y-3">
        <SelectField
          label="Reason"
          name="reason"
          required
          options={REASON_OPTIONS}
          defaultValue={values.reason}
          error={errors.reason}
        />
        <TextAreaField
          label="Note"
          name="note"
          rows={2}
          defaultValue={values.note}
          error={errors.note}
          hint="Needed when the reason is Other. Staff only."
        />
      </div>
      <FormMessage error={state?.error} />
      <button
        type="submit"
        disabled={pending}
        className={`${secondaryButtonClass} disabled:opacity-60`}
      >
        {pending ? "Saving…" : "Mark missed"}
      </button>
    </form>
  );
}
