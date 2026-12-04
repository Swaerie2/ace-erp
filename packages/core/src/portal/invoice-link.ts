import type { Prisma } from "../generated/prisma/client";
import type { InvoiceDocument } from "../invoices/document";
import { hashInvoiceLinkToken } from "../invoices/links";
import { isLinkTokenShape } from "../quotes/token";
import { PORTAL_INVOICE_STATUSES, buildPortalInvoiceDocument } from "./invoices";
import type { PortalStore } from "./store";

/**
 * The private invoice link, portal side. These functions take NO scope: the unguessable token is the
 * authority, and it opens exactly one invoice. Every way a token can fail (wrong shape, unknown, revoked,
 * expired, a draft, an anonymised bill-to or work customer) gives the same null, so the page can only ever
 * say "not found". Rate limiting is the app's job (checkRateLimit with the hashed visitor address).
 */

/** The invoice may be shown through a link: issued or void (a void one shows as cancelled), never a draft, and
 * neither the bill-to nor the work customer is anonymised. */
const showableInvoice = (invoiceId: string): Prisma.InvoiceWhereInput => ({
  id: invoiceId,
  status: { in: [...PORTAL_INVOICE_STATUSES] },
  customer: { anonymisedAt: null },
  billTo: { anonymisedAt: null },
});

async function findLiveLink(
  store: PortalStore,
  token: string,
  now: Date,
): Promise<{ id: string; invoiceId: string } | null> {
  if (!isLinkTokenShape(token)) return null;
  const link = await store.invoiceLink.findUnique({
    where: { tokenHash: hashInvoiceLinkToken(token) },
    select: { id: true, invoiceId: true, expiresAt: true, revokedAt: true },
  });
  // Exactly at expiresAt the link has expired.
  if (!link || link.revokedAt !== null || link.expiresAt.getTime() <= now.getTime()) return null;
  const inv = await store.invoice.findFirst({
    where: showableInvoice(link.invoiceId),
    select: { id: true },
  });
  return inv ? { id: link.id, invoiceId: inv.id } : null;
}

/** The invoice a private link opens, or null for any token that does not work. */
export async function resolveInvoiceLink(
  store: PortalStore,
  token: string,
  now: Date = new Date(),
): Promise<{ invoiceId: string } | null> {
  const link = await findLiveLink(store, token, now);
  return link ? { invoiceId: link.invoiceId } : null;
}

export type InvoiceLinkView = {
  doc: InvoiceDocument;
  pdfName: string;
  /** Always false: "I have paid" needs the normal sign-in. */
  canReport: false;
};

/**
 * The invoice document behind a private link, built by the same builder as the signed-in invoice page (frozen
 * recipient, frozen bank and business details). It never offers "I have paid" and carries no report details.
 */
export async function getInvoiceViaLink(
  store: PortalStore,
  token: string,
  now: Date = new Date(),
): Promise<InvoiceLinkView | null> {
  const link = await findLiveLink(store, token, now);
  if (!link) return null;
  const built = await buildPortalInvoiceDocument(store, showableInvoice(link.invoiceId), now);
  if (!built) return null;
  return { doc: built.doc, pdfName: built.pdfName, canReport: false };
}

/**
 * Notes that a live link was opened: the first view once (only while it is still empty), the last view every
 * time (never moving it back to an older time). Conditional updates only, which return a count and no row (the portal role may not read the other
 * columns back). The app skips this for bots and link previews.
 */
export async function recordInvoiceLinkView(
  store: PortalStore,
  token: string,
  now: Date = new Date(),
): Promise<void> {
  const link = await findLiveLink(store, token, now);
  if (!link) return;
  const live = { id: link.id, revokedAt: null, expiresAt: { gt: now } };
  await store.invoiceLink.updateMany({
    where: { ...live, firstViewedAt: null },
    data: { firstViewedAt: now },
  });
  // Only ever moves forward: a request that carries an older time (clock skew, a slow request) cannot
  // set the last view back.
  await store.invoiceLink.updateMany({
    where: { ...live, OR: [{ lastViewedAt: null }, { lastViewedAt: { lt: now } }] },
    data: { lastViewedAt: now },
  });
}
