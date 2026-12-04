import { z } from "zod";
import { clientParty, recordAudit } from "../audit";
import { DomainError } from "../customers/access";
import { findEditableCustomerNarrow, lockCustomer } from "../customers/store";
import type { Db } from "../db";
import { sumLineCents } from "../invoices/money";
import { reportPaymentSchema, type ReportPaymentInput } from "../invoices/schemas";
import { INVOICE_MESSAGES, isUniqueViolationOf } from "../invoices/store";
import { checkRateLimit } from "../quotes/public";
import { fromDateString, todaySA } from "../quotes/reference";
import { hashEmail } from "./email-address";
import { portalInvoiceVisibility } from "./invoices";
import { loadPortalScope, type PortalScope } from "./scope";
import type { PortalStore } from "./store";

/** What the client is told. Plain words; nothing here depends on whether another person's invoice exists. */
export const REPORT_PAYMENT_MESSAGES = {
  notFound: INVOICE_MESSAGES.notFound,
  notPayer: "Only the client this invoice is billed to can tell us it has been paid.",
  cancelled: "This invoice has been cancelled.",
  paid: "This invoice is already paid.",
  alreadyWaiting:
    "You have already told us you paid this invoice. We will confirm it once we see it in the bank.",
  future: "The date cannot be in the future.",
  beforeIssue: "The date cannot be before the invoice date.",
  tooMany: "Too many attempts. Please wait ten minutes and try again.",
} as const;

const M = REPORT_PAYMENT_MESSAGES;

export type ReportPaymentResult =
  { outcome: "REPORTED"; alertTo: string | null } | { outcome: "REFUSED"; message: string };

const WAITING_INDEX = "payment_reports_one_waiting_per_invoice";

/**
 * True only when the database refused a second WAITING report for the same invoice (two taps at once: the
 * partial unique index is the backstop for the check). Any other unique error is NOT this one.
 */
