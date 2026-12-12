// The route settings form: what is typed, checked, and turned into whole numbers.

import { z } from "zod";
import { timeToMinutes } from "./labels";

export type RouteSettingsInput = {
  baseAddress: string | null;
  dayStartMinute: number;
  dayLengthMinutes: number;
  defaultOnSiteMinutes: number;
  walkLimitMeters: number;
  maxMoveSuggestions: number;
  geocodeCapPerMonth: number;
  pairCapPerMonth: number;
};

export const routeSettingsInputSchema = z.object({
  baseAddress: z.string().max(300).nullable(),
  dayStartMinute: z.number().int().min(0).max(1439),
  dayLengthMinutes: z.number().int().min(60).max(960),
  defaultOnSiteMinutes: z.number().int().min(10).max(480),
  walkLimitMeters: z.number().int().min(0).max(5000),
  maxMoveSuggestions: z.number().int().min(1).max(50),
  geocodeCapPerMonth: z.number().int().min(0).max(1_000_000),
  pairCapPerMonth: z.number().int().min(0).max(1_000_000),
});

const whole = (text: string | undefined, min: number, max: number): number | null => {
  const value = (text ?? "").trim();
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
};

/** The form's boxes: `baseAddress`, `dayStart` (HH:MM), `dayLengthHours` (can be 7.5) and the whole-number boxes. */
export function parseRouteSettingsForm(
  values: Record<string, string>,
): { ok: true; data: RouteSettingsInput } | { ok: false; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};

  const address = (values.baseAddress ?? "").trim();
  if (address.length > 300) fieldErrors.baseAddress = "Keep this under 300 characters.";

  const start = timeToMinutes(values.dayStart ?? "");
  if (start === null) fieldErrors.dayStart = "Enter a time like 07:30.";

  const hoursText = (values.dayLengthHours ?? "").trim().replace(",", ".");
  const hours = /^\d+(\.\d+)?$/.test(hoursText) ? Number(hoursText) : null;
  const dayLength = hours === null ? null : Math.round(hours * 60);
  if (dayLength === null || dayLength < 60 || dayLength > 960) {
    fieldErrors.dayLengthHours = "Enter the working day in hours, from 1 to 16.";
  }

  const onSite = whole(values.defaultOnSiteMinutes, 10, 480);
  if (onSite === null) fieldErrors.defaultOnSiteMinutes = "Enter whole minutes, from 10 to 480.";
  const walk = whole(values.walkLimitMeters, 0, 5000);
  if (walk === null) fieldErrors.walkLimitMeters = "Enter whole metres, from 0 to 5000.";
  const moves = whole(values.maxMoveSuggestions, 1, 50);
  if (moves === null) fieldErrors.maxMoveSuggestions = "Enter a whole number, from 1 to 50.";
  const geocodeCap = whole(values.geocodeCapPerMonth, 0, 1_000_000);
  if (geocodeCap === null) fieldErrors.geocodeCapPerMonth = "Enter a whole number, up to 1000000.";
  const pairCap = whole(values.pairCapPerMonth, 0, 1_000_000);
  if (pairCap === null) fieldErrors.pairCapPerMonth = "Enter a whole number, up to 1000000.";

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return {
    ok: true,
    data: {
      baseAddress: address === "" ? null : address,
      dayStartMinute: start!,
      dayLengthMinutes: dayLength!,
      defaultOnSiteMinutes: onSite!,
      walkLimitMeters: walk!,
      maxMoveSuggestions: moves!,
      geocodeCapPerMonth: geocodeCap!,
      pairCapPerMonth: pairCap!,
    },
  };
}
