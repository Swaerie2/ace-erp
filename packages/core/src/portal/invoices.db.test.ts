import { describe, expect, it } from "vitest";
import { DomainError } from "../customers/access";
import { formatCustomerNumber } from "../customers/number";
import { makeBillingCustomer, makeIssuedInvoice, makePayment, tag } from "../invoices/test-helpers";
import { formatInvoiceReference } from "../invoices/reference";
import { addDays, fromDateString, todaySA } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  getPortalInvoice,
  getPortalStatement,
  listPortalInvoices,
  listPortalStatementCustomers,
} from "./invoices";
import { addPortalContact, asPortal, makeClient, scopeOf } from "./test-helpers";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

// No quotes are issued in this file: invoices and payments are written directly (Module 5a helpers), and every
// portal function runs as the ace_portal role, so a column the role is not granted fails the test loudly.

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

const future = () => addDays(todaySA(), 20);
const past = () => addDays(todaySA(), -20);
const PAYMENT_REF = "ZZ-SECRET-BANKREF";

/** An issued invoice with a valid frozen snapshot. */
async function issued(
  tx: Tx,
  input: Parameters<typeof makeIssuedInvoice>[1],
  snapshot: unknown = FROZEN,
): Promise<string> {
  const id = await makeIssuedInvoice(tx, input);
  await tx.invoice.update({
    where: { id },
    data: { bankSnapshot: snapshot as object },
    select: { id: true },
  });
  return id;
}

async function voidIt(tx: Tx, id: string) {
  await tx.invoice.update({
    where: { id },
    data: { status: "VOID", voidedAt: new Date(), voidReason: "ZZ void" },
    select: { id: true },
  });
}

async function draftFor(tx: Tx, customerId: string): Promise<string> {
  const inv = await tx.invoice.create({
    data: {
      customerId,
      billToCustomerId: customerId,
      kind: "ONCE_OFF",
      status: "DRAFT",
      lines: {
        create: [{ sortOrder: 1, kind: "ONCE_OFF", description: "ZZ draft", amountCents: 1000 }],
      },
    },
    select: { id: true },
  });
  return inv.id;
}

/**
 * An issued invoice of another (made-up) customer, issued a moment from now so it is the newest in the database:
 * the portal statement takes ACE's bank and business details from the newest issued invoice.
 */
async function newestElsewhere(tx: Tx, snapshot: unknown, secondsAhead = 60): Promise<void> {
  const other = await makeBillingCustomer(tx);
  const id = await issued(tx, { customerId: other.customerId, dueDate: future() }, snapshot);
  await tx.invoice.update({
    where: { id },
    data: { issuedAt: new Date(Date.now() + secondsAhead * 1000) },
    select: { id: true },
  });
}

async function refOf(tx: Tx, id: string): Promise<string> {
  const row = await tx.invoice.findUniqueOrThrow({
    where: { id },
    select: { numberYear: true, numberSeq: true },
  });
  return formatInvoiceReference(row) ?? "";
}

