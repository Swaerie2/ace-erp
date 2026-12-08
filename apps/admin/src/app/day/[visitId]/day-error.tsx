"use client";

import { dayLinkClass } from "../_lib/ui";
import { GuardedLink } from "../day-queues";
import { MANAGER_SIGN_IN } from "../words";

/** A refusal from a day action, with the manager sign-in link when the hand-over has ended. */
export function DayError({
  state,
}: {
  state: { error?: string; ended?: boolean; problems?: string[] } | undefined;
}) {
  if (!state?.error) return null;
  return (
    <div
      role="alert"
      className="space-y-1 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
    >
      <p>{state.error}</p>
      {state.problems && state.problems.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-5">
          {state.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      {state.ended ? (
        <GuardedLink href="/login" className={dayLinkClass} leavesDay>
          {MANAGER_SIGN_IN}
        </GuardedLink>
      ) : null}
    </div>
  );
}
