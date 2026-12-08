// Sending the job report: an email with the PDF attached (and, when the portal address is known, a private
// link to see the photos larger) to the contacts ticked "Receives job reports" at the property's customer
// and its managing agency. Sent after completion is saved; a failed email never undoes completion.
//
// The send is claimed first: the report state goes to FAILED by a conditional update before anything is
// sent, so only one send runs at a time and a crash part way shows "Report not sent". Pass the normal
// connection as the store, never a transaction (each step must be saved as it happens, and no transaction
// may stay open while emails go out). Just before the emails go, one short transaction takes the visit lock,
// reads the customer again and makes the private link: a customer anonymised or archived meanwhile gets no
// email and no link (anonymising takes the same lock and deletes the links). Audit lines hold counts and fixed words only: never an address, a
// name, a property or a link token.
//
// Everything the email carries (the report, the logo, the photos) is read here, after the one access check,
// with internal loaders that have no check of their own. The app only supplies the PDF renderer.

import { z } from "zod";
import { loadLogoForPdf, type PdfLogo } from "../company/profile";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { isOneWebAddress } from "../invoices/whatsapp";
import type { TxRunner } from "../portal/access";
import { checkAttachments, type EmailAttachment, type EmailMessage } from "../portal/email/send";
import { JOB_REPORT_PDF_NAME, jobReportEmail } from "../portal/email/templates";
import { toDateString } from "../quotes/reference";
import { requireVisitAccess, type JobActor } from "./access";
import type { ReportSendStatusValue, VisitStatusValue } from "./labels";
import { mintReportLink } from "./links";
import {
  buildJobReport,
  readJobReportRows,
  readPdfPhotos,
  reportPhotoSizes,
  selectPdfPhotos,
  type JobReportDocument,
} from "./report";
import type { PhotoStorage } from "./storage";
import { JOB_MESSAGES, lockVisits, logJobEvent, type JobAuditActor, type JobStore } from "./store";

/** What sending a report needs. Works with the normal connection (see the note at the top). */
export type JobReportStore = JobStore & Pick<Db, "contact" | "reportLink" | "companyLogo">;

/**
 * Draws the report PDF (the app passes the JobReportPdf renderer; core never imports the UI). `photos` holds
 * the small picture of each photo to draw; `omitted` counts the report's photos left out.
 */
export type JobReportRender = (
  doc: JobReportDocument,
  logo: PdfLogo | null,
  photos: ReadonlyMap<string, Uint8Array>,
  omitted: number,
) => Promise<Uint8Array>;

export type JobReportDeps = {
  /** The normal connection, never a transaction. */
  store: JobReportStore;
  /** Runs the one short transaction of a send (the visit lock, the customer read again, the link). */
  runTx: TxRunner;
  send: (message: EmailMessage) => Promise<void>;
  /** Where the photo files are; only the small files of the photos chosen for the PDF are read. */
  storage: PhotoStorage;
  render: JobReportRender;
  /** The portal address the private link is built on (`<linkBase>/r/<token>`), or null for no link. */
  linkBase: string | null;
};

/**
 * Fixed words stored in the audit line of a report that was not sent. "customer": the customer was archived
 * or anonymised while the report was being prepared, so nothing was sent.
 */
export type JobReportFailReason = "attachment" | "prepare" | "send" | "customer";

export type JobReportOutcome =
  | { kind: "sent"; recipients: number; failedRecipients: number }
  | { kind: "no_recipients" }
  | { kind: "failed"; reason: JobReportFailReason }
  /** Not sent this time: the job is not completed, or its report was already sent or is being sent. */
  | { kind: "skipped" };

export const JOB_REPORT_MESSAGES = {
  notCompleted: "Only a completed job has a report to send.",
} as const;

const isUuid = (value: string) => z.uuid().safeParse(value).success;

