"use client";

import { ROUND_FREQUENCIES, ROUND_FREQUENCY_LABELS } from "@ace/core/jobs-client";
import Link from "next/link";
import { useActionState, useRef } from "react";
import { buttonClass } from "@/components/auth-card";
import {
  CheckboxField,
  FormMessage,
  SelectField,
  TextAreaField,
  TextField,
} from "@/components/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { saveRoundAction } from "../../actions";
import type { TeamOption } from "../../move-form";

/** One agreed-scope line: what it says, what its tick box posts, and whether it starts ticked. */
export type ScopeTick = { label: string; value: string; ticked: boolean };

const FREQUENCY_OPTIONS = [
  { value: "", label: "Choose how often" },
  ...ROUND_FREQUENCIES.map((f) => ({ value: f, label: ROUND_FREQUENCY_LABELS[f] })),
];

/**
 * Add a round (no `roundId`) or change one. The start date box holds the stored date until it is changed, so
 * an old round can be saved as it is (no earliest date is set on the box for that reason).
 */
export function RoundForm({
  propertyId,
  roundId,
  backHref,
  teams,
  initial,
  scope,
}: {
  propertyId: string;
  roundId?: string;
  backHref: string;
  teams: TeamOption[];
  initial: Record<string, string>;
  scope: ScopeTick[];
}) {
  const [state, action, pending] = useActionState(saveRoundAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const values = state?.values ?? initial;
  const errors = state?.fieldErrors ?? {};
  // After a refused save the boxes show what was ticked then.
  const ticked = state?.values
    ? new Set((state.values.scope ?? "").split("\n"))
    : new Set(scope.filter((s) => s.ticked).map((s) => s.value));

  return (
    <form
      ref={formRef}
      action={action}
      id="round"
      aria-labelledby="round-heading"
      className="space-y-5 rounded-2xl bg-white/70 p-5 ring-1 ring-charcoal/10"
    >
      <h2 id="round-heading" className="font-display text-lg font-semibold text-forest">
        {roundId ? "Edit round" : "Add a round"}
      </h2>
      <input type="hidden" name="propertyId" value={propertyId} />
      {roundId ? <input type="hidden" name="roundId" value={roundId} /> : null}
      <div key={state?.nonce ?? "initial"} className="space-y-4">
        <TextField
          label="Round name"
          name="name"
          required
          defaultValue={values.name}
          error={errors.name}
          hint="For example: Weekly maintenance."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Team"
            name="teamId"
            required
            options={[{ value: "", label: "Choose a team" }, ...teams]}
            defaultValue={values.teamId}
            error={errors.teamId}
          />
          <SelectField
            label="How often"
            name="frequency"
            required
            options={FREQUENCY_OPTIONS}
            defaultValue={values.frequency}
            error={errors.frequency}
          />
          <TextField
            label="Start date"
            name="startDate"
            type="date"
            required
            defaultValue={values.startDate}
            error={errors.startDate}
            hint="Sets the weekday and the cycle. Monthly and longer rounds repeat on the same weekday of the month, for example the first Tuesday."
          />
          <TextField
            label="Position in the day"
            name="dayPosition"
            inputMode="numeric"
            required
            defaultValue={values.dayPosition}
            error={errors.dayPosition}
            hint="1 is the team's first visit of the day."
          />
        </div>
        <div className="space-y-3">
          <CheckboxField
            label="All teams work here together"
            name="allTeams"
            defaultChecked={values.allTeams === "on"}
            hint="One visit, recorded by this round's team. Every other team sees it in their day."
          />
          <CheckboxField
            label="The bakkie stays on site"
            name="bakkieStays"
            defaultChecked={values.bakkieStays === "on"}
            hint="The bakkie waits here until the visit is finished."
          />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-charcoal">Work</legend>
          {scope.length === 0 ? (
            <p className="text-xs text-charcoal/60">
              The agreement has no work to pick from. Type the work below.
            </p>
          ) : (
            <ul className="space-y-1">
              {scope.map((choice, index) => (
                <li key={`${index}:${choice.value}`}>
                  <label className="flex min-h-10 items-center gap-3 text-sm text-charcoal">
                    <input
                      type="checkbox"
                      name="scope"
                      value={choice.value}
                      defaultChecked={ticked.has(choice.value)}
                      className="h-4 w-4 shrink-0 rounded border-charcoal/30 text-forest focus:ring-forest/30"
                    />
                    <span className="break-words">{choice.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <TextAreaField
            label="Other work"
            name="freeItems"
            rows={4}
            defaultValue={values.freeItems}
            error={errors.items}
            hint="One line of work per line. The ticked lines and these together: at most 30."
          />
        </fieldset>
        {roundId ? (
          <p className="text-sm text-charcoal/70">
            Changes apply to visits from today on. Visits moved or skipped by hand stay where they
            are.
          </p>
        ) : null}
      </div>
      <FormMessage error={state?.error} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={`${buttonClass} sm:w-auto`}>
          {pending ? "Saving…" : roundId ? "Save round" : "Add round"}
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
