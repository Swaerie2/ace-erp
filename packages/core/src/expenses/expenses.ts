import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, OWNER_ONLY, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { formatMonthLabel } from "../invoices/dates";
import { cleanJpeg } from "../jobs/jpeg";
import type { PhotoStorage } from "../jobs/storage";
import type { TxRunner } from "../portal/access";
import { fromDateString, todaySA, toDateString } from "../quotes/reference";
import { monthDateRange, pickReportMonth, reportMonthChoices } from "../reports/math";
import { categoryForUse, type CategoryRules } from "./categories";
import { SLIP_MAX_BYTES } from "./config";
import {
  EXPENSE_MESSAGES as E,
  EXPENSE_SOURCE_WORDS,
  PAID_WITH,
  PAID_WITH_WORDS,
  type PaidWith,
} from "./labels";
import {
  fixDateProblem,
  formatLitres,
  litresFor,
  loggedOn,
  saDayRange,
  slipProblem,
  spentOnProblem,
} from "./rules";
import {
  expenseFieldsSchema,
  parseOrRefuse,
  voidExpenseSchema,
  type ExpenseFields,
  type ExpenseFieldsInput,
  type VoidExpenseInput,
} from "./schemas";
import { expenseSlipKey, removeSlipQuietly } from "./storage";
import { lockExpenseRow, logExpenseEvent, type ExpenseStore } from "./store";
import { expenseTrailWords } from "./trail";

export type ExpenseDeps = { runTx: TxRunner; storage: PhotoStorage; now?: () => Date };

/** One entry in a list. */
export type ExpenseRow = {
  id: string;
  spentOn: string;
  categoryId: string;
  categoryName: string;
  supplier: string;
  amountCents: number;
  paidWith: PaidWith;
  paidWithWord: string;
  /** "45.5", or null when no litres were recorded. */
  litres: string | null;
  monthly: boolean;
  hasSlip: boolean;
  voided: boolean;
  loggedByName: string;
};

export type ExpenseTrailLine = { at: string; who: string; words: string };

/** One entry with everything its page shows. */
export type ExpenseView = ExpenseRow & {
  slipRequired: boolean;
  asksLitres: boolean;
  litresMilli: number | null;
  note: string | null;
  sourceWord: string;
  monthlyExpenseId: string | null;
  monthlyName: string | null;
  createdAt: string;
  slipAddedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  /** True when this person may change it now (never once voided). */
  canEdit: boolean;
  /** Only the owner voids. */
  canVoid: boolean;
  /** The manager's fix rules apply: the date stays or becomes today. */
  managerFix: boolean;
  trail: ExpenseTrailLine[];
};

export type ExpenseCategoryTotal = {
  categoryId: string;
  name: string;
  totalCents: number;
  count: number;
};

/** The owner's month: the entries shown, their totals (voided rows left out) and the filter choices. */
export type ExpenseList = {
  month: string;
  monthLabel: string;
  monthChoices: { value: string; label: string }[];
  categoryId: string | null;
  paidWith: PaidWith | null;
  rows: ExpenseRow[];
  totalCents: number;
  count: number;
  voidedCount: number;
  byCategory: ExpenseCategoryTotal[];
  categories: { id: string; name: string }[];
};

const ROW_SELECT = {
  id: true,
  categoryId: true,
  spentOn: true,
  supplier: true,
  amountCents: true,
  paidWith: true,
  litresMilli: true,
  source: true,
  slipKey: true,
  voidedAt: true,
  category: { select: { name: true } },
  loggedBy: { select: { name: true } },
} satisfies Prisma.ExpenseSelect;
type RowData = Prisma.ExpenseGetPayload<{ select: typeof ROW_SELECT }>;

const VIEW_SELECT = {
  ...ROW_SELECT,
  note: true,
  slipAddedAt: true,
  monthlyExpenseId: true,
  loggedById: true,
  createdAt: true,
  voidReason: true,
  category: { select: { name: true, slipRequired: true, asksLitres: true } },
  monthlyExpense: { select: { name: true } },
} satisfies Prisma.ExpenseSelect;

const EDIT_SELECT = {
  id: true,
  categoryId: true,
  amountCents: true,
  spentOn: true,
  supplier: true,
  paidWith: true,
  litresMilli: true,
  note: true,
  slipKey: true,
  source: true,
  loggedById: true,
  createdAt: true,
  voidedAt: true,
} satisfies Prisma.ExpenseSelect;

