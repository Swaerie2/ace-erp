// Made-up rows for the expense tests, written inside the test's rolled-back transaction.

import { randomUUID } from "node:crypto";
import type { Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";

export { tinyJpeg } from "../attendance/test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on 10 March 2099 in South Africa: the "now" of every expense test. */
export const FIXED_NOW = new Date("2099-03-10T08:00:00.000Z");
export const TODAY = "2099-03-10";

/** A made-up staff member with a real staff row (expenses point at the person who logged them). */
export async function makeStaffActor(
  tx: Tx,
  role: "OWNER" | "MANAGER" | "CREW" = "MANAGER",
): Promise<Actor> {
  const id = randomUUID();
  await tx.staffUser.create({
    data: {
      id,
      email: `zz.${id.slice(0, 8)}@example.com`,
      name: `ZZ E2E ${role} ${id.slice(0, 6)}`,
      role,
    },
    select: { id: true },
  });
  return { id, role };
}

/** A switched on category with a made-up name (no slip, no litres unless told). */
export async function makeCategory(
  tx: Tx,
  over: Partial<Prisma.ExpenseCategoryUncheckedCreateInput> = {},
): Promise<{ id: string; name: string }> {
  const name = over.name ?? `ZZ E2E Cat ${randomUUID().slice(0, 8)}`;
  return tx.expenseCategory.create({
    data: { sortOrder: 100, ...over, name },
    select: { id: true, name: true },
  });
}

/** An expense row written straight to the table (R500 cash on 10 March 2099, logged at 09:00 that day). */
export async function makeExpenseRow(
  tx: Tx,
  input: { categoryId: string; loggedById: string } & Partial<Prisma.ExpenseUncheckedCreateInput>,
): Promise<{ id: string }> {
  return tx.expense.create({
    data: {
      amountCents: 50000,
      spentOn: fromDateString("2099-03-10"),
      supplier: "ZZ E2E Supplier",
      paidWith: "CASH",
      createdAt: new Date("2099-03-10T07:00:00.000Z"),
      ...input,
    },
    select: { id: true },
  });
}

/** A monthly expense row written straight to the table (R850 by EFT on the 1st, from January 2099). */
export async function makeMonthlyRow(
  tx: Tx,
  input: {
    categoryId: string;
    createdById: string;
  } & Partial<Prisma.MonthlyExpenseUncheckedCreateInput>,
): Promise<{ id: string }> {
  return tx.monthlyExpense.create({
    data: {
      name: "ZZ E2E Monthly",
      supplier: "ZZ E2E Insurer",
      amountCents: 85000,
      paidWith: "EFT",
      dayOfMonth: 1,
      startsMonth: fromDateString("2099-01-01"),
      ...input,
    },
    select: { id: true },
  });
}
