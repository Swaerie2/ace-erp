"use server";

import {
  createMonthlyExpense,
  inTx,
  switchOffMonthlyExpense,
  updateMonthlyExpense,
  type MonthlyInput,
} from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { EXPENSE_ERROR_NOTICES, expenseNoticeCode } from "@/lib/expense-notice";
import { failure, formValues, type FormState } from "@/lib/form";
import { isBusyError } from "@/lib/route-notice";
import { runOwner } from "../../wages/run";

/** The boxes of the monthly form as core expects them. */
function monthlyFrom(values: Record<string, string>): MonthlyInput {
  const ends = (values.endsMonth ?? "").trim();
  return {
    name: values.name ?? "",
    supplier: values.supplier ?? "",
    categoryId: values.categoryId ?? "",
    amount: values.amount ?? "",
    paidWith: values.paidWith ?? "",
    dayOfMonth: Number(values.dayOfMonth ?? ""),
    startsMonth: values.startsMonth ?? "",
    endsMonth: ends === "" ? null : ends,
    note: values.note ?? "",
  };
}

const busy = (values: Record<string, string>): FormState => ({
  error: EXPENSE_ERROR_NOTICES.busy!.text,
  values,
  nonce: Date.now(),
});

/** Sets up a monthly expense. Owner only. */
export async function createMonthlyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await toActor(await requireStaff(["OWNER"]));
  const values = formValues(formData);
  try {
    await inTx((tx) => createMonthlyExpense(tx, actor, monthlyFrom(values)));
  } catch (error) {
    if (isBusyError(error)) return busy(values);
    return failure(error, values);
  }
  redirect("/expenses/monthly?notice=monthlyCreated");
}

/** Changes a monthly expense (from the next month not yet added). Owner only. */
export async function updateMonthlyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await toActor(await requireStaff(["OWNER"]));
  const values = formValues(formData);
  try {
    await inTx((tx) =>
      updateMonthlyExpense(tx, actor, {
        ...monthlyFrom(values),
        monthlyExpenseId: values.monthlyExpenseId ?? "",
      }),
    );
  } catch (error) {
    if (isBusyError(error)) return busy(values);
    return failure(error, values);
  }
  redirect("/expenses/monthly?notice=monthlySaved");
}

/** Switches a monthly expense off for good. Owner only. */
export async function switchOffMonthlyAction(formData: FormData): Promise<void> {
  const raw = formData.get("monthlyExpenseId");
  const id = typeof raw === "string" ? raw : "";
  await runOwner(
    "/expenses/monthly",
    "monthlyOffDone",
    (actor, tx) => switchOffMonthlyExpense(tx, actor, id),
    expenseNoticeCode,
  );
}
