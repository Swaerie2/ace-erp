"use server";

import {
  applyMove,
  findImprovements,
  inTx,
  MANAGEMENT,
  recordAgreed,
  recordDeclined,
  talkToClient,
  type Actor,
  type FindResult,
  type MoveStepResult,
} from "@ace/core";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { isBusyError, routeNoticeCode } from "@/lib/route-notice";

const PAGE = "/jobs/routes/moves";
/** The core cuts notes and reasons at this length; the forms stop it earlier, and this stops a posted one. */
const TEXT_MAX = 1000;

/** A posted text box, trimmed and cut to length. Anything that is not text becomes empty. */
function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim().slice(0, TEXT_MAX) : "";
}

/** The posted move id, or null when it is not an id: that is reported as "not found", never echoed. */
function moveIdOf(formData: FormData): string | null {
  const parsed = z.uuid().safeParse(formData.get("moveId"));
  return parsed.success ? parsed.data : null;
}

/** The notice code for an error caught around a transaction: "busy" when it is worth just trying again. */
const codeOf = (error: unknown): string => (isBusyError(error) ? "busy" : routeNoticeCode(error));

/**
 * Runs one step on a move and goes back to the page with a fixed notice code. A move found out of date is
 * reported as such; a refusal the user can fix becomes its code; a transaction that timed out or clashed with
 * another change becomes "busy"; anything unexpected is thrown again.
 */
async function runStep(
  formData: FormData,
  success: string,
  step: (
    tx: Parameters<Parameters<typeof inTx>[0]>[0],
    actor: Actor,
    moveId: string,
  ) => Promise<MoveStepResult>,
): Promise<never> {
  const actor = await toActor(await requireStaff(MANAGEMENT));
  const moveId = moveIdOf(formData);
  if (moveId === null) redirect(`${PAGE}?notice=move-not-found`);
  let code = success;
  try {
    const result = await inTx((tx) => step(tx, actor, moveId));
    if (!result.ok) code = "move-out-of-date";
  } catch (error) {
    code = codeOf(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}

/** Looks for moves that improve the standing week. Owner and manager only. */
export async function findImprovementsAction(): Promise<void> {
  const actor = await toActor(await requireStaff(MANAGEMENT));
  let result: FindResult | null = null;
  let code = "cannot";
  try {
    // Simulating the standing week takes longer than the usual transaction limit; the page allows 120 seconds.
    result = await inTx((tx) => findImprovements(tx, actor), { timeoutMs: 100_000 });
  } catch (error) {
    code = codeOf(error);
  }
  if (result !== null && "problem" in result) {
    redirect(`${PAGE}?notice=${result.problem === "no-base" ? "no-base" : "no-teams"}`);
  }
  if (result !== null && !("problem" in result)) {
    // Digits only: a count and a yes/no flag are all that travel in the address bar.
    const n = Math.max(0, Math.trunc(result.found));
    redirect(
      result.found === 0
        ? `${PAGE}?notice=none${result.capped ? "&capped=1" : ""}`
        : `${PAGE}?notice=found&n=${n}${result.capped ? "&capped=1" : ""}`,
    );
  }
  redirect(`${PAGE}?notice=${code}`);
}

/** SUGGESTED to TO_DISCUSS: staff will talk to the client. The note is optional. */
export async function talkAction(formData: FormData): Promise<void> {
  const note = text(formData, "note");
  await runStep(formData, "talking", (tx, actor, id) => talkToClient(tx, actor, id, note));
}

/** TO_DISCUSS to AGREED: the client agreed, from the posted date. */
export async function agreedAction(formData: FormData): Promise<void> {
  const date = text(formData, "date");
  await runStep(formData, "agreed", (tx, actor, id) => recordAgreed(tx, actor, id, date));
}

/** Any open step to DECLINED, with the reason, and optionally the weekday taken off the property. */
export async function declinedAction(formData: FormData): Promise<void> {
  const reason = text(formData, "reason");
  const addLimit = formData.get("addLimit") === "on";
  await runStep(formData, "declined", (tx, actor, id) =>
    recordDeclined(tx, actor, id, { reason, addLimit }),
  );
}

/** AGREED to APPLIED: the round changes team, weekday and place from the agreed date on. */
export async function applyAction(formData: FormData): Promise<void> {
  await runStep(formData, "applied", (tx, actor, id) => applyMove(tx, actor, id));
}
