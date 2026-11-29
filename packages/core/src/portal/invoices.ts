import { z } from "zod";
import { DomainError } from "../customers/access";
import { formatCustomerNumber } from "../customers/number";
import type { Prisma } from "../generated/prisma/client";
import { formatMonthLabel } from "../invoices/dates";
import {
  buildInvoiceDocument,
  buildStatementDocument,
  type InvoiceDocument,
  type StatementDocument,
} from "../invoices/document";
import { formatBillingAddress, invoiceDisplayStatus, sumLineCents } from "../invoices/money";
import { formatInvoiceReference, invoicePdfFilename } from "../invoices/reference";
import { invoiceSnapshotSchema } from "../invoices/schemas";
import { buildStatementData, statementPeriodProblem } from "../invoices/statement-math";
import { allocatedByInvoice } from "../invoices/store";
import { toDateString, todaySA } from "../quotes/reference";
import { getLogoVersionForClient } from "./logo";
import type { PortalScope } from "./scope";
import type { PortalStore } from "./store";

/**
 * Invoices a client may see in the portal: issued and void. Drafts never (the portal role's policy hides them
 * too, but every query here still says so itself).
 */
export const PORTAL_INVOICE_STATUSES = ["ISSUED", "VOID"] as const;

export const PORTAL_INVOICES_PER_PAGE = 50;

const isUuid = (value: string) => z.uuid().safeParse(value).success;

/**
 * Which issued or void invoices the person sees, as a WHERE clause:
 * - the work was for one of their own customers; or
 * - one of their own customers pays it (the payer always sees what it pays, even after a complex it billed
 *   for has moved to another agency); or
 * - the work was for a complex they see through its agency AND the bill-to is in their scope (so when a
 *   complex moves from agency A to agency D, D's people do not see the old invoices billed to A).
 */
export function portalInvoiceVisibility(scope: PortalScope): Prisma.InvoiceWhereInput {
  return {
    status: { in: [...PORTAL_INVOICE_STATUSES] },
    OR: [
      { customerId: { in: [...scope.ownCustomerIds] } },
      { billToCustomerId: { in: [...scope.ownCustomerIds] } },
      {
        customerId: { in: [...scope.managedCustomerIds] },
        billToCustomerId: { in: [...scope.customerIds] },
      },
    ],
  };
}

/** "Paying party": the person has a contact of their own at the invoice's bill-to customer. */
const paysFor = (scope: PortalScope, billToCustomerId: string): boolean =>
  scope.contacts.some((c) => c.customerId === billToCustomerId);

const monthOf = (serviceMonth: Date | null): string | null =>
  serviceMonth ? toDateString(serviceMonth).slice(0, 7) : null;

export type PortalInvoiceStatus = "UNPAID" | "PART_PAID" | "OVERDUE" | "PAID" | "VOID";

/** The stored status is ISSUED or VOID here, so the display status is never DRAFT. */
function portalStatus(
  inv: { status: "ISSUED" | "VOID" | "DRAFT"; dueDate: Date | null },
  totalCents: number,
  paidCents: number,
  today: string,
): PortalInvoiceStatus {
  const status = invoiceDisplayStatus(
    {
      status: inv.status,
      totalCents,
      allocatedCents: paidCents,
      dueDate: inv.dueDate ? toDateString(inv.dueDate) : null,
    },
    today,
  );
  return status === "DRAFT" ? "UNPAID" : status;
}

export type PortalInvoiceRow = {
  id: string;
  reference: string;
  serviceMonthLabel: string | null;
  kind: "MONTHLY" | "ONCE_OFF";
  totalCents: number;
  paidCents: number;
  /** What is still owed; 0 on a paid or void invoice. */
  balanceCents: number;
  /** YYYY-MM-DD. The database requires it on an issued or void invoice; null only if it were ever missing. */
  dueOn: string | null;
  status: PortalInvoiceStatus;
  /** The person is the paying party and the invoice is issued with money still owed. */
  canReport: boolean;
  /** The paying party already told ACE they paid this invoice and staff have not resolved it yet. */
  reportWaiting: boolean;
};

export type PortalInvoiceGroup = {
  customerId: string;
  customerName: string;
  /**
   * True when the customer is not one of the person's own: a complex seen through its managing agency, or a
   * complex that has since moved away whose old invoices the person's customer paid for.
   */
  managed: boolean;
  invoices: PortalInvoiceRow[];
};

export type PortalInvoiceList = { groups: PortalInvoiceGroup[]; hasMore: boolean };

/**
 * The invoices the person may see (see portalInvoiceVisibility), newest first, 50 a page, grouped
 * by the customer the work was for (own customers first, then complexes, each by name). Paid, part paid and
 * overdue come from the same money rules as the staff screens: allocations of payments that are not voided.
 */
