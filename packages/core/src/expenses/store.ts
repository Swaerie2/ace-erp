import { recordAudit, staffParty } from "../audit";
import type { Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";

/** What the expense functions need. Works with the normal connection or a transaction. */
export type ExpenseStore = Pick<
  Db,
  "expense" | "expenseCategory" | "monthlyExpense" | "staffUser" | "auditLog" | "$executeRaw"
>;

/**
 * Monthly generation, monthly expense changes and category changes take turns (advisory lock, ends with the
 * transaction; salt 12, one key for all of it). Salts 6 to 11 are taken. Order: this lock first, then at most
 * one expense row; never the reverse, so it cannot deadlock.
 */
export async function lockExpenses(store: Pick<Db, "$executeRaw">): Promise<void> {
  await store.$executeRaw`select pg_advisory_xact_lock(hashtextextended('expenses', 12))`;
}

/** Holds one expense row until the transaction ends, so two changes to it take turns. */
export async function lockExpenseRow(
  store: Pick<Db, "$executeRaw">,
  expenseId: string,
): Promise<void> {
  await store.$executeRaw`select 1 from "expenses" where "id" = ${expenseId}::uuid for update`;
}

/**
 * An audit line about an expense, a monthly expense or a category: ids, dates, amounts, fixed words and field
 * names. Never the text of a note.
 */
export async function logExpenseEvent(
  store: Pick<Db, "auditLog">,
  actor: Actor,
  action: string,
  entityType: "expense" | "expense_monthly" | "expense_category",
  entityId: string,
  data: { before?: Prisma.InputJsonObject; after?: Prisma.InputJsonObject } = {},
): Promise<void> {
  const party = staffParty(actor);
  await recordAudit(store, {
    actorType: party.actorType,
    ...(party.actorId ? { actorId: party.actorId } : {}),
    action,
    entityType,
    entityId,
    ...(data.before !== undefined ? { before: data.before } : {}),
    ...(data.after !== undefined ? { after: data.after } : {}),
    ...(party.ip ? { ip: party.ip } : {}),
    ...(party.userAgent ? { userAgent: party.userAgent } : {}),
  });
}
