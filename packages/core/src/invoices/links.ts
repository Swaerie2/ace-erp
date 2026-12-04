import { createHash } from "node:crypto";
import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { generateLinkToken } from "../quotes/token";
import {
  INVOICE_MESSAGES,
  lockCustomersInOrder,
  lockInvoiceRows,
  logInvoiceEvent,
  type InvoiceStore,
} from "./store";
import { MAX_ACTIVE_INVOICE_LINKS, invoiceLinkExpiry } from "./whatsapp";

/** Sentences the app compares against as well as shows. */
export const INVOICE_LINK_MESSAGES = {
  notIssued: "A link can only be made for an issued invoice.",
  billToInactive:
    "The customer this invoice is billed to is archived or anonymised, so no link can be made.",
  customerAnonymised: "This customer has been anonymised, so no link can be made.",
} as const;

/**
 * The stored form of a private invoice link token: SHA-256 as hex. Only this is kept; the token itself is
 * shown to staff once and never stored, logged or audited.
 */
export function hashInvoiceLinkToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

/** A link that still works at `now`: not revoked and not yet expired (exactly at expiresAt it has expired). */
const activeWhere = (invoiceId: string, now: Date) => ({
  invoiceId,
  revokedAt: null,
  expiresAt: { gt: now },
});

async function readInvoice(store: InvoiceStore, id: string) {
  const inv = await store.invoice.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      customerId: true,
      billToCustomerId: true,
      customer: { select: { anonymisedAt: true } },
      billTo: { select: { status: true, anonymisedAt: true } },
    },
  });
  if (!inv) throw new DomainError(INVOICE_MESSAGES.notFound);
  return inv;
}

/** Throws a plain sentence unless a link may be made for this invoice now. */
function checkLinkable(inv: Awaited<ReturnType<typeof readInvoice>>): void {
  if (inv.status !== "ISSUED") throw new DomainError(INVOICE_LINK_MESSAGES.notIssued);
  if (inv.billTo.anonymisedAt || inv.billTo.status === "ARCHIVED") {
    throw new DomainError(INVOICE_LINK_MESSAGES.billToInactive);
  }
  // A link for an anonymised work customer would never open (resolveInvoiceLink refuses it).
  if (inv.customer.anonymisedAt) throw new DomainError(INVOICE_LINK_MESSAGES.customerAnonymised);
}

/**
 * Makes a new private link for an issued invoice and returns its token ONCE (the caller builds the URL and
 * shows or sends it; nothing else may keep it). Owner or manager. Earlier links keep working, but at most
 * MAX_ACTIVE_INVOICE_LINKS are active at once: the oldest active ones are revoked so that, with the new one,
 * no more than that remain. Lock order: the invoice's customers (sorted), then the invoice.
 * `now` is for tests; it is also the link's created time.
 */
export async function createInvoiceLink(
  store: InvoiceStore,
  actor: Actor,
  invoiceId: string,
  now: Date = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  assertRole(actor, MANAGEMENT);
  if (!isUuid(invoiceId)) throw new DomainError(INVOICE_MESSAGES.notFound);
  const id = invoiceId.toLowerCase();
  const first = await readInvoice(store, id);
  checkLinkable(first);
  await lockCustomersInOrder(store, [first.customerId, first.billToCustomerId]);
  await lockInvoiceRows(store, [id]);
  checkLinkable(await readInvoice(store, id));

  const active = await store.invoiceLink.findMany({
    where: activeWhere(id, now),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const excess = active.length - (MAX_ACTIVE_INVOICE_LINKS - 1);
  if (excess > 0) {
    const { count } = await store.invoiceLink.updateMany({
      where: { id: { in: active.slice(0, excess).map((l) => l.id) }, revokedAt: null },
      data: { revokedAt: now },
    });
    if (count > 0) await logInvoiceEvent(store, actor, "invoice.links_revoked", id, { count });
  }

  const token = generateLinkToken();
  const expiresAt = invoiceLinkExpiry(now);
  await store.invoiceLink.create({
    data: {
      invoiceId: id,
      tokenHash: hashInvoiceLinkToken(token),
      expiresAt,
      createdById: actor.id,
      createdAt: now,
    },
    select: { id: true },
  });
  await logInvoiceEvent(store, actor, "invoice.link_created", id, { invoiceId: id });
  return { token, expiresAt };
}

/**
 * Stops every active link of an invoice working ("Cancel all links"). Owner or manager. Works for an issued or
 * a void invoice (voiding does not revoke links). Nothing is written when there is no active link; otherwise
 * one audit line with the count. Lock order: the invoice's customers (sorted), then the invoice.
 */
export async function revokeInvoiceLinks(
  store: InvoiceStore,
  actor: Actor,
  invoiceId: string,
  now: Date = new Date(),
): Promise<{ revoked: number }> {
  assertRole(actor, MANAGEMENT);
  if (!isUuid(invoiceId)) throw new DomainError(INVOICE_MESSAGES.notFound);
  const id = invoiceId.toLowerCase();
  const inv = await readInvoice(store, id);
  // An anonymised customer's links were deleted with the anonymise; nothing is left to revoke.
  if (inv.customer.anonymisedAt || inv.billTo.anonymisedAt) return { revoked: 0 };
  // The locks come first (the same order as making a link), so a link being made at the same moment is
  // either finished before the count or waits for this to end: it cannot be missed when the count is zero.
  await lockCustomersInOrder(store, [inv.customerId, inv.billToCustomerId]);
  await lockInvoiceRows(store, [id]);
  if ((await store.invoiceLink.count({ where: activeWhere(id, now) })) === 0) return { revoked: 0 };
  const { count } = await store.invoiceLink.updateMany({
    where: activeWhere(id, now),
    data: { revokedAt: now },
  });
  if (count > 0) await logInvoiceEvent(store, actor, "invoice.links_revoked", id, { count });
  return { revoked: count };
}

export type InvoiceLinkStatus = {
  /** Links that work now (not revoked, not expired). */
  active: number;
  /** When the newest link (of any state) was made. */
  lastCreatedAt: Date | null;
  /** The earliest first view of any of the invoice's links. */
  firstViewedAt: Date | null;
  /** The latest view of any of the invoice's links. */
  lastViewedAt: Date | null;
};

/** The invoice's link state for the staff invoice page. Owner or manager. */
export async function getInvoiceLinkStatus(
  store: InvoiceStore,
  actor: Actor,
  invoiceId: string,
  now: Date = new Date(),
): Promise<InvoiceLinkStatus> {
  assertRole(actor, MANAGEMENT);
  if (!isUuid(invoiceId)) throw new DomainError(INVOICE_MESSAGES.notFound);
  const id = invoiceId.toLowerCase();
  const inv = await store.invoice.findUnique({ where: { id }, select: { id: true } });
  if (!inv) throw new DomainError(INVOICE_MESSAGES.notFound);
  const active = await store.invoiceLink.count({ where: activeWhere(id, now) });
  const agg = await store.invoiceLink.aggregate({
    where: { invoiceId: id },
    _max: { createdAt: true, lastViewedAt: true },
    _min: { firstViewedAt: true },
  });
  return {
    active,
    lastCreatedAt: agg._max.createdAt,
    firstViewedAt: agg._min.firstViewedAt,
    lastViewedAt: agg._max.lastViewedAt,
  };
}
