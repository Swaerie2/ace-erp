import { CODE_TTL_MINUTES } from "../codes";
import { NOT_VAT_REGISTERED } from "../../invoices/labels";
import { isOneWebAddress, oneLine } from "../../invoices/whatsapp";
import { REPORT_LINK_DAYS } from "../../jobs/links";
import { isValidDateString } from "../../quotes/reference";
import type { EmailMessage } from "./send";

// Subject lines carry nothing personal.
export const SIGN_IN_SUBJECT = "Your ACE sign-in code";
export const WELCOME_SUBJECT = "Welcome to the ACE client portal";
export const INVOICE_SUBJECT = "Your ACE invoice";
export const INVOICES_SUBJECT = "Your ACE invoices";
export const PAYMENT_REPORT_ALERT_SUBJECT = "A client has reported a payment";
export const JOB_REPORT_SUBJECT = "Your ACE job report";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function wrap(inner: string): string {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f0e3;font-family:Arial,Helvetica,sans-serif;color:#242018"><div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px"><p style="margin:0 0 16px;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#b5651d">ACE Garden Services</p>${inner}</div></body></html>`;
}

export function signInCodeEmail(input: { to: string; code: string }): EmailMessage {
  const text = [
    "Your ACE client portal sign-in code is:",
    "",
    input.code,
    "",
    `It works once, for ${CODE_TTL_MINUTES} minutes.`,
    "If you did not ask for this code, you can ignore this email.",
    "",
    "ACE Garden Services",
  ].join("\n");
  const html = wrap(
    `<p style="margin:0 0 12px">Your ACE client portal sign-in code is:</p>` +
      `<p style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:6px;color:#22422e">${escapeHtml(input.code)}</p>` +
      `<p style="margin:0 0 8px">It works once, for ${CODE_TTL_MINUTES} minutes.</p>` +
      `<p style="margin:0;color:#6b6457">If you did not ask for this code, you can ignore this email.</p>`,
  );
  return { to: input.to, subject: SIGN_IN_SUBJECT, text, html };
}

export function welcomeEmail(input: { to: string; name: string; signInUrl: string }): EmailMessage {
  const text = [
    `Hello ${input.name},`,
    "",
    "You can now see your quotes from ACE Garden Services in our client portal, and accept or decline them there.",
    "",
    `Sign in here: ${input.signInUrl}`,
    "",
    "Enter this email address and we will email you a short code. There is no password.",
    "",
    "ACE Garden Services",
  ].join("\n");
  const html = wrap(
    `<p style="margin:0 0 12px">Hello ${escapeHtml(input.name)},</p>` +
      `<p style="margin:0 0 16px">You can now see your quotes from ACE Garden Services in our client portal, and accept or decline them there.</p>` +
      `<p style="margin:0 0 16px"><a href="${escapeHtml(input.signInUrl)}" style="display:inline-block;background:#22422e;color:#f6f0e3;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:bold">Sign in to the portal</a></p>` +
      `<p style="margin:0;color:#6b6457">Enter this email address and we will email you a short code. There is no password.</p>`,
  );
  return { to: input.to, subject: WELCOME_SUBJECT, text, html };
}

const PAYMENT_REPORT_ALERT_TEXT =
  "A client has reported a payment in the ACE portal. Open Payments, Reported payments to check it.";

/**
 * The staff alert after a client says "I have paid". Fixed subject and body: no names, amounts, references or
 * links, so nothing personal or secret travels by email (staff open the staff app to see the report).
 */
export function paymentReportAlertEmail(to: string): EmailMessage {
  const text = [PAYMENT_REPORT_ALERT_TEXT, "", "ACE Garden Services"].join("\n");
  const html = wrap(`<p style="margin:0">${escapeHtml(PAYMENT_REPORT_ALERT_TEXT)}</p>`);
  return { to, subject: PAYMENT_REPORT_ALERT_SUBJECT, text, html };
}

export type InvoiceEmailItem = {
  reference: string;
  forName: string | null;
  amountLabel: string;
  dueDateLabel: string;
};