export async function listPortalInvoices(
  store: PortalStore,
  scope: PortalScope,
  opts: { page?: number; now?: Date } = {},
): Promise<PortalInvoiceList> {
  const asked = Math.floor(opts.page ?? 1);
  const page = Number.isFinite(asked) && asked >= 1 ? Math.min(asked, 10_000) : 1;
  const today = todaySA(opts.now ?? new Date());
  const rows = await store.invoice.findMany({
    where: portalInvoiceVisibility(scope),
    orderBy: [{ issuedAt: "desc" }, { numberYear: "desc" }, { numberSeq: "desc" }, { id: "desc" }],
    skip: (page - 1) * PORTAL_INVOICES_PER_PAGE,
    take: PORTAL_INVOICES_PER_PAGE + 1,
    select: {
      id: true,
      customerId: true,
      billToCustomerId: true,
      kind: true,
      serviceMonth: true,
      status: true,
      numberYear: true,
      numberSeq: true,
      issuedAt: true,
      dueDate: true,
      totalCents: true,
      lines: { select: { amountCents: true } },
    },
  });
  const hasMore = rows.length > PORTAL_INVOICES_PER_PAGE;
  const shown = rows.slice(0, PORTAL_INVOICES_PER_PAGE);
  if (shown.length === 0) return { groups: [], hasMore: false };

  // The names of the customers the visible invoices were for (a complex that has moved to another agency is
  // named on the invoices its old agency paid for, so this goes by the visible rows, not the scope).
  const customerIds = [...new Set(shown.map((r) => r.customerId))];
  const customers = await store.customer.findMany({
    where: { id: { in: customerIds } },
    select: { id: true, displayName: true },
  });
  const allocated = await allocatedByInvoice(
    store,
    shown.map((r) => r.id),
  );
  const askable = shown.filter((r) => r.status === "ISSUED" && paysFor(scope, r.billToCustomerId));
  const waiting =
    askable.length === 0
      ? []
      : await store.paymentReport.findMany({
          where: { invoiceId: { in: askable.map((r) => r.id) }, status: "WAITING" },
          select: { invoiceId: true },
        });
  const waitingIds = new Set(waiting.map((w) => w.invoiceId));
  const askableIds = new Set(askable.map((r) => r.id));

  const own = new Set(scope.ownCustomerIds);
  const groups = new Map<string, PortalInvoiceGroup>();
  for (const c of customers) {
    groups.set(c.id, {
      customerId: c.id,
      customerName: c.displayName,
      managed: !own.has(c.id),
      invoices: [],
    });
  }
  for (const r of shown) {
    const group = groups.get(r.customerId);
    if (!group) continue;
    const totalCents = r.totalCents ?? sumLineCents(r.lines);
    const paidCents = allocated.get(r.id) ?? 0;
    const status = portalStatus(r, totalCents, paidCents, today);
    const balanceCents = status === "VOID" ? 0 : Math.max(0, totalCents - paidCents);
    const month = monthOf(r.serviceMonth);
    group.invoices.push({
      id: r.id,
      reference: formatInvoiceReference(r) ?? "",
      serviceMonthLabel: month ? formatMonthLabel(month) : null,
      kind: r.kind,
      totalCents,
      paidCents,
      balanceCents,
      dueOn: r.dueDate ? toDateString(r.dueDate) : null,
      status,
      canReport: askableIds.has(r.id) && balanceCents > 0,
      reportWaiting: waitingIds.has(r.id),
    });
  }
  return {
    groups: [...groups.values()]
      .filter((g) => g.invoices.length > 0)
      .sort(
        (a, b) =>
          Number(a.managed) - Number(b.managed) ||
          a.customerName.localeCompare(b.customerName) ||
          (a.customerId < b.customerId ? -1 : 1),
      ),
    hasMore,
  };
}

/** The facts about the invoice behind a built document that the callers decide on. */
export type PortalInvoiceFacts = {
  id: string;
  status: "ISSUED" | "VOID";
  customerId: string;
  billToCustomerId: string;
  balanceCents: number;
};

/**
 * The document of one issued or void invoice matching `where`, built only from the columns the portal role may
 * read: the frozen recipient and frozen business and bank details (never the live settings), lines, and the
 * allocations of payments that are not voided. Null when nothing matches, when the match is a draft, or when
 * the frozen details are missing or broken (never live data instead).
 *
 * It takes no scope: the caller puts its own restriction in `where` (the signed-in scope, or a private link's
 * invoice id once the link is checked). Not exported from the portal barrel for that reason.
 */
