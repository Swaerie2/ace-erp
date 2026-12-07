"use client";

import { arriveAction } from "../actions";
import { bigButtonClass } from "../_lib/ui";
import { useDayAction } from "../_lib/use-day-action";
import { DayError } from "./day-error";

/** Records the time the team arrived. */
export function ArriveButton({ visitId }: { visitId: string }) {
  const { state, submit, pending } = useDayAction(arriveAction);
  return (
    <form onSubmit={submit} className="space-y-2">
      <input type="hidden" name="visitId" value={visitId} />
      <button type="submit" disabled={pending} className={bigButtonClass}>
        {pending ? "Saving…" : "Arrived"}
      </button>
      <DayError state={state} />
    </form>
  );
}
