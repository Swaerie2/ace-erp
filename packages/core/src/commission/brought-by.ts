import { z } from "zod";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { lockCustomer } from "../customers/store";
import type { Db } from "../db";
import { COMMISSION_MESSAGES as C } from "./labels";
import { setBroughtBySchema, type SetBroughtByInput } from "./schemas";
import { lockCommission, logCommissionEvent, type CommissionStore } from "./store";

/** Who brought this customer in: a staff id, or null for the owner. Owner only. */
export async function getBroughtBy(
  store: Pick<Db, "customer">,
  actor: Actor,
  customerId: string,
): Promise<string | null> {
  assertRole(actor, OWNER_ONLY);
  if (!z.uuid().safeParse(customerId).success) throw new DomainError(C.customerNotFound);
  const row = await store.customer.findUnique({
    where: { id: customerId },
    select: { broughtById: true },
  });
  if (!row) throw new DomainError(C.customerNotFound);
  return row.broughtById;
}

/**
 * Sets who brought a customer in (null = the owner). Owner only. It decides who earns commission on every
 * payment of that customer since the commission start date that is not yet on an approved or paid statement
 * (also payments that earned nothing before). After approval it only affects later statements. The audit line uses the entity type "commission_link", which the customer's
 * activity tab never shows, so the manager cannot see it.
 */
export async function setBroughtBy(
  store: CommissionStore,
  actor: Actor,
  input: SetBroughtByInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = setBroughtBySchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { customerId, staffUserId } = parsed.data;
  await lockCommission(store);
  await lockCustomer(store, customerId);
  if (staffUserId !== null) {
    const staff = await store.staffUser.findUnique({
      where: { id: staffUserId },
      select: { role: true, active: true },
    });
    if (!staff || staff.role !== "MANAGER" || !staff.active) throw new DomainError(C.notManager);
  }
  const before = await store.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { broughtById: true },
  });
  if (before.broughtById === staffUserId) return;
  await store.customer.update({
    where: { id: customerId },
    data: { broughtById: staffUserId },
    select: { id: true },
  });
  await logCommissionEvent(
    store,
    actor,
    "commission.brought_by_changed",
    "commission_link",
    customerId,
    { from: before.broughtById, to: staffUserId },
  );
}