describe.skipIf(!dbTestsEnabled)("portal invoices, run as ace_portal", () => {
  it("shows own and managed invoices, never drafts or other customers, and only the paying party may report", async () => {
    await withRollback(async (tx) => {
      const agency = await makeClient(tx);
      const complex = await makeClient(tx, { managedById: agency.customerId });
      const stranger = await makeClient(tx);
      const own = await issued(tx, {
        customerId: agency.customerId,
        dueDate: future(),
        totalCents: 100000,
      });
      const forComplex = await issued(tx, {
        customerId: complex.customerId,
        billToCustomerId: agency.customerId,
        dueDate: future(),
        totalCents: 50000,
        kind: "MONTHLY",
        serviceMonth: "2099-03",
      });
      const voided = await issued(tx, { customerId: agency.customerId, dueDate: future() });
      await voidIt(tx, voided);
      const draft = await draftFor(tx, agency.customerId);
      const theirs = await issued(tx, { customerId: stranger.customerId, dueDate: future() });

      await asPortal(tx, async () => {
        const agencyScope = await scopeOf(tx, agency.email);
        const trusteeScope = await scopeOf(tx, complex.email);

        const list = await listPortalInvoices(tx, agencyScope);
        expect(list.hasMore).toBe(false);
        expect(list.groups.map((g) => [g.customerId, g.managed])).toEqual([
          [agency.customerId, false],
          [complex.customerId, true],
        ]);
        const ids = list.groups.flatMap((g) => g.invoices.map((i) => i.id));
        expect(ids.sort()).toEqual([own, forComplex, voided].sort());
        expect(ids).not.toContain(draft);
        expect(ids).not.toContain(theirs);
        const complexRow = list.groups[1]?.invoices[0];
        expect(complexRow).toMatchObject({
          id: forComplex,
          kind: "MONTHLY",
          serviceMonthLabel: "March 2099",
          totalCents: 50000,
          paidCents: 0,
          balanceCents: 50000,
          dueOn: future(),
          status: "UNPAID",
          canReport: true,
          reportWaiting: false,
        });
        const voidRow = list.groups[0]?.invoices.find((i) => i.id === voided);
        expect(voidRow).toMatchObject({ status: "VOID", balanceCents: 0, canReport: false });

        // The trustee sees the complex's invoice but is not the paying party.
        const trusteeList = await listPortalInvoices(tx, trusteeScope);
        expect(trusteeList.groups.map((g) => g.customerId)).toEqual([complex.customerId]);
        expect(trusteeList.groups[0]?.managed).toBe(false);
        expect(trusteeList.groups[0]?.invoices.map((i) => [i.id, i.canReport])).toEqual([
          [forComplex, false],
        ]);

        // Out of scope, drafts and bad ids all look missing.
        expect(await getPortalInvoice(tx, trusteeScope, own)).toBeNull();
        expect(await getPortalInvoice(tx, agencyScope, theirs)).toBeNull();
        expect(await getPortalInvoice(tx, agencyScope, draft)).toBeNull();
        expect(await getPortalInvoice(tx, agencyScope, "not-a-uuid")).toBeNull();

        const viaAgency = await getPortalInvoice(tx, agencyScope, forComplex);
        expect(viaAgency?.canReport).toBe(true);
        expect(viaAgency?.reportWaiting).toBeNull();
        expect(viaAgency?.doc).toMatchObject({
          status: "UNPAID",
          forCustomerName: complex.name,
          billTo: { name: "ZZ E2E Recipient", address: "1 Test Road, Testville" },
          serviceMonthLabel: "March 2099",
          title: "Monthly invoice",
          showPayment: true,
          paymentReference: "C-9999",
          bank: FROZEN.bank,
        });
        expect(viaAgency?.doc.business.address).toBe("1 Frozen Road, Testville");
        expect(viaAgency?.pdfName).toBe(`${viaAgency?.doc.reference}.pdf`);
        const viaTrustee = await getPortalInvoice(tx, trusteeScope, forComplex);
        expect(viaTrustee?.canReport).toBe(false);
        expect(viaTrustee?.doc.reference).toBe(viaAgency?.doc.reference);

        const ownDoc = await getPortalInvoice(tx, agencyScope, own);
        expect(ownDoc?.doc.forCustomerName).toBeNull();
        const voidDoc = await getPortalInvoice(tx, agencyScope, voided);
        expect(voidDoc?.doc.status).toBe("VOID");
        expect(voidDoc?.doc.showPayment).toBe(false);
        expect(voidDoc?.canReport).toBe(false);
      });
    });
  });

  it("works out part paid, overdue and paid from live allocations only, and shows a waiting report", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const partPaid = await issued(tx, {
        customerId: c.customerId,
        dueDate: future(),
        totalCents: 100000,
      });
      const overdue = await issued(tx, {
        customerId: c.customerId,
        dueDate: past(),
        totalCents: 40000,
      });
      const voidedPayment = await issued(tx, {
        customerId: c.customerId,
        dueDate: future(),
        totalCents: 20000,
      });
      const paid = await issued(tx, {
        customerId: c.customerId,
        dueDate: past(),
        totalCents: 10000,
      });
      await makePayment(tx, {
        payerCustomerId: c.customerId,
        amountCents: 40000,
        receivedOn: todaySA(),
        reference: PAYMENT_REF,
        allocations: [
          { invoiceId: partPaid, amountCents: 30000 },
          { invoiceId: paid, amountCents: 10000 },
        ],
      });
      await makePayment(tx, {
        payerCustomerId: c.customerId,
        amountCents: 20000,
        receivedOn: todaySA(),
        voided: true,
        allocations: [{ invoiceId: voidedPayment, amountCents: 20000 }],
      });
      const report = await tx.paymentReport.create({
        data: {
          invoiceId: partPaid,
          reportedByContactId: c.contactId,
          paidOn: fromDateString(todaySA()),
          reference: "ZZ-CLIENT-REF",
        },
        select: { createdAt: true },
      });

      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        const list = await listPortalInvoices(tx, scope);
        const byId = new Map(list.groups.flatMap((g) => g.invoices).map((i) => [i.id, i]));
        expect(byId.get(partPaid)).toMatchObject({
          status: "PART_PAID",
          paidCents: 30000,
          balanceCents: 70000,
          canReport: true,
          reportWaiting: true,
        });
        expect(byId.get(overdue)).toMatchObject({
          status: "OVERDUE",
          paidCents: 0,
          balanceCents: 40000,
          canReport: true,
          reportWaiting: false,
        });
        expect(byId.get(voidedPayment)).toMatchObject({
          status: "UNPAID",
          paidCents: 0,
          balanceCents: 20000,
        });
        expect(byId.get(paid)).toMatchObject({
          status: "PAID",
          paidCents: 10000,
          balanceCents: 0,
          canReport: false,
        });

        const one = await getPortalInvoice(tx, scope, partPaid);
        expect(one?.reportWaiting).toEqual({
          paidOn: todaySA(),
          createdAt: todaySA(report.createdAt),
        });
        expect(one?.doc).toMatchObject({
          status: "PART_PAID",
          paidLabel: "R300.00",
          balanceLabel: "R700.00",
        });
        const paidDoc = await getPortalInvoice(tx, scope, paid);
        expect(paidDoc?.doc.status).toBe("PAID");
        expect(paidDoc?.doc.showPayment).toBe(false);
        expect(paidDoc?.canReport).toBe(false);
        // Paid in full only by a payment that was later voided: nothing counts as paid, all of it is owed.
        const voidedDoc = await getPortalInvoice(tx, scope, voidedPayment);
        expect(voidedDoc?.doc).toMatchObject({
          status: "UNPAID",
          totalLabel: "R200.00",
          paidLabel: null,
          balanceLabel: null,
          showPayment: true,
        });
        expect(voidedDoc?.canReport).toBe(true);
        expect(JSON.stringify([list, one, paidDoc])).not.toContain(PAYMENT_REF);
        expect(JSON.stringify([list, one])).not.toContain("ZZ-CLIENT-REF");
      });
    });
  });

  it("pages the list 50 at a time, newest first", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const ids: string[] = [];
      for (let n = 0; n < 51; n += 1) {
        ids.push(
          await makeIssuedInvoice(tx, {
            customerId: c.customerId,
            dueDate: future(),
            issuedOn: addDays("2026-01-01", n),
          }),
        );
      }
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        const first = await listPortalInvoices(tx, scope);
        expect(first.hasMore).toBe(true);
        const firstIds = first.groups.flatMap((g) => g.invoices.map((i) => i.id));
        expect(firstIds).toHaveLength(50);
        expect(firstIds[0]).toBe(ids[50]);
        const second = await listPortalInvoices(tx, scope, { page: 2 });
        expect(second.hasMore).toBe(false);
        expect(second.groups.flatMap((g) => g.invoices.map((i) => i.id))).toEqual([ids[0]]);
        const silly = await listPortalInvoices(tx, scope, { page: -3 });
        expect(silly.groups.flatMap((g) => g.invoices)).toHaveLength(50);
      });
    });
  });

  it("returns null for an invoice whose frozen snapshot is missing or broken", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const missing = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: future() });
      const broken = await issued(
        tx,
        { customerId: c.customerId, dueDate: future() },
        { broken: true },
      );
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        expect(await getPortalInvoice(tx, scope, missing)).toBeNull();
        expect(await getPortalInvoice(tx, scope, broken)).toBeNull();
        // The list does not need the snapshot.
        const list = await listPortalInvoices(tx, scope);
        expect(list.groups.flatMap((g) => g.invoices)).toHaveLength(2);
      });
    });
  });
});

