"use server";

import {
  findBase,
  getDb,
  getMapsProvider,
  inTx,
  OWNER_ONLY,
  parseRouteSettingsForm,
  saveRouteSettings,
  setBaseByHand,
} from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { failure, formValues, type FormState } from "@/lib/form";
import { routeNoticeCode } from "@/lib/route-notice";

const PAGE = "/settings/routes";

/** Owner only: save the route settings. */
export async function saveRouteSettingsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const staff = await requireStaff(OWNER_ONLY);
  const actor = await toActor(staff);
  const values = formValues(formData);
  const parsed = parseRouteSettingsForm(values);
  if (!parsed.ok) {
    return {
      error: "Check the boxes marked below.",
      fieldErrors: parsed.fieldErrors,
      values,
      nonce: Date.now(),
    };
  }
  try {
    await inTx((tx) => saveRouteSettings(tx, actor, parsed.data));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`${PAGE}?notice=saved`);
}

/**
 * Owner only: look the base address up on the map. Runs on the plain database client (not one rolling-back
 * transaction) so the counted lookup is kept whatever happens next.
 */
export async function findBaseAction(): Promise<void> {
  const staff = await requireStaff(OWNER_ONLY);
  const actor = await toActor(staff);
  let code: string;
  try {
    const result = await findBase(getDb(), actor, { provider: getMapsProvider() });
    code = result === "found" ? "base-found" : "base-not-found";
  } catch (error) {
    code = routeNoticeCode(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}

/** Owner only: place the base from typed coordinates or a full Google Maps link. */
export async function placeBaseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const staff = await requireStaff(OWNER_ONLY);
  const actor = await toActor(staff);
  const values = formValues(formData);
  try {
    await inTx((tx) => setBaseByHand(tx, actor, values.coordinates ?? ""));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`${PAGE}?notice=base-placed`);
}
