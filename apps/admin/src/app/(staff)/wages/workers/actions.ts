"use server";

import {
  inTx,
  parseRandToCents,
  removeDayRate,
  setDayRate,
  setJobTitle,
  setWorkerPin,
  type Actor,
} from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { wagesNoticeCode } from "@/lib/wages-notice";

// Owner only. Each action goes back to the page with a fixed notice code. The PIN is read from the form and
// passed straight on: it is never logged, never put in the address bar and never shown in a notice.

const PAGE = "/wages/workers";

type Tx = Parameters<Parameters<typeof inTx>[0]>[0];

const text = (formData: FormData, name: string): string => {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
};

/**
 * Runs one step in a transaction and goes back to the page with the success code or the code of the refusal.
 * `redirect()` is called outside the try block.
 */
async function run(success: string, step: (actor: Actor, tx: Tx) => Promise<void>): Promise<never> {
  const actor = await toActor(await requireStaff(["OWNER"]));
  let code = success;
  try {
    await inTx((tx) => step(actor, tx));
  } catch (error) {
    code = wagesNoticeCode(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}

/** Sets or resets one worker's PIN (and clears any lock). The PIN is never shown again. */
export async function setPinAction(formData: FormData): Promise<void> {
  await run("pinSet", (actor, tx) =>
    setWorkerPin(tx, actor, text(formData, "memberId"), text(formData, "pin")),
  );
}

/** Changes the job title printed on payslips. */
export async function setJobTitleAction(formData: FormData): Promise<void> {
  await run("titleSaved", (actor, tx) =>
    setJobTitle(tx, actor, text(formData, "memberId"), text(formData, "jobTitle")),
  );
}

/** Sets a worker's day rate from a date (the same date again replaces it). */
export async function setRateAction(formData: FormData): Promise<void> {
  const cents = parseRandToCents(text(formData, "rate")) ?? 0;
  await run("rateSaved", (actor, tx) =>
    setDayRate(tx, actor, {
      memberId: text(formData, "memberId"),
      effectiveFrom: text(formData, "effectiveFrom"),
      dayRateCents: cents,
    }),
  );
}

/** Removes one rate from a worker's history. */
export async function removeRateAction(formData: FormData): Promise<void> {
  await run("rateRemoved", (actor, tx) => removeDayRate(tx, actor, text(formData, "rateId")));
}