describe.skipIf(!dbTestsEnabled)("portal statements, run as ace_portal", () => {
  it("gives the paying party a statement without payment references, and the trustee nothing", async () => {
    await withRollback(async (tx) => {
      const agency = await makeClient(tx);
      const complex = await makeClient(tx, { managedById: agency.customerId });
      const selfBilling = await makeClient(tx, { managedById: agency.customerId });
      const nothingYet = await makeClient(tx, { email: agency.email });
      await draftFor(tx, nothingYet.customerId);

      const own = await issued(tx, {
        customerId: agency.customerId,
        dueDate: past(),
        issuedOn: addDays(todaySA(), -30),
        totalCents: 100000,
      });
      const forComplex = await issued(tx, {
        customerId: complex.customerId,
        billToCustomerId: agency.customerId,
        dueDate: future(),
        issuedOn: addDays(todaySA(), -5),
        totalCents: 50000,
      });
      const voided = await issued(tx, {
        customerId: agency.customerId,
        dueDate: future(),
        issuedOn: addDays(todaySA(), -4),
      });
      await voidIt(tx, voided);
      await issued(tx, { customerId: selfBilling.customerId, dueDate: future() });
      await makePayment(tx, {
        payerCustomerId: agency.customerId,
        amountCents: 60000,
        receivedOn: addDays(todaySA(), -2),
        reference: PAYMENT_REF,
        allocations: [
          { invoiceId: own, amountCents: 40000 },
          { invoiceId: forComplex, amountCents: 20000 },
        ],
      });
      await makePayment(tx, {
        payerCustomerId: agency.customerId,
        amountCents: 99000,
        receivedOn: addDays(todaySA(), -1),
        voided: true,
      });
      const agencyNumber = (
        await tx.customer.findUniqueOrThrow({
          where: { id: agency.customerId },
          select: { number: true },
        })
      ).number;
      const ownRef = await refOf(tx, own);
      const complexRef = await refOf(tx, forComplex);
      const voidRef = await refOf(tx, voided);
      const period = { from: addDays(todaySA(), -60), to: todaySA() };
      await newestElsewhere(tx, FROZEN);

      await asPortal(tx, async () => {
        const agencyScope = await scopeOf(tx, agency.email);
        const trusteeScope = await scopeOf(tx, complex.email);

        // Paying parties only: the agency (bill-to of both invoices), not its complexes, not a customer with a draft only.
        expect(await listPortalStatementCustomers(tx, agencyScope)).toEqual([
          {
            id: agency.customerId,
            name: agency.name,
            number: formatCustomerNumber(agencyNumber),
          },
        ]);
        expect(await listPortalStatementCustomers(tx, trusteeScope)).toEqual([]);
        expect(await getPortalStatement(tx, trusteeScope, agency.customerId, period)).toBeNull();
        expect(await getPortalStatement(tx, trusteeScope, complex.customerId, period)).toBeNull();
        expect(
          await getPortalStatement(tx, agencyScope, selfBilling.customerId, period),
        ).toBeNull();
        expect(await getPortalStatement(tx, agencyScope, nothingYet.customerId, period)).toBeNull();
        expect(await getPortalStatement(tx, agencyScope, "not-a-uuid", period)).toBeNull();
        await expect(
          getPortalStatement(tx, agencyScope, agency.customerId, {
            from: todaySA(),
            to: addDays(todaySA(), -1),
          }),
        ).rejects.toThrow(DomainError);

        const statement = await getPortalStatement(tx, agencyScope, agency.customerId, period);
        expect(statement?.customer).toEqual({
          id: agency.customerId,
          name: agency.name,
          number: formatCustomerNumber(agencyNumber),
          address: null,
        });
        const doc = statement!.doc;
        expect(doc.customer.number).toBe(formatCustomerNumber(agencyNumber));
        expect(doc.paymentReference).toBe(formatCustomerNumber(agencyNumber));
        expect(doc.bank).toEqual(FROZEN.bank);
        expect(doc.summary).toMatchObject({
          opening: "R0.00",
          invoiced: "R1,500.00",
          paid: "R600.00",
          closing: "R900.00",
          closingNote: "Amount due",
        });
        const payments = doc.rows.filter((r) => r.credit !== "");
        expect(payments).toHaveLength(1);
        expect(payments[0]?.description).toBe(
          `Payment received (applied to ${[ownRef, complexRef].sort().join(", ")})`,
        );
        expect(doc.rows.map((r) => r.description)).not.toContain(`Invoice ${voidRef}`);
        expect(doc.byComplex.map((b) => b.customerId).sort()).toEqual(
          [agency.customerId, complex.customerId].sort(),
        );
        expect(doc.outstanding.map((o) => o.reference).sort()).toEqual([ownRef, complexRef].sort());
        expect(JSON.stringify(statement)).not.toContain(PAYMENT_REF);
        expect(JSON.stringify(statement)).not.toContain("R990.00");
      });
    });
  });

  it("shows ACE's current details from the newest issued invoice of anyone, with the customer's own reference", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const OLD = {
        ...FROZEN,
        bank: { ...FROZEN.bank, bankName: "ZZ Old Bank", accountNumber: "2222222222" },
      };
      const NEW = {
        ...FROZEN,
        bank: { ...FROZEN.bank, bankName: "ZZ New Bank", accountNumber: "3333333333" },
        business: { ...FROZEN.business, tradingName: "ZZ New Trading" },
        paymentReference: "C-8888",
      };
      await issued(
        tx,
        { customerId: c.customerId, dueDate: future(), issuedOn: addDays(todaySA(), -10) },
        OLD,
      );
      await newestElsewhere(tx, NEW, 60);
      // An even newer invoice with a broken copy is skipped, not used and not fatal.
      await newestElsewhere(tx, { broken: true }, 120);
      const number = formatCustomerNumber(
        (
          await tx.customer.findUniqueOrThrow({
            where: { id: c.customerId },
            select: { number: true },
          })
        ).number,
      );

      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        const statement = await getPortalStatement(tx, scope, c.customerId, {
          from: addDays(todaySA(), -30),
          to: todaySA(),
        });
        expect(statement?.doc.bank).toEqual(NEW.bank);
        expect(statement?.doc.business.tradingName).toBe("ZZ New Trading");
        expect(statement?.doc.paymentReference).toBe(number);
        const text = JSON.stringify(statement);
        expect(text).not.toContain("ZZ Old Bank");
        expect(text).not.toContain("C-8888");
      });
    });
  });
});

