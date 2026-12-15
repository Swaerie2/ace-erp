import type { Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { logWagesEvent } from "../wages/store";

/** What the commission functions need. Works with the normal connection or a transaction. */
export type CommissionStore = Pick<
  Db,
  | "commissionStatement"
  | "commissionLine"
  | "wagesSettings"
  | "customer"
  | "invoice"
  | "paymentAllocation"
  | "staffUser"
  | "auditLog"
  | "$executeRaw"
>;

/**
 * Commission work takes turns (advisory lock, ends with the transaction; salt 11, one key for all of it).
 * Approve, mark paid, reopen, the settings and "brought in by" take it. Order: the commission lock first, then at
 * most the customer row; never the reverse. Nothing else holds a lock while it waits for this one, so it cannot
 * deadlock.
 */
export async function lockCommission(store: Pick<Db, "$executeRaw">): Promise<void> {
  await store.$executeRaw`select pg_advisory_xact_lock(hashtextextended('commission', 11))`;
}

/** An audit line for commission: ids, dates, counts and fixed words only. Never a name or an amount. */
export async function logCommissionEvent(
  store: Pick<Db, "auditLog">,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string,
  after?: Prisma.InputJsonObject,
): Promise<void> {
  await logWagesEvent(store, actor, action, entityType, entityId, after);
}