/**
 * The addresses a visit's report goes to: contacts ticked "Receives job reports" with an email, of the
 * property's customer and of its managing agency, each only while that customer is neither archived nor
 * anonymised. The customer's contacts come first; each address appears once (compared in lowercase).
 * No access check: for this module only, never a barrel.
 */
export async function jobReportRecipients(
  store: Pick<Db, "visit" | "contact">,
  visitId: string,
): Promise<string[]> {
  const visit = await store.visit.findUnique({
    where: { id: visitId },
    select: { property: { select: { customer: { select: { id: true, managedById: true } } } } },
  });
  if (!visit) return [];
  const { customer } = visit.property;
  const order = [customer.id, ...(customer.managedById ? [customer.managedById] : [])];
  const contacts = await store.contact.findMany({
    where: {
      customerId: { in: order },
      receivesJobReports: true,
      email: { not: null },
      customer: { archivedAt: null, anonymisedAt: null },
    },
    orderBy: { id: "asc" },
    select: { customerId: true, email: true },
  });
  contacts.sort((a, b) => order.indexOf(a.customerId) - order.indexOf(b.customerId));
  const seen = new Set<string>();
  const emails: string[] = [];
  for (const c of contacts) {
    const email = c.email?.trim() ?? "";
    const key = email.toLowerCase();
    if (email === "" || seen.has(key)) continue;
    seen.add(key);
    emails.push(email);
  }
  return emails;
}

/** Writes the audit line; a failure to write it is logged with fixed words and never thrown. */
async function audit(
  store: JobReportStore,
  who: JobAuditActor,
  visitId: string,
  action: "visit.report_sent" | "visit.report_failed",
  after: Record<string, number | string | boolean>,
): Promise<void> {
  try {
    await logJobEvent(store, who, action, "visit", visitId, after);
  } catch {
    console.error("A job report result could not be saved.");
  }
}

/** Stores the report state; a failure is logged with fixed words and never thrown. */
async function setReportState(
  store: JobReportStore,
  visitId: string,
  data: { reportStatus: "SENT"; reportSentAt: Date } | { reportStatus: "NO_RECIPIENTS" },
): Promise<void> {
  try {
    await store.visit.updateMany({ where: { id: visitId }, data });
  } catch {
    console.error("A job report result could not be saved.");
  }
}

/**
 * The report PDF as an attachment: the logo, the small photos chosen to fit the email (a photo whose file is
 * not in the storage is left out and counted as omitted) and the app's renderer.
 */
async function reportPdf(
  deps: JobReportDeps,
  visitId: string,
  rows: NonNullable<Awaited<ReturnType<typeof readJobReportRows>>>,
  doc: JobReportDocument,
): Promise<EmailAttachment> {
  const logo = await loadLogoForPdf(deps.store);
  const chosen = selectPdfPhotos(doc.groups, reportPhotoSizes(rows, doc));
  const { photos, missing } = await readPdfPhotos(deps.storage, visitId, chosen.include);
  const content = await deps.render(doc, logo, photos, chosen.omitted + missing);
  return { filename: JOB_REPORT_PDF_NAME(toDateString(rows.date)), content };
}

/**
 * Sends a claimed report (its state is already FAILED). Never throws: every problem ends as an outcome and
 * an audit line with fixed words and counts.
 */
