import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { fromDateString, todaySA, toDateString } from "../quotes/reference";
import { COMMISSION_MESSAGES as C, type CommissionStatus } from "./labels";
import { monthFor } from "./months";
import { markPaidSchema, reopenSchema, type MarkPaidInput, type ReopenInput } from "./schemas";
import { commissionApproveBlocker, loadCommissionStatement } from "./statement";
import { lockCommission, logCommissionEvent, type CommissionStore } from "./store";

/** Only an approved statement can be paid or reopened; say plainly why another state cannot. */
function mustBeApproved(status: CommissionStatus): void {
  if (status === "PAID") throw new DomainError(C.statementPaid);
  if (status === "DRAFT") throw new DomainError(C.statementNotApproved);
}

/**
 * Freezes a draft statement: sets the status to APPROVED, then writes one line per item. The commission lock
 * is held, so two approvals (or an approval and a reopen) can never overlap. Months go in order: an earlier
 * month still in draft must be approved first. Owner only.
 */
export async function approveStatement(
  store: CommissionStore,
  actor: Actor,
  statementId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  await lockCommission(store);
  const view = await loadCommissionStatement(store, statementId);
  if (!view) throw new DomainError(C.statementNotFound);
  if (view.status === "PAID") throw new DomainError(C.statementPaid);
  if (view.status !== "DRAFT") throw new DomainError(C.statementNotDraft);
  const blocked = commissionApproveBlocker(view, todaySA(now));
  if (blocked !== null) throw new DomainError(blocked);
  const earlierDrafts = await store.commissionStatement.count({
    where: {
      staffUserId: view.staffUserId,
      status: "DRAFT",
      month: { lt: fromDateString(view.month) },
    },
  });
  if (earlierDrafts > 0) throw new DomainError(C.earlierDraft);
  await store.commissionStatement.update({
    where: { id: statementId },
    data: { status: "APPROVED", approvedAt: now, approvedById: actor.id },
    select: { id: true },
  });
  if (view.items.length > 0) {
    await store.commissionLine.createMany({
      data: view.items.map((item) => ({
        statementId,
        rule: item.rule,
        paymentAllocationId: item.allocationId,
        reversesLineId: item.reversesLineId,
        customerId: item.customerId,
        invoiceId: item.invoiceId,
        receivedOn: fromDateString(item.receivedOn),
        allocatedCents: item.allocatedCents,
        baseCents: item.baseCents,
        rateBps: item.rateBps,
        commissionCents: item.commissionCents,
      })),
    });
  }
  await logCommissionEvent(
    store,
    actor,
    "commission.statement_approved",
    "commission_statement",
    statementId,
    {
      month: view.month,
      lines: view.items.length,
    },
  );
}

/** Marks an approved statement as paid on a date (not before the month ends, not in the future). Owner only. */
export async function markStatementPaid(
  store: CommissionStore,
  actor: Actor,
  input: MarkPaidInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = markPaidSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { statementId, paidOn } = parsed.data;
  await lockCommission(store);
  const statement = await store.commissionStatement.findUnique({
    where: { id: statementId },
    select: { status: true, month: true },
  });
  if (!statement) throw new DomainError(C.statementNotFound);
  mustBeApproved(statement.status);
  if (paidOn < monthFor(toDateString(statement.month)).end || paidOn > todaySA(now)) {
    throw new DomainError(C.badPayDate);
  }
  await store.commissionStatement.update({
    where: { id: statementId },
    data: { status: "PAID", paidOn: fromDateString(paidOn), paidById: actor.id },
    select: { id: true },
  });
  await logCommissionEvent(
    store,
    actor,
    "commission.statement_paid",
    "commission_statement",
    statementId,
    {
      paidOn,
    },
  );
}

/**
 * Takes an approved (not yet paid) statement back to a draft: the frozen lines are deleted and the reason is
 * logged. Refused while a later month of the same person is approved or paid. Owner only.
 */
export async function reopenStatement(
  store: CommissionStore,
  actor: Actor,
  input: ReopenInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = reopenSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { statementId, reason } = parsed.data;
  await lockCommission(store);
  const statement = await store.commissionStatement.findUnique({
    where: { id: statementId },
    select: { status: true, staffUserId: true, month: true },
  });
  if (!statement) throw new DomainError(C.statementNotFound);
  mustBeApproved(statement.status);
  const later = await store.commissionStatement.count({
    where: {
      staffUserId: statement.staffUserId,
      month: { gt: statement.month },
      status: { in: ["APPROVED", "PAID"] },
    },
  });
  if (later > 0) throw new DomainError(C.laterStatement);
  await store.commissionStatement.update({
    where: { id: statementId },
    data: { status: "DRAFT", approvedAt: null, approvedById: null },
    select: { id: true },
  });
  await store.commissionLine.deleteMany({ where: { statementId } });
  await logCommissionEvent(
    store,
    actor,
    "commission.statement_reopened",
    "commission_statement",
    statementId,
    {
      reason,
    },
  );
}
