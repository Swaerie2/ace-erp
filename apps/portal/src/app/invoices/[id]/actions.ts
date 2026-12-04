"use server";

import { DomainError, getPortalDb, todaySA } from "@ace/core";
import {
  REPORT_PAYMENT_MESSAGES,
  paymentReportAlertEmail,
  reportPayment,
  reportPaymentInputFromForm,
  sendEmail,
  type ReportPaymentResult,
} from "@ace/core/portal";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { guardAction } from "@/lib/form";
import type { FormState } from "@/lib/form-state";
import { requireSession } from "@/lib/session";

/**
 * After a report has committed: one email to the staff alert address, after the response. It holds no
 * personal data (see paymentReportAlertEmail). A failure is logged with fixed words only and never touches
 * the report.
 */
function sendAlertLater(alertTo: string): void {
  after(async () => {
    try {
      await sendEmail(paymentReportAlertEmail(alertTo));
    } catch {
      console.error("The payment report alert email could not be sent.");
    }
  });
}

/** "I have paid": the date paid and the client's bank reference. */
export async function reportPaymentAction(
  invoiceId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireSession();
  // Only the two boxes of the form are kept for showing back; nothing else that was posted.
  const values = {
    paidOn: typeof formData.get("paidOn") === "string" ? String(formData.get("paidOn")) : "",
    reference:
      typeof formData.get("reference") === "string" ? String(formData.get("reference")) : "",
  };
  const guarded = await guardAction(values);
  if ("refused" in guarded) return guarded.refused;
  const parsed = reportPaymentInputFromForm(formData);
  if (!parsed.ok) {
    // Show a future date next to the date box even while another box is also wrong (core checks it again).
    const fieldErrors: Record<string, string> = { ...parsed.fieldErrors };
    if (!fieldErrors.paidOn && values.paidOn > todaySA())
      fieldErrors.paidOn = REPORT_PAYMENT_MESSAGES.future;
    return { fieldErrors, values, nonce: Date.now() };
  }
  let result: ReportPaymentResult;
  try {
    // reportPayment runs its own transaction and checks the scope inside every query.
    result = await reportPayment(getPortalDb(), session.scope, invoiceId, parsed.input);
  } catch (error) {
    if (error instanceof DomainError) return { error: error.message, values, nonce: Date.now() };
    throw error;
  }
  if (result.outcome === "REFUSED") {
    // The two date refusals belong next to the date box; everything else is a message for the whole form.
    if (
      result.message === REPORT_PAYMENT_MESSAGES.future ||
      result.message === REPORT_PAYMENT_MESSAGES.beforeIssue
    ) {
      return { fieldErrors: { paidOn: result.message }, values, nonce: Date.now() };
    }
    return { error: result.message, values, nonce: Date.now() };
  }
  if (result.alertTo) sendAlertLater(result.alertTo);
  // A fixed notice code only: nothing typed goes into the address.
  redirect(`/invoices/${encodeURIComponent(invoiceId)}?notice=reported`);
}
