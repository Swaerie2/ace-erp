"use server";

import {
  findLocations,
  getDb,
  getMapsProvider,
  inTx,
  MANAGEMENT,
  refreshTravelTimes,
  setManualLocation,
  setWalkOverride,
  type Actor,
} from "@ace/core";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { routeNoticeCode } from "@/lib/route-notice";

const PAGE = "/jobs/routes";
const idSchema = z.uuid();
const choiceSchema = z.enum(["walkable", "never", "automatic"]);

/** The signed-in owner or manager, as core expects. Every action starts with this. */
async function managementActor(): Promise<Actor> {
  return toActor(await requireStaff(MANAGEMENT));
}

/** Find the position of properties that have none (or, with `retry`, those not found before). */
export async function findLocationsAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  let target: string;
  try {
    const result = await findLocations(
      getDb(),
      actor,
      { provider: getMapsProvider() },
      { retryNotFound: formData.get("retry") === "1" },
    );
    target = `${PAGE}?notice=${result.capReached ? "located-cap" : "located"}&found=${result.found}&notFound=${result.notFound}&remaining=${result.remaining}`;
  } catch (error) {
    target = `${PAGE}?notice=${routeNoticeCode(error)}`;
  }
  redirect(target);
}

/** Look one property up again. */
export async function findOneLocationAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const propertyId = idSchema.safeParse(formData.get("propertyId"));
  if (!propertyId.success) redirect(`${PAGE}?notice=cannot`);
  let target: string;
  try {
    const result = await findLocations(
      getDb(),
      actor,
      { provider: getMapsProvider() },
      { propertyId: propertyId.data },
    );
    target = `${PAGE}?notice=${result.capReached ? "located-cap" : "located"}&found=${result.found}&notFound=${result.notFound}&remaining=${result.remaining}`;
  } catch (error) {
    target = `${PAGE}?notice=${routeNoticeCode(error)}`;
  }
  redirect(target);
}

/** Place one property by hand from typed coordinates or a full Google Maps link. */
export async function manualLocationAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const propertyId = idSchema.safeParse(formData.get("propertyId"));
  const text = formData.get("coordinates");
  if (!propertyId.success || typeof text !== "string") redirect(`${PAGE}?notice=cannot`);
  let code = "placed";
  try {
    await inTx((tx) => setManualLocation(tx, actor, propertyId.data, text));
  } catch (error) {
    code = routeNoticeCode(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}

/** Fetch the drive and walking times that are missing or out of date. */
export async function refreshTravelTimesAction(): Promise<void> {
  const actor = await managementActor();
  let target: string;
  try {
    const result = await refreshTravelTimes(getDb(), actor, { provider: getMapsProvider() });
    const code = result.capReached
      ? "travel-cap"
      : result.fetched === 0
        ? "travel-current"
        : "travel-updated";
    target = `${PAGE}?notice=${code}&fetched=${result.fetched}&remaining=${result.remaining}`;
  } catch (error) {
    target = `${PAGE}?notice=${routeNoticeCode(error)}`;
  }
  redirect(target);
}

/** "Walkable", "never walkable", or back to "automatic" for a pair of properties. */
export async function walkOverrideAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const a = idSchema.safeParse(formData.get("a"));
  const b = idSchema.safeParse(formData.get("b"));
  const choice = choiceSchema.safeParse(formData.get("choice"));
  if (!a.success || !b.success || !choice.success) redirect(`${PAGE}?notice=cannot`);
  const walkable = choice.data === "automatic" ? null : choice.data === "walkable";
  let code = "walk-saved";
  try {
    await inTx((tx) => setWalkOverride(tx, actor, a.data, b.data, walkable));
  } catch (error) {
    code = routeNoticeCode(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}