export function isWaitingReportDuplicate(error: unknown): boolean {
  return isUniqueViolationOf(error, WAITING_INDEX, "invoiceId");
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

const refused = (message: string): ReportPaymentResult => ({ outcome: "REFUSED", message });

/** Runs `fn` as one transaction: opens one on the plain portal connection, or runs inside a caller's (tests). */
async function inOneTransaction<T>(
  store: PortalStore,
  fn: (tx: PortalStore) => Promise<T>,
): Promise<T> {
  const client = store as Partial<Pick<Db, "$transaction">>;
  if (typeof client.$transaction === "function") {
    return client.$transaction((tx) => fn(tx), { timeout: 15_000, maxWait: 10_000 });
  }
  return fn(store);
}

type Reportable = { invoiceId: string; billToCustomerId: string; contactId: string };

/**
 * Reads the invoice (restricted by portalInvoiceVisibility inside the query, the same rule as the invoice
 * page) and checks every rule of decision 3. The balance uses the same maths as getPortalInvoice: the total
 * less the allocations of payments that are not voided. Called once unlocked and again under the lock.
 */
async function checkReportable(
  store: PortalStore,
  scope: PortalScope,
  invoiceId: string,
  paidOn: string,
): Promise<{ ok: true; found: Reportable } | { ok: false; message: string }> {
  const inv = await store.invoice.findFirst({
    where: { AND: [{ id: invoiceId }, portalInvoiceVisibility(scope)] },
    select: {
      id: true,
      status: true,
      billToCustomerId: true,
      issuedAt: true,
      totalCents: true,
      lines: { select: { amountCents: true } },
      allocations: { where: { payment: { voidedAt: null } }, select: { amountCents: true } },
    },
  });
  if (!inv) return { ok: false, message: M.notFound };
  // The paying party: the person's own contact at the bill-to customer (a trustee of an agency-billed complex
  // sees the invoice but does not pay it).
  const contact = scope.contacts.find((c) => c.customerId === inv.billToCustomerId);
  if (!contact) return { ok: false, message: M.notPayer };
  if (inv.status !== "ISSUED") return { ok: false, message: M.cancelled };
  const totalCents = inv.totalCents ?? sumLineCents(inv.lines);
  const paidCents = inv.allocations.reduce((t, a) => t + a.amountCents, 0);
  if (totalCents - paidCents <= 0) return { ok: false, message: M.paid };
  const waiting = await store.paymentReport.findFirst({
    where: { invoiceId: inv.id, status: "WAITING" },
    select: { id: true },
  });
  if (waiting) return { ok: false, message: M.alreadyWaiting };
  if (inv.issuedAt && paidOn < todaySA(inv.issuedAt)) return { ok: false, message: M.beforeIssue };
  return {
    ok: true,
    found: { invoiceId: inv.id, billToCustomerId: inv.billToCustomerId, contactId: contact.id },
  };
}

/**
 * "I have paid": the paying party says when they paid and with which bank reference (decision 3 of the 5b
 * spec). Only on an ISSUED invoice the person may see (portalInvoiceVisibility) whose bill-to customer has a
 * contact of their own, while money is still owed and no report is waiting; the date is not in the future
 * (South African today) and not before the invoice date.
 *
 * Every try counts against a per-person limit (the "act" window, keyed by the hashed email), committed on its
 * own BEFORE the action transaction so a refused try still counts. The transaction locks the bill-to customer,
 * recomputes the scope from live data (access removed, an anonymise, or a complex moved since the request
 * began is refused here), checks again and inserts the report with named columns only. The audit line holds
 * fixed words and the invoice id, never the reference or the email; the actor is the paying customer.
 *
 * Sends nothing: on success it returns `alertTo` (the staff alert address, or null when none is set), and
 * the CALLER sends the alert after this returns (a failed email never undoes the report).
 */
export async function reportPayment(
  store: PortalStore,
  scope: PortalScope,
  invoiceId: string,
  input: ReportPaymentInput,
  opts: { now?: Date } = {},
): Promise<ReportPaymentResult> {
  const now = opts.now ?? new Date();
  const limit = await checkRateLimit(store, "act", hashEmail(scope.email.trim().toLowerCase()), {
    now,
  });
  if (!limit.allowed) return refused(M.tooMany);

  // The caller parses the form with the same schema; parsing again keeps a raw value from reaching the table.
  const parsed = reportPaymentSchema.safeParse(input);
  if (!parsed.success) return refused(parsed.error.issues[0]?.message ?? M.notFound);
  const { paidOn, reference } = parsed.data;
  if (!isUuid(invoiceId)) return refused(M.notFound);
  if (paidOn > todaySA(now)) return refused(M.future);
  const id = invoiceId.toLowerCase();

  const first = await checkReportable(store, scope, id, paidOn);
  if (!first.ok) return refused(first.message);

  let result: ReportPaymentResult;
  try {
    result = await inOneTransaction(store, async (tx): Promise<ReportPaymentResult> => {
      try {
        await findEditableCustomerNarrow(tx, first.found.billToCustomerId);
        await lockCustomer(tx, first.found.billToCustomerId);
      } catch (error) {
        // Anonymised or gone since the unlocked read: looks exactly like a missing invoice.
        if (error instanceof DomainError) return refused(M.notFound);
        throw error;
      }
      const fresh = await loadPortalScope(tx, scope.email);
      if (!fresh) return refused(M.notFound);
      const again = await checkReportable(tx, fresh, id, paidOn);
      if (!again.ok) return refused(again.message);

      await tx.paymentReport.create({
        data: {
          invoiceId: again.found.invoiceId,
          reportedByContactId: again.found.contactId,
          paidOn: fromDateString(paidOn),
          reference,
          status: "WAITING",
        },
        // Never a create without a select: the portal role may read only some columns back.
        select: { id: true },
      });
      const party = clientParty(again.found.billToCustomerId);
      await recordAudit(tx, {
        actorType: party.actorType,
        ...(party.actorId ? { actorId: party.actorId } : {}),
        action: "invoice.payment_reported",
        entityType: "invoice",
        entityId: again.found.invoiceId,
        after: { invoiceId: again.found.invoiceId },
      });
      return { outcome: "REPORTED", alertTo: null };
    });
  } catch (error) {
    // Two taps at once: the other tap's report was committed between our check and our insert.
    if (isWaitingReportDuplicate(error)) return refused(M.alreadyWaiting);
    throw error;
  }
  if (result.outcome !== "REPORTED") return result;

  const settings = await store.invoiceSettings.findUnique({
    where: { id: "singleton" },
    select: { id: true, alertEmail: true },
  });
  const alertTo = settings?.alertEmail.trim() ?? "";
  return { outcome: "REPORTED", alertTo: alertTo === "" ? null : alertTo };
}
