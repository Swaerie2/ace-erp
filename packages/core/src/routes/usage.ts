// How many Google lookups were asked for this month, and the cap that stops a runaway bill.

import type { Db } from "../db";
import { todaySA } from "../quotes/reference";

export type UsageKind = "GEOCODE" | "ROUTE_PAIRS";

/** The South African calendar month, like "2099-06". */
/**
 * "Now" for a press: a fixed time (tests) or a clock that is read each time it is needed. Position times are
 * read at the moment of writing, so a press that began earlier can never stamp a position with a time before
 * a fetch that did not read it.
 */
export type Clock = Date | (() => Date);
export const readClock = (clock?: Clock): Date =>
  typeof clock === "function" ? clock() : (clock ?? new Date());

export const monthKey = (now: Date): string => todaySA(now).slice(0, 7);

/**
 * Adds `amount` to this month's count for `kind` only if the total stays within `cap`, in one statement, so
 * two requests at once cannot both pass. True when it was reserved. A request is counted when it is asked
 * for, even if the service then fails, so a failing loop cannot run past the cap. No role check: callers have
 * checked the role.
 */
export async function reserveLookups(
  store: Pick<Db, "$queryRaw">,
  kind: UsageKind,
  amount: number,
  cap: number,
  now: Date = new Date(),
): Promise<boolean> {
  if (!Number.isInteger(amount) || amount < 1 || amount > cap) return false;
  const rows = await store.$queryRaw<{ count: number }[]>`
    INSERT INTO "maps_usage" ("month", "kind", "count")
    VALUES (${monthKey(now)}, ${kind}::"MapsUsageKind", ${amount}::int)
    ON CONFLICT ("month", "kind")
    DO UPDATE SET "count" = "maps_usage"."count" + ${amount}::int
    WHERE "maps_usage"."count" + ${amount}::int <= ${cap}::int
    RETURNING "count"`;
  return rows.length === 1;
}

/** This month's counts, for the settings page. No role check: callers have checked the role. */
export async function getUsage(
  store: Pick<Db, "mapsUsage">,
  now: Date = new Date(),
): Promise<{ geocode: number; routePairs: number }> {
  const rows = await store.mapsUsage.findMany({
    where: { month: monthKey(now) },
    select: { kind: true, count: true },
  });
  const count = (kind: UsageKind) => rows.find((r) => r.kind === kind)?.count ?? 0;
  return { geocode: count("GEOCODE"), routePairs: count("ROUTE_PAIRS") };
}