export async function buildPortalInvoiceDocument(
  store: PortalStore,
  where: Prisma.InvoiceWhereInput,
  now: Date = new Date(),
): Promise<{ doc: InvoiceDocument; pdfName: string; invoice: PortalInvoiceFacts } | null> {
  const inv = await store.invoice.findFirst({
    where: { AND: [where, { status: { in: [...PORTAL_INVOICE_STATUSES] } }] },
    select: {
      id: true,
      customerId: true,
      billToCustomerId: true,
      kind: true,
      serviceMonth: true,
      status: true,
      numberYear: true,
      numberSeq: true,
      issuedAt: true,
      dueDate: true,
      totalCents: true,
      recipientName: true,
      recipientAddress: true,
      bankSnapshot: true,
      customer: { select: { displayName: true } },
      lines: {
        orderBy: { sortOrder: "asc" },
        select: { id: true, kind: true, description: true, amountCents: true },
      },
      allocations: { where: { payment: { voidedAt: null } }, select: { amountCents: true } },
    },
  });
  if (!inv || inv.status === "DRAFT") return null;
  const reference = formatInvoiceReference(inv);
  const snapshot = invoiceSnapshotSchema.safeParse(inv.bankSnapshot);
  if (reference === null || !snapshot.success) return null;

  const today = todaySA(now);
  const paidCents = inv.allocations.reduce((t, a) => t + a.amountCents, 0);
  const totalCents = inv.totalCents ?? sumLineCents(inv.lines);
  const status = portalStatus(inv, totalCents, paidCents, today);
  const doc = buildInvoiceDocument({
    reference,
    status,
    kind: inv.kind,
    issuedOn: inv.issuedAt ? todaySA(inv.issuedAt) : null,
    dueOn: inv.dueDate ? toDateString(inv.dueDate) : null,
    serviceMonth: monthOf(inv.serviceMonth),
    billTo: { name: inv.recipientName ?? "Anonymised customer", address: inv.recipientAddress },
    forCustomerName: inv.billToCustomerId !== inv.customerId ? inv.customer.displayName : null,
    lines: inv.lines,
    paidCents,
    snapshot: snapshot.data,
    logoVersion: await getLogoVersionForClient(store),
  });
  return {
    doc,
    pdfName: invoicePdfFilename(reference),
    invoice: {
      id: inv.id,
      status: inv.status,
      customerId: inv.customerId,
      billToCustomerId: inv.billToCustomerId,
      balanceCents: status === "VOID" ? 0 : Math.max(0, totalCents - paidCents),
    },
  };
}

export type PortalInvoiceView = {
  doc: InvoiceDocument;
  canReport: boolean;
  /** The waiting "I have paid" report (South African dates), shown to the paying party only. */
  reportWaiting: { paidOn: string; createdAt: string } | null;
  pdfName: string;
};

/** One invoice, if the person may see it (portalInvoiceVisibility). Anything else is null (not found). */
export async function getPortalInvoice(
  store: PortalStore,
  scope: PortalScope,
  id: string,
  now: Date = new Date(),
): Promise<PortalInvoiceView | null> {
  if (!isUuid(id)) return null;
  const built = await buildPortalInvoiceDocument(
    store,
    { AND: [{ id: id.toLowerCase() }, portalInvoiceVisibility(scope)] },
    now,
  );
  if (!built) return null;
  const { invoice } = built;
  const paying = invoice.status === "ISSUED" && paysFor(scope, invoice.billToCustomerId);
  const waiting = paying
    ? await store.paymentReport.findFirst({
        where: { invoiceId: invoice.id, status: "WAITING" },
        orderBy: { createdAt: "desc" },
        select: { paidOn: true, createdAt: true },
      })
    : null;
  return {
    doc: built.doc,
    canReport: paying && invoice.balanceCents > 0,
    reportWaiting: waiting
      ? { paidOn: toDateString(waiting.paidOn), createdAt: todaySA(waiting.createdAt) }
      : null,
    pdfName: built.pdfName,
  };
}

export type PortalStatementCustomer = { id: string; name: string; number: string };

/**
 * The customers the person may see statements for: their OWN customers that are the bill-to of at least one
 * issued invoice (the paying parties). Complexes seen through an agency are never listed, so a trustee never
 * sees an agency's statement. Empty means the person has no statements.
 */
export async function listPortalStatementCustomers(
  store: PortalStore,
  scope: PortalScope,
): Promise<PortalStatementCustomer[]> {
  const rows = await store.customer.findMany({
    where: {
      id: { in: [...scope.ownCustomerIds] },
      billedInvoices: { some: { status: "ISSUED" } },
    },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
    select: { id: true, displayName: true, number: true },
  });
  return rows.map((r) => ({
    id: r.id,
    name: r.displayName,
    number: formatCustomerNumber(r.number),
  }));
}

