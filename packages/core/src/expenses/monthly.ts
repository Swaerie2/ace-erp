import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { formatMonthLabel } from "../invoices/dates";
import { fromDateString, todaySA, toDateString } from "../quotes/reference";
import { categoryForUse } from "./categories";
import { EXPENSE_MESSAGES as E, PAID_WITH_WORDS, type PaidWith } from "./labels";
import { chargeDate, dueMonths, startMonthAllowed } from "./months";
import { monthlySchema, parseOrRefuse, type MonthlyInput } from "./schemas";
import { lockExpenses, logExpenseEvent, type ExpenseStore } from "./store";

export type MonthlyExpenseView = {
  id: string;
  name: string;
  supplier: string;
  categoryId: string;
  categoryName: string;
  amountCents: number;
  paidWith: PaidWith;
  paidWithWord: string;
  dayOfMonth: number;
  /** "YYYY-MM". */
  startsMonth: string;
  startsLabel: string;
  endsMonth: string | null;
  endsLabel: string | null;
  active: boolean;
  note: string | null;
  /** How many months were added so far. */
  addedCount: number;
  lastAddedMonth: string | null;
};

const SELECT = {
  id: true,
  name: true,
  supplier: true,
  categoryId: true,
  amountCents: true,
  paidWith: true,
  dayOfMonth: true,
  startsMonth: true,
  endsMonth: true,
  active: true,
  note: true,
  category: { select: { name: true } },
} satisfies Prisma.MonthlyExpenseSelect;
type Template = Prisma.MonthlyExpenseGetPayload<{ select: typeof SELECT }>;

/** A DATE column holding the 1st of a month, as "YYYY-MM". */
const monthText = (value: Date): string => toDateString(value).slice(0, 7);
/** "YYYY-MM" as the DATE of its 1st. */
const monthDate = (month: string): Date => fromDateString(`${month}-01`);

/** How many months a template added, and the latest one. */
async function addedMonths(
  store: Pick<ExpenseStore, "expense">,
  monthlyExpenseId: string,
): Promise<{ count: number; last: string | null }> {
  const found = await store.expense.aggregate({
    where: { monthlyExpenseId },
    _count: { _all: true },
    _max: { forMonth: true },
  });
  return {
    count: found._count._all,
    last: found._max.forMonth ? monthText(found._max.forMonth) : null,
  };
}

async function toView(
  store: Pick<ExpenseStore, "expense">,
  t: Template,
): Promise<MonthlyExpenseView> {
  const added = await addedMonths(store, t.id);
  const startsMonth = monthText(t.startsMonth);
  const endsMonth = t.endsMonth ? monthText(t.endsMonth) : null;
  return {
    id: t.id,
    name: t.name,
    supplier: t.supplier,
    categoryId: t.categoryId,
    categoryName: t.category.name,
    amountCents: t.amountCents,
    paidWith: t.paidWith,
    paidWithWord: PAID_WITH_WORDS[t.paidWith],
    dayOfMonth: t.dayOfMonth,
    startsMonth,
    startsLabel: formatMonthLabel(startsMonth),
    endsMonth,
    endsLabel: endsMonth ? formatMonthLabel(endsMonth) : null,
    active: t.active,
    note: t.note,
    addedCount: added.count,
    lastAddedMonth: added.last,
  };
}

/**
 * Adds the months of one template that are due and have no row yet. Internal: callers check the role and
 * hold the salt 12 lock. Gives how many rows were added.
 */
