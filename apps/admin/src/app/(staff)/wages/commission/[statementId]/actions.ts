"use server";

import { approveStatement, markStatementPaid, reopenStatement } from "@ace/core";
import { z } from "zod";
import { commissionNoticeCode } from "@/lib/commission-notice";
import { field, runOwner } from "../../run";

// Owner only (runOwner checks). Each action goes back to the statement with a fixed notice code. The id comes
// from a hidden field and is checked as a UUID before it is put in an address.

function pageOf(formData: FormData): string {
  const id = field(formData, "statementId");
  return z.uuid().safeParse(id).success ? `/wages/commission/${id}` : "/wages/commission";
}

/** Freezes the statement. */
export async function approveAction(formData: FormData): Promise<void> {
  await runOwner(
    pageOf(formData),
    "approved",
    (actor, tx) => approveStatement(tx, actor, field(formData, "statementId")),
    commissionNoticeCode,
  );
}

/** Marks the statement paid on the typed date. */
export async function markPaidAction(formData: FormData): Promise<void> {
  await runOwner(
    pageOf(formData),
    "paid",
    (actor, tx) =>
      markStatementPaid(tx, actor, {
        statementId: field(formData, "statementId"),
        paidOn: field(formData, "paidOn"),
      }),
    commissionNoticeCode,
  );
}

/** Takes an approved, unpaid statement back to a draft, with a reason. */
export async function reopenAction(formData: FormData): Promise<void> {
  await runOwner(
    pageOf(formData),
    "reopened",
    (actor, tx) =>
      reopenStatement(tx, actor, {
        statementId: field(formData, "statementId"),
        reason: field(formData, "reason"),
      }),
    commissionNoticeCode,
  );
}
