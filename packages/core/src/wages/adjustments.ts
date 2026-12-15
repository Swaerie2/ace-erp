import { z } from "zod";
import { lockPeriod } from "../attendance/period-lock";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { toDateString } from "../quotes/reference";
import { WAGES_MESSAGES as W } from "./labels";
import { adjustmentSchema, type AdjustmentInput } from "./schemas";
import { logWagesEvent, type WagesStore } from "./store";

/** The sheet's period start (never changes), then the period lock, then the sheet's status. */
async function lockedDraft(store: WagesStore, sheetId: string): Promise<void> {
  const head = await store.paySheet.findUnique({
    where: { id: sheetId },
    select: { periodStart: true },
  });
  if (!head) throw new DomainError(W.sheetNotFound);
  await lockPeriod(store, toDateString(head.periodStart));
  const sheet = await store.paySheet.findUnique({
    where: { id: sheetId },
    select: { status: true },
  });
  if (!sheet) throw new DomainError(W.sheetNotFound);
  if (sheet.status !== "DRAFT") throw new DomainError(W.sheetNotDraft);
}

/** Adds a bonus, paid time off, cash advance, loan repayment or fine to a draft sheet. Owner only. */
export async function addAdjustment(
  store: WagesStore,
  actor: Actor,
  input: AdjustmentInput,
): Promise<{ id: string }> {
  assertRole(actor, OWNER_ONLY);
  const parsed = adjustmentSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  await lockedDraft(store, data.sheetId);
  const member = await store.teamMember.findUnique({
    where: { id: data.memberId },
    select: { id: true },
  });
  if (!member) throw new DomainError(W.workerNotFound);
  const row = await store.payAdjustment.create({
    data: {
      sheetId: data.sheetId,
      memberId: data.memberId,
      kind: data.kind,
      amountCents: data.amountCents,
      note: data.note,
      createdById: actor.id,
    },
    select: { id: true },
  });
  await logWagesEvent(store, actor, "wages.adjustment_added", "pay_sheet", data.sheetId, {
    adjustmentId: row.id,
    memberId: data.memberId,
    kind: data.kind,
  });
  return { id: row.id };
}

/** Removes a line from a draft sheet. Owner only. */
export async function removeAdjustment(
  store: WagesStore,
  actor: Actor,
  adjustmentId: string,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  if (!z.uuid().safeParse(adjustmentId).success) throw new DomainError(W.adjustmentNotFound);
  const row = await store.payAdjustment.findUnique({
    where: { id: adjustmentId },
    select: { sheetId: true, memberId: true, kind: true },
  });
  if (!row) throw new DomainError(W.adjustmentNotFound);
  await lockedDraft(store, row.sheetId);
  await store.payAdjustment.delete({ where: { id: adjustmentId }, select: { id: true } });
  await logWagesEvent(store, actor, "wages.adjustment_removed", "pay_sheet", row.sheetId, {
    adjustmentId,
    memberId: row.memberId,
    kind: row.kind,
  });
}
