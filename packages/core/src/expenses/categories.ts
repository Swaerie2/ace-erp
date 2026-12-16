import { assertRole, DomainError, MANAGEMENT, OWNER_ONLY, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { EXPENSE_MESSAGES as E } from "./labels";
import {
  categorySchema,
  categoryUpdateSchema,
  parseOrRefuse,
  type CategoryInput,
  type CategoryUpdateInput,
} from "./schemas";
import { lockExpenses, logExpenseEvent, type ExpenseStore } from "./store";

export type ExpenseCategoryView = {
  id: string;
  name: string;
  slipRequired: boolean;
  asksLitres: boolean;
  active: boolean;
  sortOrder: number;
};

/** What the expense rules need to know about a category. */
export type CategoryRules = {
  id: string;
  active: boolean;
  slipRequired: boolean;
  asksLitres: boolean;
};

const SELECT = {
  id: true,
  name: true,
  slipRequired: true,
  asksLitres: true,
  active: true,
  sortOrder: true,
} as const;

const ORDER: Prisma.ExpenseCategoryOrderByWithRelationInput[] = [
  { sortOrder: "asc" },
  { name: "asc" },
  { id: "asc" },
];

/**
 * The category for a new or changed entry or monthly expense. It must exist, and be switched on unless it is
 * `keep` (the one the entry already has). Internal: callers check the role first.
 */
export async function categoryForUse(
  store: Pick<ExpenseStore, "expenseCategory">,
  categoryId: string,
  keep: string | null = null,
): Promise<CategoryRules> {
  const row = await store.expenseCategory.findUnique({
    where: { id: categoryId },
    select: { id: true, active: true, slipRequired: true, asksLitres: true },
  });
  if (!row) throw new DomainError(E.categoryNotFound);
  if (!row.active && row.id !== keep) throw new DomainError(E.categoryOff);
  return row;
}

/** The switched on categories, in order, for the add and edit forms. Owner and manager. */
export async function listActiveExpenseCategories(
  store: Pick<ExpenseStore, "expenseCategory">,
  actor: Actor,
): Promise<ExpenseCategoryView[]> {
  assertRole(actor, MANAGEMENT);
  return store.expenseCategory.findMany({
    where: { active: true },
    orderBy: ORDER,
    select: SELECT,
  });
}

/** Every category, switched on ones first. Owner only. */
export async function listAllExpenseCategories(
  store: Pick<ExpenseStore, "expenseCategory">,
  actor: Actor,
): Promise<ExpenseCategoryView[]> {
  assertRole(actor, OWNER_ONLY);
  return store.expenseCategory.findMany({
    orderBy: [{ active: "desc" }, ...ORDER],
    select: SELECT,
  });
}

/** True when a switched on category other than `exceptId` has this name (ignoring case). */
async function nameTaken(
  store: Pick<ExpenseStore, "expenseCategory">,
  name: string,
  exceptId: string | null,
): Promise<boolean> {
  const found = await store.expenseCategory.findFirst({
    where: {
      active: true,
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  return found !== null;
}

/** Adds a switched on category at the end of the list. Owner only. */
export async function createExpenseCategory(
  store: ExpenseStore,
  actor: Actor,
  input: CategoryInput,
): Promise<{ id: string }> {
  assertRole(actor, OWNER_ONLY);
  const data = parseOrRefuse(categorySchema, input);
  await lockExpenses(store);
  if (await nameTaken(store, data.name, null)) throw new DomainError(E.categoryNameTaken);
  const last = await store.expenseCategory.aggregate({ _max: { sortOrder: true } });
  const row = await store.expenseCategory.create({
    data: { ...data, sortOrder: (last._max.sortOrder ?? 0) + 1 },
    select: { id: true },
  });
  await logExpenseEvent(store, actor, "expense_category.created", "expense_category", row.id, {
    after: { slipRequired: data.slipRequired, asksLitres: data.asksLitres },
  });
  return row;
}

/** Renames, ticks or switches a category on or off. Logs the changed field names. Owner only. */
export async function updateExpenseCategory(
  store: ExpenseStore,
  actor: Actor,
  input: CategoryUpdateInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const data = parseOrRefuse(categoryUpdateSchema, input);
  await lockExpenses(store);
  const row = await store.expenseCategory.findUnique({
    where: { id: data.categoryId },
    select: SELECT,
  });
  if (!row) throw new DomainError(E.categoryNotFound);
  if (data.active && (await nameTaken(store, data.name, row.id))) {
    throw new DomainError(E.categoryNameTaken);
  }
  const next = {
    name: data.name,
    slipRequired: data.slipRequired,
    asksLitres: data.asksLitres,
    active: data.active,
  };
  const fields = (Object.keys(next) as (keyof typeof next)[]).filter(
    (key) => next[key] !== row[key],
  );
  if (fields.length === 0) return;
  await store.expenseCategory.update({ where: { id: row.id }, data: next, select: { id: true } });
  await logExpenseEvent(store, actor, "expense_category.changed", "expense_category", row.id, {
    after: { fields },
  });
}