async function generateFor(
  store: ExpenseStore,
  actor: Actor,
  t: Template,
  now: Date,
): Promise<number> {
  const due = dueMonths(
    {
      startsMonth: monthText(t.startsMonth),
      endsMonth: t.endsMonth ? monthText(t.endsMonth) : null,
      dayOfMonth: t.dayOfMonth,
      active: t.active,
    },
    todaySA(now),
  );
  if (due.length === 0) return 0;
  const existing = await store.expense.findMany({
    where: { monthlyExpenseId: t.id },
    select: { forMonth: true },
  });
  const have = new Set(existing.map((r) => (r.forMonth ? monthText(r.forMonth) : "")));
  let added = 0;
  for (const month of due) {
    if (have.has(month)) continue;
    const id = randomUUID();
    const spentOn = chargeDate(month, t.dayOfMonth);
    await store.expense.create({
      data: {
        id,
        categoryId: t.categoryId,
        amountCents: t.amountCents,
        spentOn: fromDateString(spentOn),
        supplier: t.supplier,
        paidWith: t.paidWith,
        note: t.note,
        source: "MONTHLY",
        monthlyExpenseId: t.id,
        forMonth: monthDate(month),
        loggedById: actor.id,
        createdAt: now,
      },
      select: { id: true },
    });
    await logExpenseEvent(store, actor, "expense.generated", "expense", id, {
      after: {
        monthlyExpenseId: t.id,
        forMonth: month,
        amountCents: t.amountCents,
        spentOn,
      },
    });
    added += 1;
  }
  return added;
}

/** Reads one template or refuses with "not found". */
async function findTemplate(store: ExpenseStore, monthlyExpenseId: string): Promise<Template> {
  if (!z.uuid().safeParse(monthlyExpenseId).success) throw new DomainError(E.monthlyNotFound);
  const t = await store.monthlyExpense.findUnique({
    where: { id: monthlyExpenseId },
    select: SELECT,
  });
  if (!t) throw new DomainError(E.monthlyNotFound);
  return t;
}

/** Every monthly expense, switched on ones first, then by name. Owner only. */
export async function listMonthlyExpenses(
  store: ExpenseStore,
  actor: Actor,
): Promise<MonthlyExpenseView[]> {
  assertRole(actor, OWNER_ONLY);
  const rows = await store.monthlyExpense.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }, { id: "asc" }],
    select: SELECT,
  });
  return Promise.all(rows.map((t) => toView(store, t)));
}

/** One monthly expense. Owner only. */
export async function getMonthlyExpense(
  store: ExpenseStore,
  actor: Actor,
  monthlyExpenseId: string,
): Promise<MonthlyExpenseView> {
  assertRole(actor, OWNER_ONLY);
  return toView(store, await findTemplate(store, monthlyExpenseId));
}

/**
 * Sets up a monthly expense. The first month is within 12 months of this month; the category must be
 * switched on. Nothing is added here: the next owner page view adds what is due. Owner only.
 */
export async function createMonthlyExpense(
  store: ExpenseStore,
  actor: Actor,
  input: MonthlyInput,
  now: Date = new Date(),
): Promise<{ id: string }> {
  assertRole(actor, OWNER_ONLY);
  const data = parseOrRefuse(monthlySchema, input);
  if (!startMonthAllowed(data.startsMonth, todaySA(now))) throw new DomainError(E.startRule);
  await categoryForUse(store, data.categoryId);
  await lockExpenses(store);
  const row = await store.monthlyExpense.create({
    data: {
      name: data.name,
      supplier: data.supplier,
      categoryId: data.categoryId,
      amountCents: data.amount,
      paidWith: data.paidWith,
      dayOfMonth: data.dayOfMonth,
      startsMonth: monthDate(data.startsMonth),
      endsMonth: data.endsMonth ? monthDate(data.endsMonth) : null,
      note: data.note,
      createdById: actor.id,
    },
    select: { id: true },
  });
  await logExpenseEvent(store, actor, "expense_monthly.created", "expense_monthly", row.id, {
    after: {
      categoryId: data.categoryId,
      amountCents: data.amount,
      paidWith: data.paidWith,
      dayOfMonth: data.dayOfMonth,
      startsMonth: data.startsMonth,
      endsMonth: data.endsMonth,
    },
  });
  return row;
}

/**
 * Changes a switched on monthly expense. First adds every month already due with the old values, so the
 * change applies from the next month not yet added. The first month cannot change once a month was added;
 * the last month cannot be before the latest added month. Logs the changed fields with old and new values,
 * except the note (its name only). Owner only.
 */
