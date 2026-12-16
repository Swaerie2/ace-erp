"use server";

import { inTx, updateExpense, voidExpense } from "@ace/core";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { EXPENSE_ERROR_NOTICES, expenseNoticeCode } from "@/lib/expense-notice";
import { failure, formValues, type FormState } from "@/lib/form";
import { isBusyError } from "@/lib/route-notice";

/** Changes an entry (the owner) or fixes it (the manager, his own on the day). Core checks who may. */
export async function updateExpenseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const staff = await requireStaff(["OWNER", "MANAGER"]);
  const actor = await toActor(staff);
  const values = formValues(formData);
  const expenseId = values.expenseId ?? "";
  try {
    await inTx((tx) =>
      updateExpense(tx, actor, {
        expenseId,
        categoryId: values.categoryId ?? "",
        amount: values.amount ?? "",
        spentOn: values.spentOn ?? "",
        supplier: values.supplier ?? "",
        paidWith: values.paidWith ?? "",
        litres: values.litres ?? "",
        note: values.note ?? "",
      }),
    );
  } catch (error) {
    if (isBusyError(error)) {
      return { error: EXPENSE_ERROR_NOTICES.busy!.text, values, nonce: Date.now() };
    }
    return failure(error, values);
  }
  // Core refused anything that is not an id, so the address is safe.
  redirect(`/expenses/${expenseId}?notice=saved`);
}

/** Voids an entry with a reason. Owner only. */
export async function voidExpenseAction(formData: FormData): Promise<void> {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const raw = formData.get("expenseId");
  const expenseId = typeof raw === "string" && z.uuid().safeParse(raw).success ? raw : null;
  if (!expenseId) redirect("/expenses?notice=expenseNotFound");
  const reason = formData.get("reason");
  let code = "voidDone";
  try {
    await inTx((tx) =>
      voidExpense(tx, actor, { expenseId, reason: typeof reason === "string" ? reason : "" }),
    );
  } catch (error) {
    code = expenseNoticeCode(error);
  }
  redirect(`/expenses/${expenseId}?notice=${code}`);
}
