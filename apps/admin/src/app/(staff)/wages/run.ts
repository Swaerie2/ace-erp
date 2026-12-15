import "server-only";
import { inTx, type Actor } from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { wagesNoticeCode } from "@/lib/wages-notice";

type Tx = Parameters<Parameters<typeof inTx>[0]>[0];

/**
 * Owner only. Runs one step in a transaction and goes back to `page` with a fixed notice code: `success`, or
 * the code the step returns, or the code of the refusal (turned into a code by `codeOf`). `redirect()` is called outside the try block.
 */
export async function runOwner(
  page: string,
  success: string,
  step: (actor: Actor, tx: Tx) => Promise<string | void>,
  codeOf: (error: unknown) => string = wagesNoticeCode,
): Promise<never> {
  const actor = await toActor(await requireStaff(["OWNER"]));
  let code = success;
  try {
    const extra = await inTx((tx) => step(actor, tx));
    if (typeof extra === "string") code = extra;
  } catch (error) {
    code = codeOf(error);
  }
  redirect(`${page}${page.includes("?") ? "&" : "?"}notice=${code}`);
}

/** A form field as trimmed text ("" when missing). */
export function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}
