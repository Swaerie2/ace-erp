"use client";

import { useActionState, useEffect, useState } from "react";
import { handOverAction } from "../actions";
import { bigButtonClass, dayButtonClass } from "../_lib/ui";

export type HandOverTeam = { id: string; name: string; members: { id: string; name: string }[] };

const selectClass =
  "mt-1 block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 text-charcoal";

/**
 * Choose the team and the member, then confirm. Once the server has handed the phone over, the day opens
 * with location.replace, so the back button cannot return to this page.
 */
export function HandOverForm({ teams }: { teams: HandOverTeam[] }) {
  const [state, action, pending] = useActionState(handOverAction, undefined);
  const [teamId, setTeamId] = useState("");
  const [memberId, setMemberId] = useState("");
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (state?.ok) window.location.replace("/day");
  }, [state]);

  const team = teams.find((t) => t.id === teamId);
  const member = team?.members.find((m) => m.id === memberId);

  if (state?.ok) return <p role="status">Handing over…</p>;

  return (
    <form action={action} className="space-y-4">
      <label className="block text-sm font-medium text-charcoal">
        Team
        <select
          name="teamId"
          value={teamId}
          onChange={(e) => {
            setTeamId(e.target.value);
            setMemberId("");
            setConfirming(false);
          }}
          className={selectClass}
        >
          <option value="">Choose a team</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm font-medium text-charcoal">
        Team member who takes the phone
        <select
          name="memberId"
          value={memberId}
          disabled={!team}
          onChange={(e) => {
            setMemberId(e.target.value);
            setConfirming(false);
          }}
          className={`${selectClass} disabled:opacity-60`}
        >
          <option value="">Choose a team member</option>
          {(team?.members ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {state?.error ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
        >
          {state.error}
        </p>
      ) : null}

      {confirming && team && member ? (
        <div className="space-y-3 rounded-xl bg-ochre/10 p-3 ring-1 ring-ochre/30">
          <p className="text-sm text-charcoal">
            Hand this phone to <span className="font-semibold">{member.name}</span> of{" "}
            <span className="font-semibold">{team.name}</span> until midnight? You will be signed
            out on this phone.
          </p>
          <button type="submit" disabled={pending} className={bigButtonClass}>
            {pending ? "Handing over…" : "Yes, hand over"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setConfirming(false)}
            className={dayButtonClass}
          >
            Back
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={!team || !member}
          onClick={() => setConfirming(true)}
          className={bigButtonClass}
        >
          Hand over
        </button>
      )}
    </form>
  );
}
