// Shared looks and date words for the job screens. Safe for server and browser code.

export const primaryLinkClass =
  "inline-flex min-h-10 items-center justify-center rounded-full bg-forest px-5 py-2.5 font-display text-sm font-semibold text-cream hover:bg-forest-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest";

/** A small button for the cards on the week board: still at least 40px high. */
export const smallButtonClass =
  "inline-flex min-h-10 items-center justify-center rounded-full border border-forest/30 px-3 text-xs font-semibold text-forest transition-colors hover:bg-forest hover:text-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest";

export const backLinkClass =
  "inline-flex min-h-10 items-center text-sm text-forest hover:underline";

export const cardClass = "rounded-2xl bg-white/70 p-5 ring-1 ring-charcoal/10";

export const summaryClass =
  "flex min-h-10 cursor-pointer items-center px-4 text-sm font-semibold text-charcoal";

/** "YYYY-MM-DD" as a Date at UTC midnight, so the words never shift a day. */
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

const shortDay = new Intl.DateTimeFormat("en-ZA", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const fullDay = new Intl.DateTimeFormat("en-ZA", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "Mon, 07 Dec" for a "YYYY-MM-DD" date. */
export const formatShortDay = (day: string): string => shortDay.format(utc(day));
/** "Monday, 07 December 2026" for a "YYYY-MM-DD" date. */
export const formatFullDay = (day: string): string => fullDay.format(utc(day));
