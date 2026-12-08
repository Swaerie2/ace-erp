"use client";

import Link from "next/link";
import { useActionState, useRef } from "react";
import { buttonClass } from "@/components/auth-card";
import { FormMessage, SelectField, TextField } from "@/components/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { moveVisitAction } from "./actions";
import { cardClass } from "./ui";

export type TeamOption = { value: string; label: string };

/** Move one visit to another day or team. It goes last in its new day; the round is not changed. */
export function MoveForm({
  visitId,
  week,
  title,
  teams,
  initial,
}: {
  visitId: string;
  /** The Monday of the week the board shows, for Cancel. */
  week: string;
  title: string;
  teams: TeamOption[];
  initial: { date: string; teamId: string };
}) {
  const [state, action, pending] = useActionState(moveVisitAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const values = state?.values ?? initial;
  const errors = state?.fieldErrors ?? {};

  return (
    <form
      ref={formRef}
      action={action}
      id="move"
      aria-labelledby="move-heading"
      className={`${cardClass} space-y-4`}
    >
      <h2 id="move-heading" className="font-display text-lg font-semibold text-forest">
        <span className="break-words">Move {title}</span>
      </h2>
      <input type="hidden" name="visitId" value={visitId} />
      <input type="hidden" name="week" value={week} />
      <div key={state?.nonce ?? "initial"} className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Date"
          name="date"
          type="date"
          required
          defaultValue={values.date}
          error={errors.date}
        />
        <SelectField
          label="Team"
          name="teamId"
          required
          options={[{ value: "", label: "Choose a team" }, ...teams]}
          defaultValue={values.teamId}
          error={errors.teamId}
        />
      </div>
      <p className="text-sm text-charcoal/70">
        The visit goes last in that day. Its round is not changed.
      </p>
      <FormMessage error={state?.error} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={`${buttonClass} sm:w-auto`}>
          {pending ? "Moving…" : "Move visit"}
        </button>
        <Link
          href={`/jobs?week=${week}`}
          className="inline-flex min-h-10 items-center text-sm text-forest hover:underline"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