function toRow(r: RowData): ExpenseRow {
  return {
    id: r.id,
    spentOn: toDateString(r.spentOn),
    categoryId: r.categoryId,
    categoryName: r.category.name,
    supplier: r.supplier,
    amountCents: r.amountCents,
    paidWith: r.paidWith,
    paidWithWord: PAID_WITH_WORDS[r.paidWith],
    litres: r.litresMilli === null ? null : formatLitres(r.litresMilli),
    monthly: r.source === "MONTHLY",
    hasSlip: r.slipKey !== null,
    voided: r.voidedAt !== null,
    loggedByName: r.loggedBy.name,
  };
}

/**
 * Who may open an entry: the owner, every entry; the manager, only his own, on the South African day he
 * logged it. Internal: callers check the role first and answer "not found" otherwise.
 */
export function mayOpenExpense(
  actor: Actor,
  row: { loggedById: string; createdAt: Date },
  today: string,
): boolean {
  return actor.role === "OWNER" || (row.loggedById === actor.id && loggedOn(row.createdAt, today));
}

/** The slip and litres rules for an entry in this category. Gives the litres to keep. */
function categoryChecks(
  category: CategoryRules,
  fields: ExpenseFields,
  context: { owner: boolean; hasSlip: boolean; monthly: boolean },
): number | null {
  const slip = slipProblem({
    slipRequired: category.slipRequired,
    hasSlip: context.hasSlip,
    owner: context.owner,
    note: fields.note,
    monthly: context.monthly,
  });
  if (slip) throw new DomainError(slip);
  const litres = litresFor({
    asksLitres: category.asksLitres,
    litresMilli: fields.litres,
    monthly: context.monthly,
  });
  if ("problem" in litres) throw new DomainError(litres.problem);
  return litres.litresMilli;
}

/**
 * Logs an expense, with an optional slip photo. Owner and manager. Steps: check the boxes, the date and the
 * photo; read the category; store the slip; one transaction that writes the row and the audit line. If the
 * row cannot be written the slip is removed again.
 */
export async function createExpense(
  deps: ExpenseDeps,
  actor: Actor,
  input: ExpenseFieldsInput & { photo: Uint8Array | null },
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const owner = actor.role === "OWNER";
  const { photo: rawPhoto, ...boxes } = input;
  const fields = parseOrRefuse(expenseFieldsSchema, boxes);
  const now = deps.now?.() ?? new Date();
  const dateProblem = spentOnProblem(fields.spentOn, todaySA(now), owner);
  if (dateProblem) throw new DomainError(dateProblem);
  const photo = rawPhoto === null ? null : cleanJpeg(rawPhoto, SLIP_MAX_BYTES).bytes;
  const category = await deps.runTx((tx) => categoryForUse(tx, fields.categoryId));
  const litresMilli = categoryChecks(category, fields, {
    owner,
    hasSlip: photo !== null,
    monthly: false,
  });

  const id = randomUUID();
  const slipKey = photo === null ? null : expenseSlipKey(id, randomUUID());
  if (photo !== null && slipKey !== null) {
    try {
      await deps.storage.put(slipKey, photo, "image/jpeg");
    } catch {
      throw new DomainError(E.slipNotSaved);
    }
  }
  try {
    await deps.runTx(async (tx) => {
      await tx.expense.create({
        data: {
          id,
          categoryId: fields.categoryId,
          amountCents: fields.amount,
          spentOn: fromDateString(fields.spentOn),
          supplier: fields.supplier,
          paidWith: fields.paidWith,
          litresMilli,
          note: fields.note,
          slipKey,
          slipAddedAt: slipKey === null ? null : now,
          source: "MANUAL",
          loggedById: actor.id,
          createdAt: now,
        },
        select: { id: true },
      });
      await logExpenseEvent(tx, actor, "expense.created", "expense", id, {
        after: {
          categoryId: fields.categoryId,
          amountCents: fields.amount,
          spentOn: fields.spentOn,
          paidWith: fields.paidWith,
          hasSlip: slipKey !== null,
        },
      });
    });
  } catch (error) {
    if (slipKey !== null) await removeSlipQuietly(deps.storage, slipKey);
    throw error;
  }
  return { id };
}

