"use client";

import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { useActionState, useRef } from "react";
import { buttonClass } from "@/components/auth-card";
import { FormMessage, TextField } from "@/components/form";
import { placeBaseAction, saveRouteSettingsAction } from "./actions";

export type RouteSettingsFormValues = {
  baseAddress: string;
  dayStart: string;
  dayLengthHours: string;
  defaultOnSiteMinutes: string;
  walkLimitMeters: string;
  maxMoveSuggestions: string;
  geocodeCapPerMonth: string;
  pairCapPerMonth: string;
};

/** The base, the working day, time on site, walking and the monthly lookup limits (owner only). */
export function RouteSettingsForm({ initial }: { initial: RouteSettingsFormValues }) {
  const [state, action, pending] = useActionState(saveRouteSettingsAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const v = state?.values ?? initial;
  const e = state?.fieldErrors ?? {};
  return (
    <form ref={formRef} action={action} className="space-y-6">
      <div key={state?.nonce ?? "initial"} className="space-y-6">
        <TextField
          label="Base address"
          name="baseAddress"
          defaultValue={v.baseAddress}
          error={e.baseAddress}
          hint="Where every team starts and ends the day. Changing it clears the base position, so find it again after saving."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Day starts at"
            name="dayStart"
            type="time"
            required
            defaultValue={v.dayStart}
            error={e.dayStart}
          />
          <TextField
            label="Working day, in hours"
            name="dayLengthHours"
            required
            inputMode="decimal"
            defaultValue={v.dayLengthHours}
            error={e.dayLengthHours}
            hint="Driving and working together, like 8 or 7.5"
          />
          <TextField
            label="Usual time at a property, in minutes"
            name="defaultOnSiteMinutes"
            required
            inputMode="numeric"
            defaultValue={v.defaultOnSiteMinutes}
            error={e.defaultOnSiteMinutes}
            hint="Used until a property has two finished visits to learn from"
          />
          <TextField
            label="Walking limit, in metres"
            name="walkLimitMeters"
            required
            inputMode="numeric"
            defaultValue={v.walkLimitMeters}
            error={e.walkLimitMeters}
            hint="Two properties this close on foot count as walkable. 0 turns walking off."
          />
          <TextField
            label="Address lookups allowed a month"
            name="geocodeCapPerMonth"
            required
            inputMode="numeric"
            defaultValue={v.geocodeCapPerMonth}
            error={e.geocodeCapPerMonth}
            hint="Each address looked up on the map counts as one"
          />
          <TextField
            label="Travel time lookups allowed a month"
            name="pairCapPerMonth"
            required
            inputMode="numeric"
            defaultValue={v.pairCapPerMonth}
            error={e.pairCapPerMonth}
            hint="Each pair of places counts as one"
          />
        </div>
        <input type="hidden" name="maxMoveSuggestions" value={v.maxMoveSuggestions} />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={`${buttonClass} sm:w-auto`}>
        {pending ? "Saving..." : "Save"}
      </button>
    </form>
  );
}

/** Place the base by hand when the map service cannot find the address. */
export function PlaceBaseForm() {
  const [state, action, pending] = useActionState(placeBaseAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  return (
    <form ref={formRef} action={action} className="space-y-3">
      <div key={state?.nonce ?? "initial"}>
        <TextField
          label="Latitude and longitude, or a full Google Maps link"
          name="coordinates"
          required
          defaultValue={state?.values?.coordinates}
          error={state?.fieldErrors?.coordinates}
          hint="In Google Maps, right-click the spot and click the numbers to copy them, like -26.2041, 28.0473"
        />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={`${buttonClass} sm:w-auto`}>
        {pending ? "Saving..." : "Place the base here"}
      </button>
    </form>
  );
}
