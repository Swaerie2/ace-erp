"use server";

import {
  ForbiddenError,
  inTx,
  OWNER_ONLY,
  runCleanupNow,
  supabasePhotoStorage,
  updateJobSettings,
} from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { failure, formValues, type FormState } from "@/lib/form";

/** Owner only: keep photos and signatures for 6 or 12 months. */
export async function saveJobSettingsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const staff = await requireStaff(OWNER_ONLY);
  const actor = await toActor(staff);
  const values = formValues(formData);
  const months =
    values.photoRetentionMonths === "6" ? 6 : values.photoRetentionMonths === "12" ? 12 : 0;
  if (months === 0) {
    return {
      fieldErrors: { photoRetentionMonths: "Choose 6 or 12 months." },
      values,
      nonce: Date.now(),
    };
  }
  try {
    await inTx((tx) => updateJobSettings(tx, actor, { photoRetentionMonths: months }));
  } catch (error) {
    return failure(error, values);
  }
  redirect("/settings/jobs?notice=saved");
}

/**
 * Owner only: "Clean up now". Runs the clean-up whatever the time of the last one. A failure logs fixed
 * words only (never the error, which may hold a storage key) and shows a fixed notice.
 */
export async function cleanUpNowAction(): Promise<void> {
  const staff = await requireStaff(OWNER_ONLY);
  const actor = await toActor(staff);
  let code = "cleaned";
  try {
    await runCleanupNow({ runTx: inTx, storage: supabasePhotoStorage() }, actor);
  } catch (error) {
    if (error instanceof ForbiddenError) redirect("/forbidden");
    console.error("A job photo clean-up started by hand could not finish.");
    code = "clean-failed";
  }
  redirect(`/settings/jobs?notice=${code}`);
}