/**
 * Changes an entry. The owner: any entry that is not voided, any past date. The manager: only his own entry on
 * the day he logged it, and the date stays or becomes today. The slip and litres rules apply to the new
 * category. Logs the changed fields with their old and new values, except the note (its name only). Nothing
 * changed writes nothing.
 */
export async function updateExpense(
  store: ExpenseStore,
  actor: Actor,
  input: ExpenseFieldsInput & { expenseId: string },
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const { expenseId, ...boxes } = input;
  if (!z.uuid().safeParse(expenseId).success) throw new DomainError(E.expenseNotFound);
  const fields = parseOrRefuse(expenseFieldsSchema, boxes);
  const owner = actor.role === "OWNER";
  const today = todaySA(now);
  await lockExpenseRow(store, expenseId);
  const row = await store.expense.findUnique({ where: { id: expenseId }, select: EDIT_SELECT });
  if (!row || !mayOpenExpense(actor, row, today)) throw new DomainError(E.expenseNotFound);
  if (row.voidedAt !== null) throw new DomainError(E.voided);
  const current = toDateString(row.spentOn);
  const dateProblem = owner
    ? spentOnProblem(fields.spentOn, today, true)
    : fixDateProblem(fields.spentOn, current, today);
  if (dateProblem) throw new DomainError(dateProblem);
  const category = await categoryForUse(store, fields.categoryId, row.categoryId);
  const litresMilli = categoryChecks(category, fields, {
    owner,
    hasSlip: row.slipKey !== null,
    monthly: row.source === "MONTHLY",
  });

  const before = {
    categoryId: row.categoryId,
    amountCents: row.amountCents,
    spentOn: current,
    supplier: row.supplier,
    paidWith: row.paidWith as string,
    litresMilli: row.litresMilli,
    note: row.note,
  };
  const next: typeof before = {
    categoryId: fields.categoryId,
    amountCents: fields.amount,
    spentOn: fields.spentOn,
    supplier: fields.supplier,
    paidWith: fields.paidWith,
    litresMilli,
    note: fields.note,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (key) => next[key] !== before[key],
  );
  if (changed.length === 0) return;
  await store.expense.update({
    where: { id: expenseId },
    data: {
      categoryId: fields.categoryId,
      amountCents: fields.amount,
      spentOn: fromDateString(fields.spentOn),
      supplier: fields.supplier,
      paidWith: fields.paidWith,
      litresMilli,
      note: fields.note,
    },
    select: { id: true },
  });
  const shown = changed.filter((key) => key !== "note");
  const pick = (values: typeof before): Prisma.InputJsonObject =>
    Object.fromEntries(shown.map((key) => [key, values[key]]));
  await logExpenseEvent(store, actor, "expense.edited", "expense", expenseId, {
    before: pick(before),
    after: { fields: changed, ...pick(next) },
  });
}

/** Voids an entry with a reason. The row and its slip stay; it is left out of every total. Owner only. */
export async function voidExpense(
  store: ExpenseStore,
  actor: Actor,
  input: VoidExpenseInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const data = parseOrRefuse(voidExpenseSchema, input);
  await lockExpenseRow(store, data.expenseId);
  const row = await store.expense.findUnique({
    where: { id: data.expenseId },
    select: { voidedAt: true },
  });
  if (!row) throw new DomainError(E.expenseNotFound);
  if (row.voidedAt !== null) throw new DomainError(E.voided);
  await store.expense.update({
    where: { id: data.expenseId },
    data: { voidedAt: now, voidReason: data.reason, voidedById: actor.id },
    select: { id: true },
  });
  await logExpenseEvent(store, actor, "expense.voided", "expense", data.expenseId);
}

/** The audit trail of one entry in plain words, oldest first. */
async function trailOf(
  store: Pick<ExpenseStore, "auditLog" | "staffUser">,
  expenseId: string,
): Promise<ExpenseTrailLine[]> {
  const lines = await store.auditLog.findMany({
    where: { entityType: "expense", entityId: expenseId },
    orderBy: [{ at: "asc" }, { id: "asc" }],
    select: { at: true, actorId: true, action: true, after: true },
  });
  const ids = [
    ...new Set(
      lines
        .map((line) => line.actorId)
        .filter((value): value is string => value !== null && z.uuid().safeParse(value).success),
    ),
  ];
  const people = ids.length
    ? await store.staffUser.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      })
    : [];
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  return lines.map((line) => ({
    at: line.at.toISOString(),
    who: (line.actorId ? nameOf.get(line.actorId) : undefined) ?? "Staff member",
    words: expenseTrailWords(line.action, line.after),
  }));
}

