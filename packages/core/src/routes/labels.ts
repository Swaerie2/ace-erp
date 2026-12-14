// Constants and labels for route planning. Pure: no Node modules and no database code.

export const LOCATION_STATUSES = ["NONE", "FOUND", "NOT_FOUND", "MANUAL"] as const;
export type LocationStatusValue = (typeof LOCATION_STATUSES)[number];

export const LOCATION_STATUS_LABELS: Record<LocationStatusValue, string> = {
  NONE: "Not looked up yet",
  FOUND: "Found",
  NOT_FOUND: "Not found",
  MANUAL: "Placed by hand",
};

export const MOVE_STATUSES = [
  "SUGGESTED",
  "TO_DISCUSS",
  "AGREED",
  "APPLIED",
  "DECLINED",
  "OUT_OF_DATE",
] as const;
export type RouteMoveStatusValue = (typeof MOVE_STATUSES)[number];

export const MOVE_STATUS_LABELS: Record<RouteMoveStatusValue, string> = {
  SUGGESTED: "Suggested",
  TO_DISCUSS: "To discuss",
  AGREED: "Agreed",
  APPLIED: "Applied",
  DECLINED: "Declined",
  OUT_OF_DATE: "Out of date",
};

/** What the settings are before the owner changes anything. */
export const ROUTE_DEFAULTS = {
  /** 07:30, as minutes after midnight. */
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  defaultOnSiteMinutes: 60,
  walkLimitMeters: 1000,
  maxMoveSuggestions: 10,
  geocodeCapPerMonth: 500,
  pairCapPerMonth: 20000,
} as const;

/** The name the base has in the travel time table (a property is its id). */
export const BASE_NODE = "base";

/** 450 -> "07:30". Nothing -> "". */
export function minutesToTime(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "07:30" or "7:30" -> 450. Anything that is not a time of day -> null. */
export function timeToMinutes(text: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Tuesday, Thursday, 14:00 to 17:00" for a property's restrictions, or null when it has none. */
export function describeRestrictions(
  allowedWeekdays: readonly string[],
  windowStartMinute: number | null,
  windowEndMinute: number | null,
): string | null {
  const parts: string[] = WEEK.filter((day) => allowedWeekdays.includes(day));
  if (windowStartMinute !== null && windowEndMinute !== null) {
    parts.push(`${minutesToTime(windowStartMinute)} to ${minutesToTime(windowEndMinute)}`);
  }
  return parts.length === 0 ? null : parts.join(", ");
}

/** Sentences the app compares against (to choose a fixed notice) as well as shows. */
export const ROUTE_MESSAGES = {
  noBaseAddress: "Enter the base address first.",
  noBase: "Find the base address on the map first, in Route settings.",
  samePlace: "Choose two different properties.",
  planDayChanged: "The day changed. Plan it again.",
  planClosed: "That day can no longer be planned.",
  planBadDate: "Choose a date.",
  planTooLarge: "That day is too large to plan: at most 6 teams and 20 stops a team.",
  planPositions:
    "That day has too many stops in a row to number. Split the day or end some rounds.",
  moveOutOfDate: "This suggestion is out of date. Find improvements again.",
  moveNotFound: "That suggestion was not found.",
  moveWrongStep: "That step is not available for this suggestion.",
  moveBadDate: "Choose a date from today up to 28 days ahead.",
  moveNoteNeeded: "Write what the client said.",
  moveLimitNone: "That would leave no allowed weekday.",
} as const;
