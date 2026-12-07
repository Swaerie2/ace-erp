"use server";

import {
  addCorrection,
  buildReportWhatsAppMessage,
  correctionInputFromForm,
  createReportLink,
  DomainError,
  ForbiddenError,
  getDb,
  getJobReportState,
  inTx,
  JOB_MESSAGES,
  JOB_REPORT_MESSAGES,
  loadJobReport,
  MANAGEMENT,
  REPORT_LINK_MESSAGES,
  reportWhatsAppContacts,
  resendJobReport,
  revokeReportLinks,
  whatsappUrl,
  type JobReportOutcome,
} from "@ace/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { failure, formValues, type FormState } from "@/lib/form";
import { jobReportDeps } from "@/lib/job-report";
import { getPrivateLinkBase } from "@/lib/portal-url";
import { jobNoticeCode } from "../../notices";

// The office job page's buttons. Owner and manager. Only fixed codes go in the address bar; audit lines are
// written by core with fixed words, ids and counts.

const idSchema = z.uuid();
const BAD_REQUEST = "Something went wrong. Refresh the page and try again.";

async function managementActor() {
  return toActor(await requireStaff(MANAGEMENT));
}

/**
 * For buttons that cannot show an error themselves: the report and link refusals get their own codes, the
 * rest go through the job screens' `jobNoticeCode` (a refused role goes to /forbidden). Call from a catch.
 */
function codeFor(error: unknown): string {
  if (error instanceof DomainError) {
    if (error.message === JOB_REPORT_MESSAGES.notCompleted) return "not-completed";
    if (error.message === REPORT_LINK_MESSAGES.notCompleted) return "not-completed";
    if (error.message === REPORT_LINK_MESSAGES.customerInactive) return "customer-inactive";
  }
  return jobNoticeCode(error);
}

/** "Add correction" on a completed job. The job record itself never changes. */
export async function addCorrectionAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await managementActor();
  const values = formValues(formData);
  const visitId = idSchema.safeParse(values.visitId);
  if (!visitId.success) return { error: BAD_REQUEST, nonce: Date.now() };
  const parsed = correctionInputFromForm(values);
  if (!parsed.ok) {
    const { form, ...fieldErrors } = parsed.fieldErrors;
    return {
      error: form ?? "Check the box marked below.",
      fieldErrors,
      values,
      nonce: Date.now(),
    };
  }
  try {
    await inTx((tx) => addCorrection(tx, actor, visitId.data, parsed.input.text));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`/jobs/visits/${visitId.data}?notice=correction-added`);
}

const OUTCOME_CODES: Record<JobReportOutcome["kind"], string> = {
  sent: "report-sent",
  no_recipients: "report-no-recipients",
  failed: "report-failed",
  skipped: "report-busy",
};

/**
 * "Send" or "Resend" the report email, with a new private link. It runs while the button waits, so the
 * page can say how it went. A send failure never throws (core records it); only a refusal does.
 */
export async function sendJobReportAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const id = idSchema.safeParse(formData.get("visitId"));
  if (!id.success) redirect("/jobs");
  let code: string;
  try {
    const outcome = await resendJobReport(jobReportDeps(), actor, id.data);
    code =
      outcome.kind === "sent" && outcome.failedRecipients > 0
        ? "report-sent-partly"
        : OUTCOME_CODES[outcome.kind];
  } catch (error) {
    code = codeFor(error);
  }
  redirect(`/jobs/visits/${id.data}?notice=${code}`);
}

/** "Cancel all links" for a job. */
export async function revokeReportLinksAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const id = idSchema.safeParse(formData.get("visitId"));
  if (!id.success) redirect("/jobs");
  let code = "links-cancelled";
  try {
    const { revoked } = await inTx((tx) => revokeReportLinks(tx, actor, id.data));
    if (revoked === 0) code = "links-none";
  } catch (error) {
    code = codeFor(error);
  }
  redirect(`/jobs/visits/${id.data}?notice=${code}`);
}

// --- WhatsApp ------------------------------------------------------------------------------------

