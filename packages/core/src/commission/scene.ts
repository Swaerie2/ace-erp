// Shared set-up for the commission database tests (made-up data only, dates in 2099).

import { makeBillingCustomer, makePayment, owner } from "../invoices/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { ensureCommissionStatements, loadCommissionStatement } from "./statement";
import { allocationOf, makeManagerUser, setCommission } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** "Today" for every test: 20 May 2099, so January to May 2099 are the months that exist. */
export const NOW = new Date("2099-05-20T10:00:00Z");

/** A made-up commission manager, commission switched on from `startsOn`, and the months opened. */
export async function scene(tx: Tx, over: Parameters<typeof setCommission>[1] = {}) {
  const m = await makeManagerUser(tx);
  await setCommission(tx, { managerId: m.id, ...over });
  await ensureCommissionStatements(tx, owner, NOW);
  return m;
}

export async function statementId(tx: Tx, staffUserId: string, month: string): Promise<string> {
  const row = await tx.commissionStatement.findUniqueOrThrow({
    where: { staffUserId_month: { staffUserId, month: fromDateString(month) } },
    select: { id: true },
  });
  return row.id;
}

export async function view(tx: Tx, staffUserId: string, month: string) {
  const v = await loadCommissionStatement(tx, await statementId(tx, staffUserId, month));
  if (!v) throw new Error("statement not found");
  return v;
}

/** A client, brought in by `broughtById` (null = the owner). */
export async function client(tx: Tx, broughtById: string | null = null) {
  const c = await makeBillingCustomer(tx);
  if (broughtById) {
    await tx.customer.update({
      where: { id: c.customerId },
      data: { broughtById },
      select: { id: true },
    });
  }
  return c;
}

/** A payment fully (or partly) allocated to one invoice. */
export async function pay(
  tx: Tx,
  a: {
    customerId: string;
    invoiceId: string;
    on: string;
    amount: number;
    allocated?: number;
    voided?: boolean;
  },
) {
  const paymentId = await makePayment(tx, {
    payerCustomerId: a.customerId,
    amountCents: a.amount,
    receivedOn: a.on,
    allocations: [{ invoiceId: a.invoiceId, amountCents: a.allocated ?? a.amount }],
    ...(a.voided ? { voided: true } : {}),
  });
  return { paymentId, allocationId: await allocationOf(tx, paymentId, a.invoiceId) };
}