async function sendClaimed(
  deps: JobReportDeps,
  who: JobAuditActor,
  visitId: string,
  now: Date,
  resent: boolean,
): Promise<JobReportOutcome> {
  const { store } = deps;
  const extra: Record<string, boolean> = resent ? { resent: true } : {};
  const failed = async (
    reason: JobReportFailReason,
    counts: Record<string, number> = {},
  ): Promise<JobReportOutcome> => {
    await audit(store, who, visitId, "visit.report_failed", { reason, ...counts, ...extra });
    return { kind: "failed", reason };
  };

  let linkId: string | null = null;
  try {
    const recipients = await jobReportRecipients(store, visitId);
    if (recipients.length === 0) {
      await setReportState(store, visitId, { reportStatus: "NO_RECIPIENTS" });
      await audit(store, who, visitId, "visit.report_failed", {
        reason: "no_recipients",
        ...extra,
      });
      return { kind: "no_recipients" };
    }

    const rows = await readJobReportRows(store, visitId);
    if (!rows) return await failed("prepare");
    const doc = buildJobReport(rows);

    let attachment: EmailAttachment;
    try {
      attachment = await reportPdf(deps, visitId, rows, doc);
      checkAttachments([attachment]);
    } catch {
      console.error("A job report PDF could not be made for an email.");
      return await failed("attachment");
    }

    let linkUrl: string | null = null;
    const base = deps.linkBase?.replace(/\/+$/, "") ?? null;
    if (base !== null && !isOneWebAddress(base)) return await failed("prepare");
    const locked = await deps.runTx((tx) => lockAndLink(tx, who, visitId, now, base !== null));
    if (locked === null) return await failed("customer");
    if (locked.link !== null && base !== null) {
      linkId = locked.link.id;
      linkUrl = `${base}/r/${locked.link.token}`;
    }

    const content = { propertyLabel: doc.propertyLabel, dateLabel: doc.dateLabel };
    let sent = 0;
    for (const to of recipients) {
      // Put together outside the send's catch, so a problem here is "prepare", not a refused address.
      const message: EmailMessage = {
        ...jobReportEmail({ to, ...content, linkUrl }),
        attachments: [attachment],
      };
      try {
        await deps.send(message);
        sent += 1;
      } catch {
        // Fixed words only: never the error (it may hold the address) or the address itself.
        console.error("A job report email could not be sent.");
      }
    }

    const failedRecipients = recipients.length - sent;
    if (sent === 0) {
      await revokeUnused(store, linkId, now);
      return await failed("send", { recipients: 0, failedRecipients });
    }
    await setReportState(store, visitId, { reportStatus: "SENT", reportSentAt: now });
    await audit(store, who, visitId, "visit.report_sent", {
      recipients: sent,
      ...(failedRecipients > 0 ? { failedRecipients } : {}),
      link: linkUrl !== null,
      ...extra,
    });
    return { kind: "sent", recipients: sent, failedRecipients };
  } catch {
    console.error("A job report email could not be prepared.");
    await revokeUnused(store, linkId, now);
    return await failed("prepare");
  }
}

/**
 * Inside the send's one short transaction: takes the visit lock (after anonymising, or waited for by it), reads
 * the customer again and, when `withLink`, makes the private link. Null when the customer is now archived or
 * anonymised (or the visit is gone): nothing may be sent. Lock order: the visit only.
 */
async function lockAndLink(
  tx: Pick<Db, "visit" | "reportLink" | "auditLog">,
  who: JobAuditActor,
  visitId: string,
  now: Date,
  withLink: boolean,
): Promise<{ link: { id: string; token: string } | null } | null> {
  await lockVisits(tx, [visitId]);
  const visit = await tx.visit.findUnique({
    where: { id: visitId },
    select: {
      property: {
        select: { customer: { select: { status: true, archivedAt: true, anonymisedAt: true } } },
      },
    },
  });
  if (!visit) return null;
  const { customer } = visit.property;
  if (customer.anonymisedAt || customer.archivedAt || customer.status === "ARCHIVED") return null;
  if (!withLink) return { link: null };
  const link = await mintReportLink(tx, who, visitId, now);
  return { link: { id: link.id, token: link.token } };
}

/** Cancels a link nobody was sent. A failure is logged with fixed words and never thrown. */
async function revokeUnused(store: JobReportStore, linkId: string | null, now: Date) {
  if (linkId === null) return;
  try {
    await store.reportLink.updateMany({
      where: { id: linkId, revokedAt: null },
      data: { revokedAt: now },
    });
  } catch {
    console.error("An unused job report link could not be cancelled.");
  }
}

