import "server-only";
import { EXPENSE_MESSAGES, type ExpenseFieldsInput } from "@ace/core";
import { errorJson } from "@/lib/day-api";
import { contentLengthProblem, readLimitedBody } from "@/lib/day-requests";

// Reading an expense upload: the boxes of the add form and an optional slip photo (shrunk on the phone to at
// most 1 MB). Fixed words only; never an error's own text.

/** A 1 MB slip plus the boxes and the form's own lines. */
export const EXPENSE_UPLOAD_MAX_BYTES = 1_200_000;

export const EXPENSE_API_WORDS = {
  unreadable: "That could not be read. Try again, or take the photo again.",
  failed: "Something went wrong. Try again.",
} as const;

const BOXES = [
  "categoryId",
  "amount",
  "spentOn",
  "supplier",
  "paidWith",
  "litres",
  "note",
] as const;

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

/** The boxes as typed; core checks and cleans them. */
export function expenseFieldsFrom(form: FormData): ExpenseFieldsInput {
  const out = Object.fromEntries(BOXES.map((name) => [name, text(form, name)]));
  return out as ExpenseFieldsInput;
}

/** The slip photo, or null when the file box was left empty. */
export function photoFrom(form: FormData): File | null {
  const value = form.get("photo");
  return value instanceof File && value.size > 0 ? value : null;
}

/** The multipart form of a request, or the error answer to send back (413 too big, 400 unreadable). */
export async function readExpenseForm(request: Request): Promise<FormData | Response> {
  const size = contentLengthProblem(
    request.headers.get("content-length"),
    EXPENSE_UPLOAD_MAX_BYTES,
  );
  if (size === "too large") return errorJson(EXPENSE_API_WORDS.unreadable, 413);
  if (size === "invalid") return errorJson(EXPENSE_API_WORDS.unreadable, 400);
  const body = await readLimitedBody(request.body, EXPENSE_UPLOAD_MAX_BYTES);
  if (!body) return errorJson(EXPENSE_API_WORDS.unreadable, 413);
  try {
    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("multipart/form-data")) throw new Error("Not a form.");
    return await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    return errorJson(EXPENSE_API_WORDS.unreadable, 400);
  }
}

/** The status for one of core's refusals. */
export function expenseStatus(message: string): number {
  if (message === EXPENSE_MESSAGES.expenseNotFound) return 404;
  if (message === EXPENSE_MESSAGES.slipNotSaved) return 503;
  return 400;
}
