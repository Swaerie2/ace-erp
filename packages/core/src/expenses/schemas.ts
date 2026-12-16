import { z } from "zod";
import { DomainError } from "../customers/access";
import { isMonthString } from "../invoices/dates";
import { randToCents } from "../money";
import { isValidDateString } from "../quotes/reference";
import {
  CATEGORY_NAME_MAX,
  EXPENSE_MAX_CENTS,
  MAX_DAY_OF_MONTH,
  MONTHLY_NAME_MAX,
  NOTE_MAX,
  SUPPLIER_MAX,
  VOID_REASON_MAX,
} from "./config";
import { EXPENSE_MESSAGES as E, PAID_WITH, type PaidWith } from "./labels";
import { parseLitres } from "./rules";

/** The clean value, or a DomainError with the first problem's sentence. */
export function parseOrRefuse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new DomainError(result.error.issues[0]?.message ?? "That could not be saved.");
  }
  return result.data;
}

const id = (message: string) => z.uuid({ error: message });

/** Rand as typed ("1234.50", "1,234.50", "R1234.5") to whole cents, above 0 and at most R1,000,000. */
const amount = z.string({ error: E.amountRule }).transform((text, ctx) => {
  // A comma is only a thousands separator ("1,234.50"); "12,50" is a decimal comma, so refuse it.
  const plain = text.trim().replace(/^R\s*/i, "");
  if (plain.includes(",") && !/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(plain)) {
    ctx.addIssue({ code: "custom", message: E.amountRule });
    return z.NEVER;
  }
  let cents: number;
  try {
    cents = randToCents(text);
  } catch {
    ctx.addIssue({ code: "custom", message: E.amountRule });
    return z.NEVER;
  }
  if (cents < 1 || cents > EXPENSE_MAX_CENTS) {
    ctx.addIssue({ code: "custom", message: E.amountRule });
    return z.NEVER;
  }
  return cents;
});

const paidWith = z
  .string({ error: E.paidWithRule })
  .refine((value) => (PAID_WITH as readonly string[]).includes(value), E.paidWithRule)
  .transform((value) => value as PaidWith);

const dateText = z.string({ error: E.dateRule }).refine(isValidDateString, E.dateRule);
const monthText = z.string({ error: E.monthRule }).refine(isMonthString, E.monthRule);

const supplier = z
  .string({ error: E.supplierRule })
  .trim()
  .min(1, E.supplierRule)
  .max(SUPPLIER_MAX, E.supplierRule);

/** An optional note: empty becomes null. */
const note = z
  .string({ error: E.noteRule })
  .optional()
  .transform((text, ctx) => {
    const trimmed = (text ?? "").trim();
    if (trimmed.length > NOTE_MAX) {
      ctx.addIssue({ code: "custom", message: E.noteRule });
      return z.NEVER;
    }
    return trimmed === "" ? null : trimmed;
  });

/** Optional litres as typed, in thousandths; empty becomes null. */
const litres = z
  .string({ error: E.litresRule })
  .optional()
  .transform((text, ctx) => {
    const milli = parseLitres(text ?? "");
    if (milli === undefined) {
      ctx.addIssue({ code: "custom", message: E.litresRule });
      return z.NEVER;
    }
    return milli;
  });

/** The boxes of an expense, as typed. */
export const expenseFieldsSchema = z.object({
  categoryId: id(E.categoryNotFound),
  amount,
  spentOn: dateText,
  supplier,
  paidWith,
  litres,
  note,
});
export type ExpenseFieldsInput = z.input<typeof expenseFieldsSchema>;
export type ExpenseFields = z.output<typeof expenseFieldsSchema>;

export const voidExpenseSchema = z.object({
  expenseId: id(E.expenseNotFound),
  reason: z
    .string({ error: E.reasonNeeded })
    .trim()
    .min(1, E.reasonNeeded)
    .max(VOID_REASON_MAX, E.reasonNeeded),
});
export type VoidExpenseInput = z.input<typeof voidExpenseSchema>;

const categoryFields = {
  name: z
    .string({ error: E.categoryNameRule })
    .trim()
    .min(1, E.categoryNameRule)
    .max(CATEGORY_NAME_MAX, E.categoryNameRule),
  slipRequired: z.boolean(),
  asksLitres: z.boolean(),
};
export const categorySchema = z.object(categoryFields);
export type CategoryInput = z.input<typeof categorySchema>;
export const categoryUpdateSchema = z.object({
  ...categoryFields,
  categoryId: id(E.categoryNotFound),
  active: z.boolean(),
});
export type CategoryUpdateInput = z.input<typeof categoryUpdateSchema>;

/** A monthly expense, as typed. Months are "YYYY-MM"; the last month may be empty. */
export const monthlySchema = z
  .object({
    name: z
      .string({ error: E.monthlyNameRule })
      .trim()
      .min(1, E.monthlyNameRule)
      .max(MONTHLY_NAME_MAX, E.monthlyNameRule),
    supplier,
    categoryId: id(E.categoryNotFound),
    amount,
    paidWith,
    dayOfMonth: z
      .number({ error: E.dayRule })
      .int(E.dayRule)
      .min(1, E.dayRule)
      .max(MAX_DAY_OF_MONTH, E.dayRule),
    startsMonth: monthText,
    endsMonth: monthText.nullable(),
    note,
  })
  .refine((v) => v.endsMonth === null || v.endsMonth >= v.startsMonth, {
    message: E.endRule,
    path: ["endsMonth"],
  });
export type MonthlyInput = z.input<typeof monthlySchema>;
export type MonthlyFields = z.output<typeof monthlySchema>;
