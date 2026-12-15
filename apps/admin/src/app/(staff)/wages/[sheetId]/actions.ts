"use server";

import {
  addAdjustment,
  approveSheet,
  markSheetPaid,
  parseRandToCents,
  removeAdjustment,
  reopenSheet,
  type AdjustmentKind,
} from "@ace/core";
import { z } from "zod";
import { field, runOwner } from "../run";

// Owner only (runOwner checks). Each action goes back to the sheet with a fixed notice code. The sheet id
// comes from a hidden field and is checked as a UUID before it is put in an address.

function pageOf(formData: FormData): string {
  const id = field(formData, "sheetId");
  return z.uuid().safeParse(id).success ? `/wages/${id}` : "/wages";
}

/** Adds a bonus, paid time off, cash advance, loan repayment or fine to a draft sheet. */
export async function addAdjustmentAction(formData: FormData): Promise<void> {
  const kind = field(formData, "kind");
  const cents = parseRandToCents(field(formData, "amount")) ?? 0;
  await runOwner(pageOf(formData), "adjustmentAdded", async (actor, tx) => {
    await addAdjustment(tx, actor, {
      sheetId: field(formData, "sheetId"),
      memberId: field(formData, "memberId"),
      kind: kind as AdjustmentKind,
      amountCents: cents,
      note: field(formData, "note"),
    });
  });
}

/** Removes a line from a draft sheet. */
export async function removeAdjustmentAction(formData: FormData): Promise<void> {
  await runOwner(pageOf(formData), "adjustmentRemoved", (actor, tx) =>
    removeAdjustment(tx, actor, field(formData, "adjustmentId")),
  );
}

/** Freezes the sheet. */
export async function approveAction(formData: FormData): Promise<void> {
  await runOwner(pageOf(formData), "approved", (actor, tx) =>
    approveSheet(tx, actor, field(formData, "sheetId")),
  );
}

/** Marks the sheet paid on the typed date. */
export async function markPaidAction(formData: FormData): Promise<void> {
  await runOwner(pageOf(formData), "paid", (actor, tx) =>
    markSheetPaid(tx, actor, {
      sheetId: field(formData, "sheetId"),
      paidOn: field(formData, "paidOn"),
    }),
  );
}

/** Takes an approved, unpaid sheet back to a draft, with a reason. */
export async function reopenAction(formData: FormData): Promise<void> {
  await runOwner(pageOf(formData), "reopened", (actor, tx) =>
    reopenSheet(tx, actor, {
      sheetId: field(formData, "sheetId"),
      reason: field(formData, "reason"),
    }),
  );
}