export type PortalStatement = {
  customer: { id: string; name: string; number: string; address: string | null };
  doc: StatementDocument;
};

/**
 * The statement of one of the person's own paying customers, worked out like the staff statement (the shared
 * buildStatementData) but without payment references: the portal role cannot read them, so each payment reads
 * "Payment received" followed by the references of the INVOICES it was applied to.
 *
 * The portal cannot read the live bank and business settings, so ACE's details come from the frozen copy on
 * the newest issued invoice of any customer (the payment reference is this customer's number, as on the staff
 * statement). Null unless the customer is one of the person's own and has an issued invoice; a bad period
 * throws a DomainError with a plain sentence before the database is touched.
 */
export async function getPortalStatement(
  store: PortalStore,
  scope: PortalScope,
  customerId: string,
  period: { from: string; to: string },
  now: Date = new Date(),
): Promise<PortalStatement | null> {
  const problem = statementPeriodProblem(period.from, period.to);
  if (problem) throw new DomainError(problem);
  if (!isUuid(customerId)) return null;
  const id = customerId.toLowerCase();
  if (!scope.ownCustomerIds.includes(id)) return null;

  const customer = await store.customer.findFirst({
    where: { AND: [{ id }, { id: { in: [...scope.ownCustomerIds] } }] },
    select: {
      id: true,
      number: true,
      displayName: true,
      billingLine1: true,
      billingLine2: true,
      billingSuburb: true,
      billingCity: true,
      billingPostalCode: true,
    },
  });
  if (!customer) return null;

  // THE ONE DELIBERATE UNSCOPED READ in the portal invoice code: ACE's own current bank and business details.
  // The portal cannot read the live settings, so they come from the frozen copy on the newest issued invoice
  // of ANY customer (that copy holds only ACE's own details). Only the bankSnapshot column is read, and only
  // its bank and business parts are used; nothing else of that row is read or returned. The newest few are
  // tried in case one is broken.
  const recent = await store.invoice.findMany({
    where: { status: "ISSUED" },
    orderBy: [{ issuedAt: "desc" }, { numberYear: "desc" }, { numberSeq: "desc" }],
    take: 5,
    select: { bankSnapshot: true },
  });
  const frozen = recent
    .map((r) => invoiceSnapshotSchema.safeParse(r.bankSnapshot))
    .find((p) => p.success)?.data;
  if (!frozen) return null;

  // Only ISSUED invoices: drafts and void invoices never count (so no allocation to a void invoice can count).
  const invoices = await store.invoice.findMany({
    where: { billToCustomerId: id, status: "ISSUED" },
    select: {
      id: true,
      numberYear: true,
      numberSeq: true,
      issuedAt: true,
      dueDate: true,
      totalCents: true,
      customer: { select: { id: true, displayName: true } },
    },
  });
  // The paying-party rule: no issued invoice billed to this customer, no statement.
  if (invoices.length === 0) return null;
  const payments = await store.payment.findMany({
    where: { payerCustomerId: id, voidedAt: null },
    select: { id: true, receivedOn: true, amountCents: true },
  });
  const allocations =
    payments.length === 0
      ? []
      : await store.paymentAllocation.findMany({
          where: { paymentId: { in: payments.map((p) => p.id) } },
          select: { paymentId: true, invoiceId: true, amountCents: true },
        });

  const today = todaySA(now);
  const data = buildStatementData({
    from: period.from,
    to: period.to,
    today,
    ownCustomerId: id,
    invoices: invoices.map((i) => {
      const reference = formatInvoiceReference(i);
      if (reference === null || i.issuedAt === null || i.totalCents === null) {
        throw new DomainError(
          "An issued invoice is missing its number or amount, so the statement cannot be worked out. Please tell support.",
        );
      }
      const issuedOn = todaySA(i.issuedAt);
      return {
        id: i.id,
        reference,
        issuedOn,
        dueOn: i.dueDate ? toDateString(i.dueDate) : issuedOn,
        totalCents: i.totalCents,
        customerId: i.customer.id,
        customerName: i.customer.displayName,
      };
    }),
    payments: payments.map((p) => ({
      id: p.id,
      receivedOn: toDateString(p.receivedOn),
      amountCents: p.amountCents,
      reference: null,
    })),
    allocations,
  });
  const number = formatCustomerNumber(customer.number);
  const address = formatBillingAddress(customer);
  return {
    customer: { id: customer.id, name: customer.displayName, number, address },
    doc: buildStatementDocument({
      data,
      customer: { name: customer.displayName, number: customer.number, address },
      snapshot: { bank: frozen.bank, business: frozen.business, paymentReference: number },
      generatedOn: today,
      logoVersion: await getLogoVersionForClient(store),
    }),
  };
}
