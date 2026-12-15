"use server";

import { inTx, openPeriod } from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { wagesNoticeCode } from "@/lib/wages-notice";
import { field } from "./run";

/** Opens the sheet for the pay period that holds a past date, then shows it. Owner only. */
export async function openPeriodAction(formData: FormData): Promise<void> {
  const actor = await toActor(await requireStaff(["OWNER"]));
  const date = field(formData, "date");
  let sheetId = "";
  let code = "";
  try {
    sheetId = (await inTx((tx) => openPeriod(tx, actor, date))).id;
  } catch (error) {
    code = wagesNoticeCode(error);
  }
  redirect(sheetId !== "" ? `/wages/${sheetId}` : `/wages?notice=${code}`);
}