/** One email for one or more invoices of the same payer. The PDFs are attached by the caller. */
export function invoiceEmail(input: {
  to: string;
  invoices: readonly InvoiceEmailItem[];
  paymentReference: string;
  bank: {
    bankName: string;
    accountHolder: string;
    accountNumber: string;
    branchCode: string;
    accountType: string;
  } | null;
}): EmailMessage {
  const many = input.invoices.length > 1;
  const intro = many
    ? `Please find your ${input.invoices.length} invoices from ACE Garden Services attached.`
    : "Please find your invoice from ACE Garden Services attached.";
  const line = (i: InvoiceEmailItem) =>
    `${i.reference}${i.forName ? ` (${i.forName})` : ""}: ${i.amountLabel}, due ${i.dueDateLabel}`;
  const bankLines = input.bank
    ? [
        `Bank: ${input.bank.bankName}`,
        `Account holder: ${input.bank.accountHolder}`,
        `Account number: ${input.bank.accountNumber}`,
        `Branch code: ${input.bank.branchCode}`,
        ...(input.bank.accountType ? [`Account type: ${input.bank.accountType}`] : []),
      ]
    : [];
  const text = [
    "Hello,",
    "",
    intro,
    "",
    ...input.invoices.map(line),
    "",
    `Please pay by EFT and use this payment reference: ${input.paymentReference}`,
    ...bankLines,
    "",
    NOT_VAT_REGISTERED,
    "",
    "ACE Garden Services",
  ].join("\n");
  const html = wrap(
    `<p style="margin:0 0 12px">Hello,</p>` +
      `<p style="margin:0 0 12px">${escapeHtml(intro)}</p>` +
      `<ul style="margin:0 0 16px;padding-left:20px">${input.invoices
        .map((i) => `<li>${escapeHtml(line(i))}</li>`)
        .join("")}</ul>` +
      `<p style="margin:0 0 8px">Please pay by EFT and use this payment reference: <strong>${escapeHtml(input.paymentReference)}</strong></p>` +
      (bankLines.length > 0
        ? `<p style="margin:0 0 16px">${bankLines.map((l) => escapeHtml(l)).join("<br>")}</p>`
        : "") +
      `<p style="margin:0;color:#6b6457">${escapeHtml(NOT_VAT_REGISTERED)}</p>`,
  );
  return { to: input.to, subject: many ? INVOICES_SUBJECT : INVOICE_SUBJECT, text, html };
}

/** The job report PDF's file name for a visit date ("YYYY-MM-DD"): only safe characters, whatever is given. */
export function JOB_REPORT_PDF_NAME(date: string): string {
  return isValidDateString(date) ? `ACE-job-report-${date}.pdf` : "ACE-job-report.pdf";
}

/**
 * The email sent with a job report PDF attached (by the caller). The subject is fixed; the property and the
 * date are in the body only. With a link, it says where to see the photos and for how long the link works.
 * `linkUrl` must be one http or https address (anything else is refused).
 */
export function jobReportEmail(input: {
  to: string;
  propertyLabel: string;
  dateLabel: string;
  linkUrl: string | null;
}): EmailMessage {
  const link = input.linkUrl;
  if (link !== null && !isOneWebAddress(link)) {
    throw new RangeError("The link must be one web address.");
  }
  const property = oneLine(input.propertyLabel);
  const date = oneLine(input.dateLabel);
  const about = [property ? `for ${property}` : "", date ? `on ${date}` : ""]
    .filter((part) => part !== "")
    .join(" ");
  const intro = `Your job report from ACE Garden Services${about ? ` ${about}` : ""} is attached.`;
  const lasts = `(the link works for ${REPORT_LINK_DAYS} days)`;
  const text = [
    "Hello,",
    "",
    intro,
    ...(link ? ["", `View the photos here: ${link} ${lasts}`] : []),
    "",
    "ACE Garden Services",
  ].join("\n");
  const html = wrap(
    `<p style="margin:0 0 12px">Hello,</p>` +
      `<p style="margin:0 0 12px">${escapeHtml(intro)}</p>` +
      (link
        ? `<p style="margin:0">View the photos here: <a href="${escapeHtml(link)}" style="color:#22422e;font-weight:bold">${escapeHtml(link)}</a> ${escapeHtml(lasts)}</p>`
        : ""),
  );
  return { to: input.to, subject: JOB_REPORT_SUBJECT, text, html };
}
