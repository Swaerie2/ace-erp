import { EXPENSE_FIELD_WORDS, EXPENSE_TRAIL_WORDS } from "./labels";

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * Plain words for one audit line about an expense. An edit lists the changed fields by name only (never a
 * value). Anything unknown or unreadable reads "Changed".
 */
export function expenseTrailWords(action: string, after: unknown): string {
  const base = EXPENSE_TRAIL_WORDS[action] ?? "Changed";
  if (action !== "expense.edited") return base;
  const fields = asRecord(after).fields;
  const words = Array.isArray(fields)
    ? fields
        .filter((field): field is string => typeof field === "string")
        .map((field) => EXPENSE_FIELD_WORDS[field])
        .filter((word): word is string => word !== undefined)
    : [];
  return words.length === 0 ? base : `${base}: ${words.join(", ")}`;
}
