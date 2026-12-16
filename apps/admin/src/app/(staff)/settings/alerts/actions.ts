"use server";

import { sendTestAlert } from "@ace/core/alerts";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";

/**
 * Owner only. Sends one real test alert email through the same sender as real alerts (the limit of a few
 * an hour does not apply to a test). sendTestAlert never throws; only a fixed code reaches the address bar.
 */
export async function sendTestAlertAction(): Promise<void> {
  await requireStaff(["OWNER"]);
  const outcome = await sendTestAlert("admin");
  redirect(`/settings/alerts?test=${outcome}`);
}