/**
 * Emails the report of a job just completed, once. Whoever may read the job may send it (the access check
 * throws as usual); after that it never throws for an email problem. Only a completed visit whose report
 * was never sent is claimed; anything else is "skipped". No ticked address: NO_RECIPIENTS. Otherwise one
 * private link (when `linkBase` is given) and one email per address with the PDF: SENT with `reportSentAt`
 * when any address took it, else FAILED. A customer archived or anonymised while the report was being
 * prepared gets nothing (FAILED, reason "customer", no link). `now` is for tests.
 */
export async function deliverJobReport(
  deps: JobReportDeps,
  who: JobActor,
  visitId: string,
  now: Date = new Date(),
): Promise<JobReportOutcome> {
  const visit = await requireVisitAccess(deps.store, who, visitId, { mode: "read", now });
  const { count } = await deps.store.visit.updateMany({
    where: { id: visit.id, status: "COMPLETED", reportStatus: "NOT_SENT" },
    data: { reportStatus: "FAILED" },
  });
  if (count !== 1) return { kind: "skipped" };
  return sendClaimed(deps, who, visit.id, now, false);
}

/**
 * "Send" or "Resend" in the office: emails the report of a completed job again, whatever its report state,
 * with a new private link. Owner or manager. Refuses an unknown or unfinished job; after that it never
 * throws for an email problem. "skipped" when the visit changed at the same moment (try again).
 */
export async function resendJobReport(
  deps: JobReportDeps,
  actor: Actor,
  visitId: string,
  now: Date = new Date(),
): Promise<JobReportOutcome> {
  assertRole(actor, MANAGEMENT);
  if (!isUuid(visitId)) throw new DomainError(JOB_MESSAGES.visitNotFound);
  const id = visitId.toLowerCase();
  const visit = await deps.store.visit.findUnique({
    where: { id },
    select: { status: true, updatedAt: true },
  });
  if (!visit) throw new DomainError(JOB_MESSAGES.visitNotFound);
  if (visit.status !== "COMPLETED") throw new DomainError(JOB_REPORT_MESSAGES.notCompleted);
  // The claim: only the one who still sees the visit as it was read sets it (every update moves updatedAt).
  const { count } = await deps.store.visit.updateMany({
    where: { id, status: "COMPLETED", updatedAt: visit.updatedAt },
    data: { reportStatus: "FAILED" },
  });
  if (count !== 1) return { kind: "skipped" };
  return sendClaimed(deps, actor, id, now, true);
}

/** What the office job page shows about a job's report email. */
export type JobReportState = {
  /** The visit date, "YYYY-MM-DD". */
  date: string;
  visitStatus: VisitStatusValue;
  reportStatus: ReportSendStatusValue;
  reportSentAt: Date | null;
  /** How many addresses the report would go to now (ticked contacts with an email). Never the addresses. */
  recipients: number;
  /** The property's customer, for a link to its contacts. */
  customerId: string;
};

/**
 * The report email state of a job, for the office job page and its PDF route. Owner or manager. Only the
 * number of addresses is returned, never the addresses. Nothing is written.
 */
export async function getJobReportState(
  store: Pick<Db, "visit" | "contact">,
  actor: Actor,
  visitId: string,
): Promise<JobReportState> {
  assertRole(actor, MANAGEMENT);
  if (!isUuid(visitId)) throw new DomainError(JOB_MESSAGES.visitNotFound);
  const id = visitId.toLowerCase();
  const visit = await store.visit.findUnique({
    where: { id },
    select: {
      date: true,
      status: true,
      reportStatus: true,
      reportSentAt: true,
      property: { select: { customerId: true } },
    },
  });
  if (!visit) throw new DomainError(JOB_MESSAGES.visitNotFound);
  const recipients = (await jobReportRecipients(store, id)).length;
  return {
    date: toDateString(visit.date),
    visitStatus: visit.status,
    reportStatus: visit.reportStatus,
    reportSentAt: visit.reportSentAt,
    recipients,
    customerId: visit.property.customerId,
  };
}
