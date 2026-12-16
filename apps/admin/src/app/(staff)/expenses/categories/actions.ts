"use server";

import { createExpenseCategory, updateExpenseCategory } from "@ace/core";
import { expenseNoticeCode } from "@/lib/expense-notice";
import { field, runOwner } from "../../wages/run";

const PAGE = "/expenses/categories";

/** Adds a category at the end of the list. Owner only. */
export async function createCategoryAction(formData: FormData): Promise<void> {
  await runOwner(
    PAGE,
    "categoryAdded",
    (actor, tx) =>
      createExpenseCategory(tx, actor, {
        name: field(formData, "name"),
        slipRequired: formData.get("slipRequired") === "on",
        asksLitres: formData.get("asksLitres") === "on",
      }).then(() => undefined),
    expenseNoticeCode,
  );
}

/** Renames, ticks or switches a category on or off. Owner only. */
export async function updateCategoryAction(formData: FormData): Promise<void> {
  await runOwner(
    PAGE,
    "categorySaved",
    (actor, tx) =>
      updateExpenseCategory(tx, actor, {
        categoryId: field(formData, "categoryId"),
        name: field(formData, "name"),
        slipRequired: formData.get("slipRequired") === "on",
        asksLitres: formData.get("asksLitres") === "on",
        active: formData.get("active") === "on",
      }),
    expenseNoticeCode,
  );
}