/**
 * One entry with its trail. The owner sees every entry; the manager only his own, on the day he logged it.
 * Anything else is "not found".
 */
export async function getExpense(
  store: ExpenseStore,
  actor: Actor,
  expenseId: string,
  now: Date = new Date(),
): Promise<ExpenseView> {
  assertRole(actor, MANAGEMENT);
  if (!z.uuid().safeParse(expenseId).success) throw new DomainError(E.expenseNotFound);
  const row = await store.expense.findUnique({ where: { id: expenseId }, select: VIEW_SELECT });
  if (!row || !mayOpenExpense(actor, row, todaySA(now))) {
    throw new DomainError(E.expenseNotFound);
  }
  const owner = actor.role === "OWNER";
  const voided = row.voidedAt !== null;
  return {
    ...toRow(row),
    slipRequired: row.category.slipRequired,
    asksLitres: row.category.asksLitres,
    litresMilli: row.litresMilli,
    note: row.note,
    sourceWord: EXPENSE_SOURCE_WORDS[row.source],
    monthlyExpenseId: row.monthlyExpenseId,
    monthlyName: row.monthlyExpense?.name ?? null,
    createdAt: row.createdAt.toISOString(),
    slipAddedAt: row.slipAddedAt ? row.slipAddedAt.toISOString() : null,
    voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
    voidReason: row.voidReason,
    canEdit: !voided,
    canVoid: owner && !voided,
    managerFix: !owner,
    trail: await trailOf(store, row.id),
  };
}

/**
 * The owner's month: every entry dated in it (newest first), filtered by category and how it was paid, with
 * totals by category (largest first). Voided rows are listed but never counted. An unknown month or filter
 * falls back to this month or no filter. Owner only.
 */
export async function listExpenses(
  store: ExpenseStore,
  actor: Actor,
  filters: { month?: string | null; categoryId?: string | null; paidWith?: string | null } = {},
  now: Date = new Date(),
): Promise<ExpenseList> {
  assertRole(actor, OWNER_ONLY);
  const today = todaySA(now);
  const month = pickReportMonth(filters.month ?? null, today);
  const range = monthDateRange(month);
  const categoryId =
    filters.categoryId && z.uuid().safeParse(filters.categoryId).success
      ? filters.categoryId
      : null;
  const paidWith =
    filters.paidWith && (PAID_WITH as readonly string[]).includes(filters.paidWith)
      ? (filters.paidWith as PaidWith)
      : null;
  const found = await store.expense.findMany({
    where: {
      spentOn: { gte: range.from, lt: range.to },
      ...(categoryId ? { categoryId } : {}),
      ...(paidWith ? { paidWith } : {}),
    },
    orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }, { id: "asc" }],
    select: ROW_SELECT,
  });
  const rows = found.map(toRow);
  const counted = rows.filter((row) => !row.voided);
  const groups = new Map<string, ExpenseCategoryTotal>();
  for (const row of counted) {
    const group = groups.get(row.categoryId) ?? {
      categoryId: row.categoryId,
      name: row.categoryName,
      totalCents: 0,
      count: 0,
    };
    group.totalCents += row.amountCents;
    group.count += 1;
    groups.set(row.categoryId, group);
  }
  const categories = await store.expenseCategory.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
  return {
    month,
    monthLabel: formatMonthLabel(month),
    monthChoices: reportMonthChoices(today).map((value) => ({
      value,
      label: formatMonthLabel(value),
    })),
    categoryId,
    paidWith,
    rows,
    totalCents: counted.reduce((sum, row) => sum + row.amountCents, 0),
    count: counted.length,
    voidedCount: rows.length - counted.length,
    byCategory: [...groups.values()].sort(
      (a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name),
    ),
    categories,
  };
}

/** What this person logged by hand today (South African day), newest first. Owner and manager. */
export async function listMyExpensesToday(
  store: ExpenseStore,
  actor: Actor,
  now: Date = new Date(),
): Promise<ExpenseRow[]> {
  assertRole(actor, MANAGEMENT);
  const range = saDayRange(todaySA(now));
  const rows = await store.expense.findMany({
    where: {
      loggedById: actor.id,
      source: "MANUAL",
      createdAt: { gte: range.from, lt: range.to },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: ROW_SELECT,
  });
  return rows.map(toRow);
}
