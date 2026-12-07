"use client";

import { useActionState, useRef } from "react";
import { FormMessage, secondaryButtonClass, SelectField, TextField } from "@/components/form";
import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { saveMemberAction, saveTeamAction } from "../actions";

const submitClass = `${secondaryButtonClass} disabled:opacity-60`;

/** Add a team (no `team`) or rename one. */
export function TeamForm({ team }: { team?: { id: string; name: string } }) {
  const [state, action, pending] = useActionState(saveTeamAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const values = state?.values ?? { name: team?.name ?? "" };
  return (
    <form ref={formRef} action={action} className="space-y-3">
      {team ? <input type="hidden" name="teamId" value={team.id} /> : null}
      <div key={state?.nonce ?? "initial"}>
        <TextField
          label="Team name"
          name="name"
          required
          defaultValue={values.name}
          error={state?.fieldErrors?.name}
        />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={submitClass}>
        {pending ? "Saving…" : team ? "Save name" : "Add team"}
      </button>
    </form>
  );
}

export type StaffOption = { value: string; label: string };

/** Add a member to a team (no `member`) or change one. A staff account is optional. */
export function MemberForm({
  teamId,
  member,
  staff,
}: {
  teamId: string;
  member?: { id: string; name: string; staffUserId: string | null };
  staff: StaffOption[];
}) {
  const [state, action, pending] = useActionState(saveMemberAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const values = state?.values ?? {
    name: member?.name ?? "",
    staffUserId: member?.staffUserId ?? "",
  };
  const linked = member?.staffUserId ?? null;
  // A linked account that has been switched off is still offered, so saving a name keeps the link.
  const options = [
    { value: "", label: "Does not sign in" },
    ...staff,
    ...(linked && !staff.some((s) => s.value === linked)
      ? [{ value: linked, label: "Current account (switched off)" }]
      : []),
  ];
  return (
    <form ref={formRef} action={action} className="space-y-3">
      <input type="hidden" name="teamId" value={teamId} />
      {member ? <input type="hidden" name="memberId" value={member.id} /> : null}
      <div key={state?.nonce ?? "initial"} className="grid gap-3 sm:grid-cols-2">
        <TextField
          label="Name"
          name="name"
          required
          defaultValue={values.name}
          error={state?.fieldErrors?.name}
        />
        <SelectField
          label="Staff account"
          name="staffUserId"
          options={options}
          defaultValue={values.staffUserId}
          error={state?.fieldErrors?.staffUserId}
          hint="Link one if this person signs in to see their team's day."
        />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={submitClass}>
        {pending ? "Saving…" : member ? "Save member" : "Add member"}
      </button>
    </form>
  );
}
