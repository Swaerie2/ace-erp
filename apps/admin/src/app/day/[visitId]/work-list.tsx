"use client";

import { useId, useState } from "react";
import { setItemAction } from "../actions";
import { dayButtonClass, sectionClass, sectionTitleClass } from "../_lib/ui";
import { useDayAction } from "../_lib/use-day-action";
import { DayError } from "./day-error";
import type { JobItem } from "./job-types";

function stateWords(item: JobItem): string {
  if (item.done === true) return "Done";
  if (item.done === false) return `Not done: ${item.undoneReason ?? ""}`;
  return "Not ticked yet";
}

/** One line of work: Done, or Not done with a short reason, or the tick cleared. */
function WorkItem({ visitId, item }: { visitId: string; item: JobItem }) {
  const { state, submit, pending } = useDayAction(setItemAction);
  const [asking, setAsking] = useState(false);
  const reasonId = useId();
  const showReason = asking || item.done === false;
  return (
    <li className="space-y-2 py-3">
      <p className="break-words font-semibold text-charcoal">{item.description}</p>
      <p
        className={`text-sm ${item.done === true ? "text-forest" : item.done === false ? "text-ochre" : "text-charcoal/60"}`}
      >
        {stateWords(item)}
      </p>
      <form onSubmit={submit} className="space-y-2">
        <input type="hidden" name="visitId" value={visitId} />
        <input type="hidden" name="itemId" value={item.id} />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            name="done"
            value="yes"
            disabled={pending || item.done === true}
            className={dayButtonClass}
          >
            Done<span className="sr-only">: {item.description}</span>
          </button>
          {!showReason ? (
            <button type="button" onClick={() => setAsking(true)} className={dayButtonClass}>
              Not done<span className="sr-only">: {item.description}</span>
            </button>
          ) : null}
          {item.done !== null ? (
            <button
              type="submit"
              name="done"
              value=""
              disabled={pending}
              className={dayButtonClass}
            >
              Clear<span className="sr-only">: {item.description}</span>
            </button>
          ) : null}
        </div>
        {showReason ? (
          <div className="space-y-2">
            <label htmlFor={reasonId} className="block text-sm font-medium text-charcoal">
              Why was it not done?
            </label>
            <input
              id={reasonId}
              name="reason"
              maxLength={200}
              defaultValue={item.undoneReason ?? ""}
              aria-invalid={state?.fieldErrors?.reason ? true : undefined}
              className="block min-h-11 w-full rounded-lg border border-charcoal/20 bg-white px-3 text-charcoal"
            />
            <button
              type="submit"
              name="done"
              value="no"
              disabled={pending}
              className={dayButtonClass}
            >
              Save as not done<span className="sr-only">: {item.description}</span>
            </button>
          </div>
        ) : null}
        <DayError state={state} />
      </form>
    </li>
  );
}

/** The merged work of the visit's rounds. */
export function WorkList({ visitId, items }: { visitId: string; items: JobItem[] }) {
  return (
    <section className={sectionClass}>
      <h2 className={sectionTitleClass}>Work</h2>
      {items.length === 0 ? (
        <p className="text-sm text-charcoal/70">No lines of work on this job.</p>
      ) : (
        <ul className="divide-y divide-charcoal/10">
          {items.map((item) => (
            <WorkItem key={item.id} visitId={visitId} item={item} />
          ))}
        </ul>
      )}
    </section>
  );
}
