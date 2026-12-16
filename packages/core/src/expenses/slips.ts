import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { cleanJpeg } from "../jobs/jpeg";
import type { PhotoStorage } from "../jobs/storage";
import { todaySA } from "../quotes/reference";
import { SLIP_MAX_BYTES } from "./config";
import { mayOpenExpense, type ExpenseDeps } from "./expenses";
import { EXPENSE_MESSAGES as E } from "./labels";
import { expenseSlipKey, isExpenseSlipKey, removeSlipQuietly } from "./storage";
import { lockExpenseRow, logExpenseEvent, type ExpenseStore } from "./store";

const OPEN_SELECT = { loggedById: true, createdAt: true, voidedAt: true, slipKey: true } as const;

/**
 * Adds a slip photo to an entry, or replaces its slip. The owner: any entry that is not voided. The manager:
 * his own entry on the day he logged it. The old file is kept (5 year record); the row points at the new one.
 * Steps: check the photo; check the entry; store the new file; one transaction that checks again and writes.
 */
export async function setExpenseSlip(
  deps: ExpenseDeps,
  actor: Actor,
  input: { expenseId: string; photo: Uint8Array },
): Promise<{ replaced: boolean }> {
  assertRole(actor, MANAGEMENT);
  const { expenseId } = input;
  if (!z.uuid().safeParse(expenseId).success) throw new DomainError(E.expenseNotFound);
  const photo = cleanJpeg(input.photo, SLIP_MAX_BYTES).bytes;
  const now = deps.now?.() ?? new Date();
  const today = todaySA(now);
  const check = (row: { loggedById: string; createdAt: Date; voidedAt: Date | null } | null) => {
    if (!row || !mayOpenExpense(actor, row, today)) throw new DomainError(E.expenseNotFound);
    if (row.voidedAt !== null) throw new DomainError(E.voided);
  };
  check(
    await deps.runTx((tx) =>
      tx.expense.findUnique({ where: { id: expenseId }, select: OPEN_SELECT }),
    ),
  );

  const key = expenseSlipKey(expenseId, randomUUID());
  try {
    await deps.storage.put(key, photo, "image/jpeg");
  } catch {
    throw new DomainError(E.slipNotSaved);
  }
  try {
    return await deps.runTx(async (tx) => {
      await lockExpenseRow(tx, expenseId);
      const row = await tx.expense.findUnique({ where: { id: expenseId }, select: OPEN_SELECT });
      check(row);
      const replaced = row?.slipKey != null;
      await tx.expense.update({
        where: { id: expenseId },
        data: { slipKey: key, slipAddedAt: now },
        select: { id: true },
      });
      await logExpenseEvent(
        tx,
        actor,
        replaced ? "expense.slip_replaced" : "expense.slip_added",
        "expense",
        expenseId,
      );
      return { replaced };
    });
  } catch (error) {
    await removeSlipQuietly(deps.storage, key);
    throw error;
  }
}

/**
 * The slip photo of an entry, for whoever may open the entry (the owner any; the manager his own on the day).
 * Null for anything that cannot be shown: not an id, no such entry, not allowed, no slip, file missing.
 */
export async function readExpenseSlip(
  store: Pick<ExpenseStore, "expense">,
  storage: PhotoStorage,
  actor: Actor,
  expenseId: string,
  now: Date = new Date(),
): Promise<Uint8Array | null> {
  assertRole(actor, MANAGEMENT);
  if (!z.uuid().safeParse(expenseId).success) return null;
  const row = await store.expense.findUnique({ where: { id: expenseId }, select: OPEN_SELECT });
  if (!row || !mayOpenExpense(actor, row, todaySA(now))) return null;
  if (row.slipKey === null || !isExpenseSlipKey(row.slipKey)) return null;
  return storage.get(row.slipKey);
}
