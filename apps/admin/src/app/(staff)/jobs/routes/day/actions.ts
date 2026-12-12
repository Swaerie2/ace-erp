"use server";

import { applyDayOrder, inTx, isValidDateString, MANAGEMENT, type ApplyInput } from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { routeNoticeCode } from "@/lib/route-notice";

const PAGE = "/jobs/routes/day";

/** The posted orders as data, or null when they are not JSON: nothing of the parse error is ever shown. */
function parseOrders(value: FormDataEntryValue | null): unknown {
  if (typeof value !== "string") return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Applies the suggested order the page posted. The server plans the day again and refuses a day that changed.
 * Owner and manager only; every failure becomes a fixed notice code.
 */
export async function applyOrderAction(formData: FormData): Promise<void> {
  const actor = await toActor(await requireStaff(MANAGEMENT));
  const posted = formData.get("date");
  const date = typeof posted === "string" && isValidDateString(posted) ? posted : null;
  const orders = parseOrders(formData.get("orders"));
  if (!date || orders === null) redirect(`${PAGE}?notice=${date ? "cannot" : "plan-bad-date"}`);
  let code = "applied";
  try {
    // applyDayOrder checks the shape of the orders itself.
    await inTx((tx) => applyDayOrder(tx, actor, { date, orders: orders as ApplyInput["orders"] }));
  } catch (error) {
    code = routeNoticeCode(error);
  }
  redirect(`${PAGE}?date=${encodeURIComponent(date)}&notice=${code}`);
}
