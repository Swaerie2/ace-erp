import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { formatCustomerNumber } from "../customers/number";
import { anonymiseCustomer } from "../customers/privacy";
import { createInvoiceLink } from "../invoices/links";
import {
  makeBillingCustomer,
  makeIssuedInvoice,
  makePayment,
  manager,
  owner,
} from "../invoices/test-helpers";
import { generateLinkToken } from "../quotes/token";
import { addDays, todaySA } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { getInvoiceViaLink, recordInvoiceLinkView, resolveInvoiceLink } from "./invoice-link";
import { asPortal } from "./test-helpers";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

// Links are made with the staff function (normal login); every portal-side call runs as the ace_portal role,
// so a column the role is not granted fails loudly. Invoices are written directly (no quote issuing).

const FROZEN = {
  bank: {
    bankName: "ZZ Frozen Bank",
    accountHolder: "ZZ Frozen Holder",
    accountNumber: "1111111111",
    branchCode: "111111",
    accountType: "Savings",
  },
  business: {
    legalName: "ZZ Frozen Legal (Pty) Ltd",
    tradingName: "ZZ Frozen Trading",
    registrationNumber: "2000/000000/07",
    phone: "111 111 1111",
    email: "frozen@example.com",
    website: "frozen.example.com",
    address: "1 Frozen Road, Testville",
  },
  paymentReference: "C-9999",
};

const sha = (token: string) => createHash("sha256").update(token).digest("hex");
const future = () => addDays(todaySA(), 20);

async function issued(
  tx: Tx,
  input: { customerId: string; billToCustomerId?: string; totalCents?: number },
): Promise<string> {
  const id = await makeIssuedInvoice(tx, { ...input, dueDate: future() });
  await tx.invoice.update({ where: { id }, data: { bankSnapshot: FROZEN }, select: { id: true } });
  return id;
}

async function linkedInvoice(tx: Tx) {
  const c = await makeBillingCustomer(tx);
  const invoiceId = await issued(tx, { customerId: c.customerId });
  const now = new Date();
  const link = await createInvoiceLink(tx, manager, invoiceId, now);
  return { ...c, invoiceId, token: link.token, expiresAt: link.expiresAt, now };
}

