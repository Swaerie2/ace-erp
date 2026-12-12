// Staff can say two properties are walkable from one to the other (even when far) or never walkable (even
// when close). No override means the distance rule decides. One row per pair; the smaller id is A.

import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { JOB_MESSAGES, logJobEvent } from "../jobs/store";
import { ROUTE_MESSAGES } from "./labels";
import { ACTIVE_PLACE } from "./locations";

/** The two ids with the smaller first (ids are compared as lower case text, which matches the database). */
export function orderIds(a: string, b: string): [string, string] {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? [x, y] : [y, x];
}

/** "smaller:larger", the same whichever way round the two are given. */
export function walkKey(a: string, b: string): string {
  const [low, high] = orderIds(a, b);
  return `${low}:${high}`;
}

/** Every override as pair key to walkable. No role check: not in the barrel. */
export async function readWalkOverrides(
  store: Pick<Db, "walkOverride">,
): Promise<Map<string, boolean>> {
  const rows = await store.walkOverride.findMany({
    select: { propertyAId: true, propertyBId: true, walkable: true },
  });
  return new Map(rows.map((r) => [walkKey(r.propertyAId, r.propertyBId), r.walkable]));
}

const idSchema = z.uuid();

/**
 * Owner or manager: `true` = walkable, `false` = never walkable, `null` = back to automatic (removes the row).
 * A save that changes nothing writes nothing.
 */
export async function setWalkOverride(
  store: Pick<Db, "walkOverride" | "property" | "auditLog">,
  actor: Actor,
  a: string,
  b: string,
  walkable: boolean | null,
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  if (!idSchema.safeParse(a).success || !idSchema.safeParse(b).success) {
    throw new DomainError(JOB_MESSAGES.propertyNotFound);
  }
  if (a.toLowerCase() === b.toLowerCase()) throw new DomainError(ROUTE_MESSAGES.samePlace);
  const [low, high] = orderIds(a, b);
  const active = await store.property.count({
    where: { ...ACTIVE_PLACE, id: { in: [low, high] } },
  });
  if (active !== 2) throw new DomainError(JOB_MESSAGES.propertyNotFound);

  const existing = await store.walkOverride.findUnique({
    where: { propertyAId_propertyBId: { propertyAId: low, propertyBId: high } },
    select: { walkable: true },
  });
  if ((existing?.walkable ?? null) === walkable) return;
  if (walkable === null) {
    await store.walkOverride.deleteMany({ where: { propertyAId: low, propertyBId: high } });
  } else {
    await store.walkOverride.upsert({
      where: { propertyAId_propertyBId: { propertyAId: low, propertyBId: high } },
      create: { propertyAId: low, propertyBId: high, walkable, updatedById: actor.id },
      update: { walkable, updatedById: actor.id },
      select: { propertyAId: true },
    });
  }
  await logJobEvent(store, actor, "route.walk_override_set", "walk_override", `${low}:${high}`, {
    walkable: walkable === null ? "automatic" : walkable ? "walkable" : "never",
  });
}

export type WalkOverrideRow = {
  propertyAId: string;
  propertyBId: string;
  aName: string;
  bName: string;
  walkable: boolean;
};

/** Owner or manager: the overrides with a name for each property ("Customer, property label"). */
export async function listWalkOverrides(
  store: Pick<Db, "walkOverride">,
  actor: Actor,
): Promise<WalkOverrideRow[]> {
  assertRole(actor, MANAGEMENT);
  const select = { label: true, customer: { select: { displayName: true } } } as const;
  const rows = await store.walkOverride.findMany({
    orderBy: { updatedAt: "desc" },
    select: {
      propertyAId: true,
      propertyBId: true,
      walkable: true,
      propertyA: { select },
      propertyB: { select },
    },
  });
  const name = (p: { label: string; customer: { displayName: string } }) =>
    `${p.customer.displayName}, ${p.label}`;
  return rows.map((r) => ({
    propertyAId: r.propertyAId,
    propertyBId: r.propertyBId,
    aName: name(r.propertyA),
    bName: name(r.propertyB),
    walkable: r.walkable,
  }));
}
