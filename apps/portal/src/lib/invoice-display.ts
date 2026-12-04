import { formatDateSA, fromDateString, type InvoiceDocument } from "@ace/core";
import type { PortalInvoiceStatus } from "@ace/core/portal";

// What a client reads about an invoice's status. Staff say "Void"; a client is told "Cancelled".

export const INVOICE_STATUS_LABELS: Record<PortalInvoiceStatus, string> = {
  UNPAID: "Unpaid",
  PART_PAID: "Part paid",
  OVERDUE: "Overdue",
  PAID: "Paid",
  VOID: "Cancelled",
};

export const INVOICE_STATUS_STYLES: Record<PortalInvoiceStatus, string> = {
  UNPAID: "bg-forest text-cream",
  PART_PAID: "bg-ochre/20 text-charcoal",
  OVERDUE: "bg-red-50 text-red-800 ring-1 ring-red-200",
  PAID: "bg-forest/10 text-forest",
  VOID: "bg-charcoal/10 text-charcoal",
};

const CANCELLED_BANNER = "This invoice has been cancelled. Nothing is owed on it.";

/** A cancelled or paid invoice is not waiting on a due date, so none is shown for it. */
const showsDueDate = (status: PortalInvoiceStatus): boolean =>
  status !== "VOID" && status !== "PAID";

/**
 * The invoice document as a client sees it: a void invoice reads "Cancelled" (the shared document says
 * "voided", which is staff wording). A cancelled invoice shows no due date (nothing is owed on it); a paid invoice keeps
 * it, as the client's record. Everything else is unchanged. Used for the screen and the PDF.
 */
export function clientInvoiceDoc(doc: InvoiceDocument): InvoiceDocument {
  const base = doc.status === "VOID" ? { ...doc, dueDate: null } : doc;
  if (doc.status !== "VOID") return base;
  return { ...base, statusLabel: INVOICE_STATUS_LABELS.VOID, banner: CANCELLED_BANNER };
}

/** "21 Nov 2026" from a YYYY-MM-DD string. */
export const dayLabel = (date: string): string => formatDateSA(fromDateString(date));

/** The due date in words, or null when none should be shown (cancelled and paid invoices). Never invents one. */
export const dueLabel = (dueOn: string | null, status: PortalInvoiceStatus): string | null => {
  if (!showsDueDate(status)) return null;
  return dueOn === null
    ? "No due date"
    : `${status === "OVERDUE" ? "Was due" : "Due"} ${dayLabel(dueOn)}`;
};