describe.skipIf(!dbTestsEnabled)("portal invoices when a complex moves to another agency", () => {
  it("the old agency keeps what it paid for, the new agency never sees it, the trustee sees all", async () => {
    await withRollback(async (tx) => {
      const a = await makeClient(tx);
      const d = await makeClient(tx);
      const complex = await makeClient(tx, { managedById: a.customerId });
      const both = `${tag()}.both@example.com`;
      await addPortalContact(tx, a.customerId, { email: both });
      await addPortalContact(tx, d.customerId, { email: both });

      const paidByA = await issued(tx, {
        customerId: complex.customerId,
        billToCustomerId: a.customerId,
        dueDate: future(),
      });
      const selfBilled = await issued(tx, { customerId: complex.customerId, dueDate: future() });

      const visible = async (email: string) => {
        const scope = await scopeOf(tx, email);
        const list = await listPortalInvoices(tx, scope);
        return {
          scope,
          rows: new Map(list.groups.flatMap((g) => g.invoices).map((i) => [i.id, i])),
          groups: list.groups,
        };
      };

      // Before the move: A sees both complex invoices (pays one), D sees nothing of the complex.
      await asPortal(tx, async () => {
        const seenByA = await visible(a.email);
        expect([...seenByA.rows.keys()].sort()).toEqual([paidByA, selfBilled].sort());
        expect(seenByA.rows.get(paidByA)?.canReport).toBe(true);
        expect(seenByA.rows.get(selfBilled)?.canReport).toBe(false);
        const seenByD = await visible(d.email);
        expect(seenByD.rows.size).toBe(0);
      });

      await tx.customer.update({
        where: { id: complex.customerId },
        data: { managedById: d.customerId },
        select: { id: true },
      });
      const paidByD = await issued(tx, {
        customerId: complex.customerId,
        billToCustomerId: d.customerId,
        dueDate: future(),
      });

      await asPortal(tx, async () => {
        // A still sees, and may report on, the invoice it pays; nothing else of the complex.
        const seenByA = await visible(a.email);
        expect([...seenByA.rows.keys()]).toEqual([paidByA]);
        expect(seenByA.rows.get(paidByA)?.canReport).toBe(true);
        expect(seenByA.groups.find((g) => g.customerId === complex.customerId)?.managed).toBe(true);
        expect((await getPortalInvoice(tx, seenByA.scope, paidByA))?.canReport).toBe(true);
        expect(await getPortalInvoice(tx, seenByA.scope, selfBilled)).toBeNull();
        expect(await getPortalInvoice(tx, seenByA.scope, paidByD)).toBeNull();

        // D sees the complex's own and D-billed invoices, never the old one A paid for.
        const seenByD = await visible(d.email);
        expect([...seenByD.rows.keys()].sort()).toEqual([selfBilled, paidByD].sort());
        expect(seenByD.rows.get(paidByD)?.canReport).toBe(true);
        expect(await getPortalInvoice(tx, seenByD.scope, paidByA)).toBeNull();

        // The trustee sees every invoice of their complex, and reports only on what the complex pays.
        const seenByTrustee = await visible(complex.email);
        expect([...seenByTrustee.rows.keys()].sort()).toEqual(
          [paidByA, selfBilled, paidByD].sort(),
        );
        expect(seenByTrustee.rows.get(selfBilled)?.canReport).toBe(true);
        expect(seenByTrustee.rows.get(paidByA)?.canReport).toBe(false);
        expect(seenByTrustee.rows.get(paidByD)?.canReport).toBe(false);

        // Someone at both agencies sees all three and pays two of them.
        const seenByBoth = await visible(both);
        expect([...seenByBoth.rows.keys()].sort()).toEqual([paidByA, selfBilled, paidByD].sort());
        expect(seenByBoth.rows.get(paidByA)?.canReport).toBe(true);
        expect(seenByBoth.rows.get(paidByD)?.canReport).toBe(true);
        expect(seenByBoth.rows.get(selfBilled)?.canReport).toBe(false);
      });
    });
  });
});

describe.skipIf(!dbTestsEnabled)("the role check behind these tests", () => {
  it("really runs as ace_portal: reading a payment's reference is refused", async () => {
    await expect(
      withRollback(async (tx) => {
        await asPortal(tx, async () => {
          await tx.payment.findMany({ select: { id: true, reference: true }, take: 1 });
        });
      }),
    ).rejects.toThrow(/permission denied/i);
  });
});