export async function updateMonthlyExpense(
  store: ExpenseStore,
  actor: Actor,
  input: MonthlyInput & { monthlyExpenseId: string },
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const { monthlyExpenseId, ...boxes } = input;
  const data = parseOrRefuse(monthlySchema, boxes);
  await lockExpenses(store);
  const t = await findTemplate(store, monthlyExpenseId);
  if (!t.active) throw new DomainError(E.monthlyOff);
  await generateFor(store, actor, t, now);
  const added = await addedMonths(store, t.id);
  const startsMonth = monthText(t.startsMonth);
  if (data.startsMonth !== startsMonth) {
    if (added.count > 0) throw new DomainError(E.startLocked);
    if (!startMonthAllowed(data.startsMonth, todaySA(now))) throw new DomainError(E.startRule);
  }
  if (data.endsMonth !== null && added.last !== null && data.endsMonth < added.last) {
    throw new DomainError(E.endBeforeAdded);
  }
  await categoryForUse(store, data.categoryId, t.categoryId);

  const before = {
    name: t.name,
    supplier: t.supplier,
    categoryId: t.categoryId,
    amountCents: t.amountCents,
    paidWith: t.paidWith as string,
    dayOfMonth: t.dayOfMonth,
    startsMonth,
    endsMonth: t.endsMonth ? monthText(t.endsMonth) : null,
    note: t.note,
  };
  const next: typeof before = {
    name: data.name,
    supplier: data.supplier,
    categoryId: data.categoryId,
    amountCents: data.amount,
    paidWith: data.paidWith,
    dayOfMonth: data.dayOfMonth,
    startsMonth: data.startsMonth,
    endsMonth: data.endsMonth,
    note: data.note,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (key) => next[key] !== before[key],
  );
  if (changed.length === 0) return;
  await store.monthlyExpense.update({
    where: { id: t.id },
    data: {
      name: data.name,
      supplier: data.supplier,
      categoryId: data.categoryId,
      amountCents: data.amount,
      paidWith: data.paidWith,
      dayOfMonth: data.dayOfMonth,
      startsMonth: monthDate(data.startsMonth),
      endsMonth: data.endsMonth ? monthDate(data.endsMonth) : null,
      note: data.note,
    },
    select: { id: true },
  });
  const shown = changed.filter((key) => key !== "note");
  const pick = (values: typeof before): Prisma.InputJsonObject =>
    Object.fromEntries(shown.map((key) => [key, values[key]]));
  await logExpenseEvent(store, actor, "expense_monthly.changed", "expense_monthly", t.id, {
    before: pick(before),
    after: { fields: changed, ...pick(next) },
  });
}

/**
 * Switches a monthly expense off for good, after adding every month already due. Its rows stay. Owner only.
 */
export async function switchOffMonthlyExpense(
  store: ExpenseStore,
  actor: Actor,
  monthlyExpenseId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  await lockExpenses(store);
  const t = await findTemplate(store, monthlyExpenseId);
  if (!t.active) throw new DomainError(E.monthlyOff);
  await generateFor(store, actor, t, now);
  await store.monthlyExpense.update({
    where: { id: t.id },
    data: { active: false },
    select: { id: true },
  });
  await logExpenseEvent(store, actor, "expense_monthly.switched_off", "expense_monthly", t.id);
}

/**
 * Adds every month that is due for every switched on monthly expense. Safe to call on every owner page view:
 * a month is never added twice (the lock and the unique key). Owner only.
 */
export async function generateDueMonthlyExpenses(
  store: ExpenseStore,
  actor: Actor,
  now: Date = new Date(),
): Promise<{ added: number }> {
  assertRole(actor, OWNER_ONLY);
  await lockExpenses(store);
  const templates = await store.monthlyExpense.findMany({
    where: { active: true },
    orderBy: { id: "asc" },
    select: SELECT,
  });
  let added = 0;
  for (const t of templates) added += await generateFor(store, actor, t, now);
  return { added };
}
