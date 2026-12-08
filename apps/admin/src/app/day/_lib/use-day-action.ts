"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import type { DayActionState } from "../actions";

/**
 * Runs a day action from a form's submit event instead of its `action` prop, so React does not clear the
 * form afterwards: what was typed (and a signature drawn) stays after a refusal.
 */
export function useDayAction(
  action: (prev: DayActionState, formData: FormData) => Promise<DayActionState>,
) {
  const [state, dispatch, pending] = useActionState(action, undefined);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (submitter instanceof HTMLButtonElement && submitter.name) {
      data.set(submitter.name, submitter.value);
    }
    startTransition(() => dispatch(data));
  };
  return { state, submit, pending };
}