describe.skipIf(!dbTestsEnabled)("private invoice links, portal side, run as ace_portal", () => {
  it("resolves a live link and gives the same null for every kind of bad token", async () => {
    await withRollback(async (tx) => {
      const { invoiceId, token, expiresAt } = await linkedInvoice(tx);
      const revoked = await linkedInvoice(tx);
      await tx.invoiceLink.updateMany({
        where: { tokenHash: sha(revoked.token) },
        data: { revokedAt: new Date() },
      });
      const variants = [
        token.toUpperCase(),
        token.toLowerCase(),
        `${token} `,
        ` ${token}`,
        `${token}\n`,
        token.slice(0, 42),
        `${token}A`,
        "",
        "not a token",
        generateLinkToken(),
      ].filter((v) => v !== token);

      await asPortal(tx, async () => {
        expect(await resolveInvoiceLink(tx, token)).toEqual({ invoiceId });
        // One millisecond before expiry it still works; exactly at expiresAt it has expired.
        expect(await resolveInvoiceLink(tx, token, new Date(expiresAt.getTime() - 1))).toEqual({
          invoiceId,
        });
        expect(await resolveInvoiceLink(tx, token, expiresAt)).toBeNull();
        expect(await resolveInvoiceLink(tx, token, new Date(expiresAt.getTime() + 1))).toBeNull();
        expect(await resolveInvoiceLink(tx, revoked.token)).toBeNull();
        for (const v of variants)
          expect(await resolveInvoiceLink(tx, v), JSON.stringify(v)).toBeNull();
        expect(await getInvoiceViaLink(tx, revoked.token)).toBeNull();
        expect(await getInvoiceViaLink(tx, token, expiresAt)).toBeNull();
        expect(await getInvoiceViaLink(tx, generateLinkToken())).toBeNull();
      });
    });
  });

  it("shows the invoice from its frozen details, without the I have paid option", async () => {
    await withRollback(async (tx) => {
      const { invoiceId, token, customerId } = await linkedInvoice(tx);
      await makePayment(tx, {
        payerCustomerId: customerId,
        amountCents: 40000,
        receivedOn: todaySA(),
        reference: "ZZ-SECRET-BANKREF",
        allocations: [{ invoiceId, amountCents: 40000 }],
      });
      const view = await asPortal(tx, () => getInvoiceViaLink(tx, token));
      expect(view?.canReport).toBe(false);
      expect(view).not.toHaveProperty("reportWaiting");
      expect(view?.doc).toMatchObject({
        status: "PART_PAID",
        billTo: { name: "ZZ E2E Recipient", address: "1 Test Road, Testville" },
        forCustomerName: null,
        bank: FROZEN.bank,
        paymentReference: "C-9999",
        totalLabel: "R1,000.00",
        paidLabel: "R400.00",
        balanceLabel: "R600.00",
      });
      expect(view?.pdfName).toBe(`${view?.doc.reference}.pdf`);
      expect(JSON.stringify(view)).not.toContain("ZZ-SECRET-BANKREF");
    });
  });

  it("a voided invoice still resolves and shows as void; a link to a draft never resolves", async () => {
    await withRollback(async (tx) => {
      const { invoiceId, token, customerId } = await linkedInvoice(tx);
      await tx.invoice.update({
        where: { id: invoiceId },
        data: { status: "VOID", voidedAt: new Date(), voidReason: "ZZ void" },
        select: { id: true },
      });
      const draft = await tx.invoice.create({
        data: {
          customerId,
          billToCustomerId: customerId,
          kind: "ONCE_OFF",
          lines: {
            create: [{ sortOrder: 1, kind: "ONCE_OFF", description: "ZZ draft", amountCents: 100 }],
          },
        },
        select: { id: true },
      });
      // Only possible by writing it directly: the staff function refuses drafts.
      const draftToken = generateLinkToken();
      await tx.invoiceLink.create({
        data: {
          invoiceId: draft.id,
          tokenHash: sha(draftToken),
          createdById: manager.id,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
        select: { id: true },
      });
      await asPortal(tx, async () => {
        expect(await resolveInvoiceLink(tx, token)).toEqual({ invoiceId });
        const view = await getInvoiceViaLink(tx, token);
        expect(view?.doc.status).toBe("VOID");
        expect(view?.doc.showPayment).toBe(false);
        expect(view?.canReport).toBe(false);
        expect(await resolveInvoiceLink(tx, draftToken)).toBeNull();
        expect(await getInvoiceViaLink(tx, draftToken)).toBeNull();
        await recordInvoiceLinkView(tx, draftToken);
      });
      const row = await tx.invoiceLink.findUniqueOrThrow({ where: { tokenHash: sha(draftToken) } });
      expect(row.firstViewedAt).toBeNull();
    });
  });

  it("an agency-billed complex's link works and shows the agency as the recipient", async () => {
    await withRollback(async (tx) => {
      const agency = await makeBillingCustomer(tx);
      const complex = await makeBillingCustomer(tx, { managedById: agency.customerId });
      const invoiceId = await issued(tx, {
        customerId: complex.customerId,
        billToCustomerId: agency.customerId,
      });
      await tx.invoice.update({
        where: { id: invoiceId },
        data: { recipientName: agency.displayName, recipientAddress: "9 Agency Road, Testville" },
        select: { id: true },
      });
      const { token } = await createInvoiceLink(tx, manager, invoiceId);
      const view = await asPortal(tx, () => getInvoiceViaLink(tx, token));
      expect(view?.doc).toMatchObject({
        billTo: { name: agency.displayName, address: "9 Agency Road, Testville" },
        forCustomerName: complex.displayName,
      });
      expect(view?.canReport).toBe(false);
    });
  });

  it("stops working when the bill-to or the work customer is anonymised", async () => {
    await withRollback(async (tx) => {
      const billTo = await linkedInvoice(tx);
      const agency = await makeBillingCustomer(tx);
      const complex = await makeBillingCustomer(tx);
      const complexInvoice = await issued(tx, {
        customerId: complex.customerId,
        billToCustomerId: agency.customerId,
      });
      const complexLink = await createInvoiceLink(tx, manager, complexInvoice);
      // Marked anonymised directly (the real anonymise also deletes the rows; this checks the read itself).
      for (const id of [billTo.customerId, complex.customerId]) {
        await tx.customer.update({
          where: { id },
          data: { anonymisedAt: new Date() },
          select: { id: true },
        });
      }
      await asPortal(tx, async () => {
        expect(await resolveInvoiceLink(tx, billTo.token)).toBeNull();
        expect(await resolveInvoiceLink(tx, complexLink.token)).toBeNull();
        expect(await getInvoiceViaLink(tx, complexLink.token)).toBeNull();
      });
    });
  });

  it("anonymising the customer deletes its links, and a second anonymise changes nothing", async () => {
    await withRollback(async (tx) => {
      const c = await linkedInvoice(tx);
      await anonymiseCustomer(tx, owner, c.customerId, formatCustomerNumber(c.number));
      expect(await tx.invoiceLink.count({ where: { invoiceId: c.invoiceId } })).toBe(0);
      expect(await asPortal(tx, () => resolveInvoiceLink(tx, c.token))).toBeNull();
      await expect(
        anonymiseCustomer(tx, owner, c.customerId, formatCustomerNumber(c.number)),
      ).rejects.toThrow("This customer is already anonymised.");
      expect(await tx.invoiceLink.count({ where: { invoiceId: c.invoiceId } })).toBe(0);
    });
  });

  it("records the first view once and the last view every time, only for a live link", async () => {
    await withRollback(async (tx) => {
      const { token } = await linkedInvoice(tx);
      const revoked = await linkedInvoice(tx);
      await tx.invoiceLink.updateMany({
        where: { tokenHash: sha(revoked.token) },
        data: { revokedAt: new Date() },
      });
      const t1 = new Date(Date.now() + 1_000);
      const t2 = new Date(Date.now() + 2_000);
      await asPortal(tx, async () => {
        await recordInvoiceLinkView(tx, token, t1);
      });
      const once = await tx.invoiceLink.findUniqueOrThrow({ where: { tokenHash: sha(token) } });
      expect(once.firstViewedAt?.getTime()).toBe(t1.getTime());
      expect(once.lastViewedAt?.getTime()).toBe(t1.getTime());

      await asPortal(tx, async () => {
        await recordInvoiceLinkView(tx, token, t2);
        await recordInvoiceLinkView(tx, revoked.token, t2);
        await recordInvoiceLinkView(tx, `${token} `, t2);
        await recordInvoiceLinkView(tx, generateLinkToken(), t2);
      });
      const twice = await tx.invoiceLink.findUniqueOrThrow({ where: { tokenHash: sha(token) } });
      expect(twice.firstViewedAt?.getTime()).toBe(t1.getTime());
      expect(twice.lastViewedAt?.getTime()).toBe(t2.getTime());
      const dead = await tx.invoiceLink.findUniqueOrThrow({
        where: { tokenHash: sha(revoked.token) },
      });
      expect(dead.firstViewedAt).toBeNull();
      expect(dead.lastViewedAt).toBeNull();

      // An expired link is not counted either.
      const late = new Date(once.expiresAt.getTime());
      await asPortal(tx, () => recordInvoiceLinkView(tx, token, late));
      const after = await tx.invoiceLink.findUniqueOrThrow({ where: { tokenHash: sha(token) } });
      expect(after.lastViewedAt?.getTime()).toBe(t2.getTime());

      // An older time never moves the last view back (the first view is kept as well).
      await asPortal(tx, () => recordInvoiceLinkView(tx, token, t1));
      const older = await tx.invoiceLink.findUniqueOrThrow({ where: { tokenHash: sha(token) } });
      expect(older.lastViewedAt?.getTime()).toBe(t2.getTime());
      expect(older.firstViewedAt?.getTime()).toBe(t1.getTime());
    });
  });

  it("stops working when ONLY the bill-to customer (the agency) is anonymised", async () => {
    await withRollback(async (tx) => {
      const agency = await makeBillingCustomer(tx);
      const complex = await makeBillingCustomer(tx, { managedById: agency.customerId });
      const invoiceId = await issued(tx, {
        customerId: complex.customerId,
        billToCustomerId: agency.customerId,
      });
      const { token } = await createInvoiceLink(tx, manager, invoiceId);
      // Works while both are active.
      expect(await asPortal(tx, () => resolveInvoiceLink(tx, token))).toEqual({ invoiceId });
      // Marked anonymised directly (the real anonymise also deletes the rows; this checks the read itself).
      await tx.customer.update({
        where: { id: agency.customerId },
        data: { anonymisedAt: new Date() },
        select: { id: true },
      });
      const work = await tx.customer.findUniqueOrThrow({
        where: { id: complex.customerId },
        select: { anonymisedAt: true },
      });
      expect(work.anonymisedAt).toBeNull();
      await asPortal(tx, async () => {
        expect(await resolveInvoiceLink(tx, token)).toBeNull();
        expect(await getInvoiceViaLink(tx, token)).toBeNull();
      });
    });
  });
});
