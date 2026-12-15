import { addDays, isValidDateString } from "../quotes/reference";
import { periodFor } from "../wages/periods";
import { DAYS_RANGE_MAX } from "./config";

const timeFormat = new Intl.DateTimeFormat("en-ZA", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "Africa/Johannesburg",
});

const PART_WORDS: Record<string, string> = { FULL: "full day", HALF: "half day" };

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function timeWords(value: unknown): string | null {
  if (value === "none") return "none";
  if (typeof value !== "string") return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : timeFormat.format(at);
}

/**
 * Plain sentences for what one correction changed, from its saved before and after values. Only the two
 * things a correction can change are worded; anything else, or anything unreadable, is left out. A day
 * that staff added is saved as a correction with nothing before it, so it reads "Day added".
 */
export function describeChange(before: unknown, after: unknown): string[] {
  const b = asRecord(before);
  const a = asRecord(after);
  if (a.source === "ADDED_BY_STAFF" && Object.keys(b).length === 0) return ["Day added"];
  const lines: string[] = [];
  if (typeof a.dayPart === "string" && PART_WORDS[a.dayPart]) {
    const was = typeof b.dayPart === "string" ? PART_WORDS[b.dayPart] : undefined;
    lines.push(
      was
        ? `Day part: ${was} to ${PART_WORDS[a.dayPart]}`
        : `Day part: changed to ${PART_WORDS[a.dayPart]}`,
    );
  }
  if ("checkOutAt" in a) {
    const now = timeWords(a.checkOutAt);
    const was = timeWords(b.checkOutAt);
    lines.push(now && was ? `Check out time: ${was} to ${now}` : "Check out time: changed");
  }
  return lines;
}

/**
 * The days the page shows: the typed range when it is good (real dates, from not after to, to not after
 * today, at most 62 days), otherwise the start of the current pay period up to today.
 */
export function resolveDayRange(
  from: string | undefined,
  to: string | undefined,
  today: string,
): { from: string; to: string } {
  const fallback = { from: periodFor(today).start, to: today };
  if (!from || !to || !isValidDateString(from) || !isValidDateString(to)) return fallback;
  if (from > to || to > today) return fallback;
  if (from < addDays(to, -(DAYS_RANGE_MAX - 1))) return fallback;
  return { from, to };
}
