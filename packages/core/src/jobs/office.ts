// Pure helpers for the office's job screens: which week the board shows, which buttons a visit card offers,
// and the work list of the round form (ticked agreed-scope lines plus a box of free lines). Browser-safe.

import { addDays, isValidDateString } from "../quotes/reference";
import type { VisitSourceValue, VisitStatusValue } from "./labels";
import { mondayOf } from "./schedule";

/** The Monday of the week the board shows: the week holding `param` when it is a real date, else this week. */
export function boardWeek(param: string | undefined, today: string): string {
  return mondayOf(param !== undefined && isValidDateString(param) ? param : today);
}

/** The Mondays of the weeks before and after the one starting `monday`. */
export function neighbourWeeks(monday: string): { previous: string; next: string } {
  return { previous: addDays(monday, -7), next: addDays(monday, 7) };
}

export type CardActions = {
  move: boolean;
  up: boolean;
  down: boolean;
  skip: boolean;
  putBack: boolean;
  /** Only an extra or rescheduled job can be cancelled. */
  cancel: boolean;
};

/**
 * The buttons a card on the week board offers. Only visits from today on can be changed; the server checks
 * again (a visit somebody has started is refused there, since the card does not know about arrivals).
 */
export function cardActions(
  card: { status: VisitStatusValue; source: VisitSourceValue; date: string },
  today: string,
  place: { first: boolean; last: boolean },
): CardActions {
  const current = card.date >= today;
  const open = current && (card.status === "PLANNED" || card.status === "SKIPPED");
  const ordered = current && card.status !== "CANCELLED";
  return {
    move: open,
    up: ordered && !place.first,
    down: ordered && !place.last,
    skip: current && card.status === "PLANNED",
    putBack: current && card.status === "SKIPPED",
    cancel: open && (card.source === "EXTRA" || card.source === "RESCHEDULE"),
  };
}

/** Lines of work compare ignoring upper or lower case and repeated spaces. */
const lineKey = (line: string): string => line.trim().replace(/\s+/g, " ").toLowerCase();

const splitLines = (text: string): string[] =>
  text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** The same lines, in any order (exact text). */
function sameLines(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((line, index) => line === right[index]);
}

/**
 * The round form's work as one line of work per line, the way `roundInputFromForm` reads its `items` box:
 * the ticked agreed-scope lines first, then the typed free lines, each line once (ignoring case). When the
 * lines are exactly the round's work before the edit (`previous`) in another order, the old order is kept,
 * so a form nobody changed changes nothing.
 */
export function roundWorkText(
  ticked: readonly string[],
  freeText: string,
  previous?: readonly string[],
): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const line of [...ticked.flatMap(splitLines), ...splitLines(freeText)]) {
    const key = lineKey(line);
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(line);
  }
  if (previous && sameLines(lines, previous)) return previous.join("\n");
  return lines.join("\n");
}

export type ScopeChoice = {
  /** The agreed-scope line as offered. */
  label: string;
  /** What the tick box posts: the round's own line when it already has this work, else the label. */
  value: string;
  ticked: boolean;
};

/**
 * The tick boxes and the free lines box of the round form. A new round (`items` null) has every agreed-scope
 * line ticked. An existing round ticks the lines it already has (ignoring case; the tick box then posts the
 * round's own text, so saving unchanged changes nothing) and puts the rest of its work in the free box.
 */
export function roundWorkFields(
  items: readonly string[] | null,
  choices: readonly string[],
): { choices: ScopeChoice[]; free: string } {
  if (items === null) {
    return { choices: choices.map((c) => ({ label: c, value: c, ticked: true })), free: "" };
  }
  const unused = [...items];
  const fields = choices.map((choice): ScopeChoice => {
    const at = unused.findIndex((item) => lineKey(item) === lineKey(choice));
    if (at < 0) return { label: choice, value: choice, ticked: false };
    const [item] = unused.splice(at, 1);
    return { label: choice, value: item!, ticked: true };
  });
  return { choices: fields, free: unused.join("\n") };
}
