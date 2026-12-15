import { z } from "zod";
import { lockMember } from "../attendance/store";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { fromDateString, toDateString } from "../quotes/reference";
import { WAGES_MESSAGES as W } from "./labels";
import { setRateSchema, type SetRateInput } from "./schemas";
import { logWagesEvent, type WagesStore } from "./store";

export type RateRow = { id: string; effectiveFrom: string; dayRateCents: number };

/** Every worker's day rates, newest first. Owner only. */
export async function listRatesByWorker(
  store: Pick<WagesStore, "workerRate">,
  actor: Actor,
): Promise<Record<string, RateRow[]>> {
  assertRole(actor, OWNER_ONLY);
  const rows = await store.workerRate.findMany({
    orderBy: [{ effectiveFrom: "desc" }, { id: "asc" }],
    select: { id: true, memberId: true, effectiveFrom: true, dayRateCents: true },
  });
  const byWorker: Record<string, RateRow[]> = {};
  for (const row of rows) {
    (byWorker[row.memberId] ??= []).push({
      id: row.id,
      effectiveFrom: toDateString(row.effectiveFrom),
      dayRateCents: row.dayRateCents,
    });
  }
  return byWorker;
}

/** Sets a worker's day rate from a date. The same date again replaces the rate. Owner only. */
export async function setDayRate(
  store: WagesStore,
  actor: Actor,
  input: SetRateInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = setRateSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  await lockMember(store, data.memberId);
  const member = await store.teamMember.findUnique({
    where: { id: data.memberId },
    select: { archivedAt: true },
  });
  if (!member || member.archivedAt !== null) throw new DomainError(W.workerNotFound);
  const effectiveFrom = fromDateString(data.effectiveFrom);
  const rate = await store.workerRate.upsert({
    where: { memberId_effectiveFrom: { memberId: data.memberId, effectiveFrom } },
    create: {
      memberId: data.memberId,
      effectiveFrom,
      dayRateCents: data.dayRateCents,
      createdById: actor.id,
    },
    update: { dayRateCents: data.dayRateCents },
    select: { id: true },
  });
  await logWagesEvent(store, actor, "wages.rate_set", "worker_rate", rate.id, {
    memberId: data.memberId,
    effectiveFrom: data.effectiveFrom,
  });
}

/** Removes one rate row. Approved sheets keep their own frozen figures. Owner only. */
export async function removeDayRate(
  store: WagesStore,
  actor: Actor,
  rateId: string,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  if (!z.uuid().safeParse(rateId).success) throw new DomainError(W.rateNotFound);
  const rate = await store.workerRate.findUnique({
    where: { id: rateId },
    select: { memberId: true, effectiveFrom: true },
  });
  if (!rate) throw new DomainError(W.rateNotFound);
  await lockMember(store, rate.memberId);
  await store.workerRate.delete({ where: { id: rateId }, select: { id: true } });
  await logWagesEvent(store, actor, "wages.rate_removed", "worker_rate", rateId, {
    memberId: rate.memberId,
    effectiveFrom: toDateString(rate.effectiveFrom),
  });
}
