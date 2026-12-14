// How long a team usually spends at a property: the middle of the last five finished visits.

import { assertRole, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";

export const ON_SITE_SAMPLES = 5;
export const ON_SITE_MIN_SAMPLES = 2;
export const ON_SITE_MIN = 10;
export const ON_SITE_MAX = 480;

/**
 * Minutes on site from the durations of finished visits, newest first. Fewer than two usable durations gives
 * `fallback`. Otherwise the middle of the newest five, kept between 10 minutes and 8 hours.
 */
export function onSiteMinutes(samples: readonly number[], fallback: number): number {
  const usable = samples
    .slice(0, ON_SITE_SAMPLES)
    .filter((minutes) => Number.isFinite(minutes) && minutes > 0);
  if (usable.length < ON_SITE_MIN_SAMPLES) return fallback;
  const sorted = [...usable].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.min(ON_SITE_MAX, Math.max(ON_SITE_MIN, Math.round(median)));
}

/**
 * Owner or manager: for every property with at least two finished visits (arrived and completed), the learned
 * minutes on site. A property that is not in the map uses the default from the route settings.
 */
export async function learnedOnSiteMinutes(
  store: Pick<Db, "$queryRaw">,
  actor: Actor,
): Promise<Map<string, number>> {
  assertRole(actor, MANAGEMENT);
  return readLearnedOnSite(store);
}

/** The same without a role check: the day planner and the team's own phone read it. Not in the barrel. */
export async function readLearnedOnSite(
  store: Pick<Db, "$queryRaw">,
): Promise<Map<string, number>> {
  const rows = await store.$queryRaw<{ propertyId: string; minutes: number }[]>`
    SELECT "propertyId", "minutes"::float8 AS "minutes"
    FROM (
      SELECT "propertyId",
             EXTRACT(EPOCH FROM ("completedAt" - "arrivedAt")) / 60.0 AS "minutes",
             ROW_NUMBER() OVER (PARTITION BY "propertyId" ORDER BY "completedAt" DESC) AS "rn"
      FROM "visits"
      WHERE "status" = 'COMPLETED'
        AND "arrivedAt" IS NOT NULL
        AND "completedAt" IS NOT NULL
        AND "completedAt" > "arrivedAt"
    ) AS "finished"
    WHERE "rn" <= ${ON_SITE_SAMPLES}
    ORDER BY "propertyId", "rn"`;
  const byProperty = new Map<string, number[]>();
  for (const row of rows) {
    const list = byProperty.get(row.propertyId) ?? [];
    list.push(Number(row.minutes));
    byProperty.set(row.propertyId, list);
  }
  const learned = new Map<string, number>();
  for (const [propertyId, samples] of byProperty) {
    if (samples.length >= ON_SITE_MIN_SAMPLES) learned.set(propertyId, onSiteMinutes(samples, 0));
  }
  return learned;
}