/**
 * What the WhatsApp button gets back: the address to open (WhatsApp with the message ready) or one fixed
 * sentence. Nothing else ever crosses to the browser: no token, no phone number, no separate message text.
 */
export type ReportWhatsAppResult = { url: string } | { error: string };

const WHATSAPP_FAILED =
  "The WhatsApp message could not be prepared. Refresh the page and try again.";
const WHATSAPP_NO_PORTAL =
  "The client portal address is not set up on this server, so no link can be made. Ask the owner to check it.";
/** Core sentences that are fixed words (no names or numbers in them), so they can be shown as they are. */
const SHOWABLE_LINK_MESSAGES: ReadonlySet<string> = new Set([
  ...Object.values(REPORT_LINK_MESSAGES),
  JOB_MESSAGES.visitNotFound,
]);

/** Turns a failure into one fixed sentence. Logs a fixed phrase only: no text, token or number. */
function whatsappFailure(error: unknown): ReportWhatsAppResult {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (error instanceof DomainError && SHOWABLE_LINK_MESSAGES.has(error.message)) {
    return { error: error.message };
  }
  console.error("A WhatsApp job report link could not be made.");
  return { error: WHATSAPP_FAILED };
}

/** A made-up token of the real length (43 characters), for a dry run before any real link exists. */
const SAMPLE_TOKEN = "x".repeat(43);

/**
 * "Send on WhatsApp": makes a private link for the job's report and returns the wa.me address with the
 * message ready. Everything is checked again here, whatever the page showed: the job must be completed, the
 * contact must belong to the property's customer or its managing agency, have permission (`whatsappOk`) and a
 * usable cell number. The token, the message text and the phone number are never logged, audited or put in
 * an address bar: the only thing that leaves is the returned `url`, which the staff member's own browser
 * opens.
 */
export async function createReportLinkAction(
  visitIdText: string,
  contactIdText: string,
): Promise<ReportWhatsAppResult> {
  const actor = await managementActor();
  const visitId = idSchema.safeParse(visitIdText);
  const contactId = idSchema.safeParse(contactIdText);
  if (!visitId.success || !contactId.success) return { error: BAD_REQUEST };
  // Before anything is made: a link for an address that cannot be trusted would go to a client and not work.
  const base = getPrivateLinkBase();
  if (base === null) return { error: WHATSAPP_NO_PORTAL };
  try {
    const db = getDb();
    const state = await getJobReportState(db, actor, visitId.data);
    if (state.visitStatus !== "COMPLETED") return { error: REPORT_LINK_MESSAGES.notCompleted };
    // The contact must be one the page offers: a posted id from anywhere else is refused.
    const wanted = contactId.data.toLowerCase();
    const contacts = await reportWhatsAppContacts(db, actor, visitId.data);
    const contact = contacts.find((c) => c.id.toLowerCase() === wanted);
    if (!contact) {
      return { error: "That contact is not at this job's customer or its managing agency." };
    }
    if (!contact.whatsappOk) {
      return {
        error:
          "This contact has not agreed to WhatsApp messages yet. Tick it on the contact first.",
      };
    }
    const number = contact.usableNumber;
    if (number === null) {
      return {
        error:
          "This contact has no usable cell number. WhatsApp needs a South African cell number.",
      };
    }
    const loaded = await loadJobReport(db, actor, visitId.data);
    if (!loaded) return { error: WHATSAPP_FAILED };
    const message = {
      firstName: contact.name,
      businessName: loaded.doc.businessName,
      propertyLabel: loaded.doc.propertyLabel,
      dateLabel: loaded.doc.dateLabel,
    };
    // A dry run with a sample link: if the message cannot be built, no real link is made.
    buildReportWhatsAppMessage({ ...message, link: `${base}/r/${SAMPLE_TOKEN}` });
    const { token } = await inTx((tx) => createReportLink(tx, actor, visitId.data));
    const text = buildReportWhatsAppMessage({ ...message, link: `${base}/r/${token}` });
    revalidatePath(`/jobs/visits/${visitId.data}`);
    return { url: whatsappUrl(number, text) };
  } catch (error) {
    return whatsappFailure(error);
  }
}
