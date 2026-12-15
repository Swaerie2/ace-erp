// Made-up rows for the commission tests, written inside the test's rolled-back transaction.

import { randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { monthFor } from "./months";

type Tx = Prisma.TransactionClient;

/** A made-up staff user (a manager unless told otherwise). */
export async function makeManagerUser(
  tx: Tx,
  role: "MANAGER" | "OWNER" | "CREW" = "MANAGER",
): Promise<{ id: string; name: string }> {
  const id = randomUUID();
  const name = `ZZ E2E ${role} ${id.slice(0, 6)}`;
  await tx.staffUser.create({
    data: { id, email: `zz.${id.slice(0, 8)}@example.com`, name, role },
    select: { id: true },
  });
  return { id, name };
}

/**
 * Turns commission on for a test: names the earner and sets a start date (default 1 January 2099, so no real
 * payment ever counts) and the standard rates unless changed.
 */
export async function setCommission(
  tx: Tx,
  over: Partial<{
    managerId: string | null;
    startsOn: string | null;
    managerMonthlyBps: number;
    ownerFirstInvoiceBps: number;
    onceOffBps: number;
    firstYearMonths: number;
  }> = {},
): Promise<void> {
  const startsOn = over.startsOn === undefined ? "2099-01-01" : over.startsOn;
  await tx.wagesSettings.update({
    where: { id: "singleton" },
    data: {
      commissionManagerId: over.managerId ?? null,
      commissionStartsOn: startsOn === null ? null : fromDateString(startsOn),
      managerMonthlyBps: over.managerMonthlyBps ?? 1500,
      ownerFirstInvoiceBps: over.ownerFirstInvoiceBps ?? 1000,
      onceOffBps: over.onceOffBps ?? 1000,
      firstYearMonths: over.firstYearMonths ?? 12,
    },
    select: { id: true },
  });
}

/** A draft statement row for the month that holds `date` (default March 2099). */
export async function makeStatementRow(
  tx: Tx,
  staffUserId: string,
  date = "2099-03-01",
  over: Partial<Prisma.CommissionStatementUncheckedCreateInput> = {},
): Promise<{ id: string; month: string; end: string; payDate: string }> {
  const m = monthFor(date);
  const row = await tx.commissionStatement.create({
    data: {
      id: randomUUID(),
      staffUserId,
      month: fromDateString(m.start),
      payDate: fromDateString(m.payDate),
      ...over,
    },
    select: { id: true },
  });
  return { id: row.id, month: m.start, end: m.end, payDate: m.payDate };
}

/** A frozen-style line row (the caller makes sure the statement is APPROVED when it is inserted). */
export async function makeLineRow(
  tx: Tx,
  statementId: string,
  customerId: string,
  invoiceId: string,
  over: Partial<Prisma.CommissionLineUncheckedCreateInput> = {},
): Promise<{ id: string }> {
  return tx.commissionLine.create({
    data: {
      statementId,
      rule: "ONCE_OFF",
      paymentAllocationId: randomUUID(),
      customerId,
      invoiceId,
      receivedOn: fromDateString("2099-03-05"),
      allocatedCents: 100000,
      baseCents: 100000,
      rateBps: 1000,
      commissionCents: 10000,
      ...over,
    },
    select: { id: true },
  });
}

/** Approves a draft statement row (status and approver in one statement, as the check requires). */
export async function approveRow(tx: Tx, id: string): Promise<void> {
  await tx.commissionStatement.update({
    where: { id },
    data: { status: "APPROVED", approvedAt: new Date(), approvedById: "ZZ E2E" },
    select: { id: true },
  });
}
