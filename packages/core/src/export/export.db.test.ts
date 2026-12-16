// The accountant's export against the development database, with made-up data only (names "ZZ E2E", emails
// @example.com, dates in 2099), inside a transaction that is always rolled back.

import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { makeLineRow, makeManagerUser, makeStatementRow } from "../commission/test-helpers";
import { formatCustomerNumber } from "../customers/number";
import type { Prisma } from "../generated/prisma/client";
import {
  crew,
  makeBillingCustomer,
  makeIssuedInvoice,
  makePayment,
  manager,
  owner,
} from "../invoices/test-helpers";
import { formatInvoiceReference } from "../invoices/reference";
import { ANONYMISED_CLIENT } from "../reports/labels";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { makeNamedWorker, makeSheetRow } from "../wages/test-helpers";
import {
  exportCommissionCsv,
  exportInvoicesCsv,
  exportPaymentsCsv,
  exportWagesCsv,
  type ExportFile,
  type ExportInput,
} from "./files";
import { COMMISSION_COLUMNS, INVOICE_COLUMNS, PAYMENT_COLUMNS, WAGES_COLUMNS } from "./labels";

type Tx = Prisma.TransactionClient;

/** "Today": 10 September 2099, 10:00 in South Africa. The export covers August 2099. */
const NOW = new Date("2099-09-10T08:00:00.000Z");
const AUGUST: ExportInput = { from: "2099-08-01", to: "2099-08-31", now: NOW };

/** The file as rows of named cells (the byte order mark checked and taken off first). */
function parse(file: ExportFile): Record<string, string>[] {
  expect(file.csv.startsWith("\uFEFF")).toBe(true);
  const parsed = Papa.parse<Record<string, string>>(file.csv.slice(1), {
    header: true,
    skipEmptyLines: true,
  });
  expect(parsed.errors).toEqual([]);
  expect(parsed.data).toHaveLength(file.rows);
  return parsed.data;
}

const headerOf = (file: ExportFile): string => file.csv.slice(1).split("\r\n", 1)[0] ?? "";

async function referenceOf(tx: Tx, id: string): Promise<string> {
  const inv = await tx.invoice.findUniqueOrThrow({
    where: { id },
    select: { numberYear: true, numberSeq: true },
  });
  return formatInvoiceReference(inv) ?? "";
}

async function setIssuedAt(tx: Tx, id: string, at: string): Promise<void> {
  await tx.invoice.update({
    where: { id },
    data: { issuedAt: new Date(at) },
    select: { id: true },
  });
}

async function approveSheet(tx: Tx, id: string): Promise<void> {
  await tx.paySheet.update({
    where: { id },
    data: { status: "APPROVED", approvedAt: new Date(), approvedById: "ZZ E2E" },
    select: { id: true },
  });
}

async function approveStatement(tx: Tx, id: string): Promise<void> {
  await tx.commissionStatement.update({
    where: { id },
    data: { status: "APPROVED", approvedAt: new Date(), approvedById: "ZZ E2E" },
    select: { id: true },
  });
}

const LINE = { dayDetail: [], extraGrossCents: 0 };

/** Two customers, three invoices in August and the payments against them. */
async function makeInvoicesAndPayments(tx: Tx) {
  const a = await makeBillingCustomer(tx, { name: "ZZ E2E Export A" });
  const b = await makeBillingCustomer(tx, { name: 'ZZ E2E Export "B", Ltd' });
  const gone = await makeBillingCustomer(tx, { name: "ZZ E2E Export Gone" });
  await tx.customer.update({
    where: { id: gone.customerId },
    data: { anonymisedAt: new Date() },
    select: { id: true },
  });

  // Monthly, issued 00:30 on 1 August in South Africa (still 31 July in UTC).
  const inv1 = await makeIssuedInvoice(tx, {
    customerId: a.customerId,
    totalCents: 300_000,
    dueDate: "2099-08-31",
    kind: "MONTHLY",
    serviceMonth: "2099-08",
  });
  await setIssuedAt(tx, inv1, "2099-07-31T22:30:00.000Z");
  // B's work, billed to A.
  const inv2 = await makeIssuedInvoice(tx, {
    customerId: b.customerId,
    billToCustomerId: a.customerId,
    totalCents: 80_000,
    dueDate: "2099-09-15",
    issuedOn: "2099-08-15",
  });
  // The anonymised client's invoice, later voided.
  const invVoid = await makeIssuedInvoice(tx, {
    customerId: gone.customerId,
    totalCents: 7_000,
    dueDate: "2099-08-31",
    issuedOn: "2099-08-20",
  });
  await tx.invoice.update({
    where: { id: invVoid },
    data: { status: "VOID", voidedAt: new Date(), voidedById: "ZZ E2E" },
    select: { id: true },
  });
  // Issued at 01:00 on 1 September in South Africa: outside August.
  const invSeptember = await makeIssuedInvoice(tx, {
    customerId: a.customerId,
    totalCents: 1_000,
    dueDate: "2099-09-30",
  });
  await setIssuedAt(tx, invSeptember, "2099-08-31T23:00:00.000Z");
  // A draft: never exported.
  await tx.invoice.create({
    data: {
      customerId: a.customerId,
      billToCustomerId: a.customerId,
      kind: "ONCE_OFF",
      status: "DRAFT",
      totalCents: 9_000,
    },
    select: { id: true },
  });

  // A part payment with money left over, a payment split over two invoices, and a voided payment.
  await makePayment(tx, {
    payerCustomerId: a.customerId,
    amountCents: 120_000,
    receivedOn: "2099-08-25",
    reference: "=ZZ E2E REF, 1",
    allocations: [{ invoiceId: inv1, amountCents: 100_000 }],
  });
  await makePayment(tx, {
    payerCustomerId: a.customerId,
    amountCents: 30_000,
    receivedOn: "2099-08-27",
    allocations: [
      { invoiceId: inv2, amountCents: 20_000 },
      { invoiceId: inv1, amountCents: 10_000 },
    ],
  });
  await makePayment(tx, {
    payerCustomerId: b.customerId,
    amountCents: 50_000,
    receivedOn: "2099-08-26",
    allocations: [{ invoiceId: inv2, amountCents: 50_000 }],
    voided: true,
  });
  // The anonymised client paid too; and one payment on 1 September is outside the range.
  await makePayment(tx, {
    payerCustomerId: gone.customerId,
    amountCents: 4_000,
    receivedOn: "2099-08-01",
  });
  await makePayment(tx, {
    payerCustomerId: a.customerId,
    amountCents: 99_000,
    receivedOn: "2099-09-01",
  });

  return {
    a,
    b,
    gone,
    ref1: await referenceOf(tx, inv1),
    ref2: await referenceOf(tx, inv2),
    refVoid: await referenceOf(tx, invVoid),
    refSeptember: await referenceOf(tx, invSeptember),
    /** inv1 and inv2's references in number order (the numbers are random in tests). */
    bothInOrder: (
      await tx.invoice.findMany({
        where: { id: { in: [inv1, inv2] } },
        orderBy: { numberSeq: "asc" },
        select: { numberYear: true, numberSeq: true },
      })
    ).map((i) => formatInvoiceReference(i) ?? ""),
  };
}

const lastAudit = (tx: Tx) =>
  tx.auditLog.findMany({
    where: { actorId: owner.id, action: "accounting.exported" },
    select: { entityType: true, after: true },
  });

describe.skipIf(!dbTestsEnabled)("the accountant's export", () => {
  it("exports issued and void invoices with what was paid, and writes one audit line", async () => {
    await withRollback(async (tx) => {
      const d = await makeInvoicesAndPayments(tx);
      const auditBefore = (await lastAudit(tx)).length;

      const file = await exportInvoicesCsv(tx, owner, AUGUST);
      expect(file.filename).toBe("ace-invoices-2099-08-01-to-2099-08-31.csv");
      expect(headerOf(file)).toBe(INVOICE_COLUMNS.join(","));
      expect(file.csv.endsWith("\r\n")).toBe(true);
      const rows = parse(file);
      const mine = (ref: string) => rows.find((r) => r.Reference === ref);

      expect(mine(d.ref1)).toEqual({
        Reference: d.ref1,
        "Issue date": "2099-08-01",
        "Due date": "2099-08-31",
        "Customer number": formatCustomerNumber(d.a.number),
        "Customer name": "ZZ E2E Export A",
        "Billed to number": formatCustomerNumber(d.a.number),
        "Billed to name": "ZZ E2E Export A",
        Type: "Monthly",
        "Service month": "2099-08",
        Status: "Issued",
        Total: "3000.00",
        // 1000.00 and 100.00 from payments that stand; nothing voided.
        "Paid to date": "1100.00",
        Balance: "1900.00",
      });
      expect(mine(d.ref2)).toMatchObject({
        "Issue date": "2099-08-15",
        "Customer name": 'ZZ E2E Export "B", Ltd',
        "Billed to name": "ZZ E2E Export A",
        Type: "Once-off",
        "Service month": "",
        Status: "Issued",
        Total: "800.00",
        // The voided 500.00 does not count.
        "Paid to date": "200.00",
        Balance: "600.00",
      });
      expect(mine(d.refVoid)).toMatchObject({
        "Customer number": formatCustomerNumber(d.gone.number),
        "Customer name": ANONYMISED_CLIENT,
        "Billed to name": ANONYMISED_CLIENT,
        Status: "Void",
        Total: "70.00",
        Balance: "0.00",
      });
      expect(mine(d.refSeptember)).toBeUndefined();
      expect(file.csv).not.toContain("ZZ E2E Export Gone");
      // Only the three August invoices of these customers; the draft has no reference and is not there.
      const numbers = [d.a.number, d.b.number, d.gone.number].map(formatCustomerNumber);
      expect(rows.filter((r) => numbers.includes(r["Customer number"] ?? ""))).toHaveLength(3);
      expect(rows.some((r) => r.Reference === "")).toBe(false);

      const audit = await lastAudit(tx);
      expect(audit).toHaveLength(auditBefore + 1);
      expect(audit).toContainEqual({
        entityType: "accounting_export",
        after: { file: "invoices", from: "2099-08-01", to: "2099-08-31", rows: file.rows },
      });
    });
  });

  it("exports payments with voided ones marked, what each was applied to and what is left", async () => {
    await withRollback(async (tx) => {
      const d = await makeInvoicesAndPayments(tx);
      const file = await exportPaymentsCsv(tx, owner, AUGUST);
      expect(file.filename).toBe("ace-payments-2099-08-01-to-2099-08-31.csv");
      expect(headerOf(file)).toBe(PAYMENT_COLUMNS.join(","));
      const numbers = [d.a.number, d.b.number, d.gone.number].map(formatCustomerNumber);
      const rows = parse(file).filter((r) => numbers.includes(r["Payer number"] ?? ""));

      expect(rows).toEqual([
        {
          "Date received": "2099-08-01",
          "Payer number": formatCustomerNumber(d.gone.number),
          "Payer name": ANONYMISED_CLIENT,
          Amount: "40.00",
          Reference: "",
          "Applied to": "",
          Unapplied: "40.00",
          Status: "Received",
        },
        {
          "Date received": "2099-08-25",
          "Payer number": formatCustomerNumber(d.a.number),
          "Payer name": "ZZ E2E Export A",
          Amount: "1200.00",
          // Guarded against formulas, then quoted for the comma.
          Reference: "'=ZZ E2E REF, 1",
          "Applied to": d.ref1,
          Unapplied: "200.00",
          Status: "Received",
        },
        {
          "Date received": "2099-08-26",
          "Payer number": formatCustomerNumber(d.b.number),
          "Payer name": 'ZZ E2E Export "B", Ltd',
          Amount: "500.00",
          Reference: "",
          "Applied to": d.ref2,
          Unapplied: "0.00",
          Status: "Voided",
        },
        {
          "Date received": "2099-08-27",
          "Payer number": formatCustomerNumber(d.a.number),
          "Payer name": "ZZ E2E Export A",
          Amount: "300.00",
          Reference: "",
          "Applied to": d.bothInOrder.join("; "),
          Unapplied: "0.00",
          Status: "Received",
        },
      ]);
      expect(file.csv).not.toContain("ZZ E2E test"); // the void reason
      expect(await lastAudit(tx)).toContainEqual({
        entityType: "accounting_export",
        after: { file: "payments", from: "2099-08-01", to: "2099-08-31", rows: file.rows },
      });
    });
  });

  it("exports approved pay sheet lines and leaves drafts out", async () => {
    await withRollback(async (tx) => {
      const w1 = await makeNamedWorker(tx, "ZZ E2E Export Worker One");
      const w2 = await makeNamedWorker(tx, "ZZ E2E Export Worker Two");
      // 1 to 15 August, paid 15 August: approved.
      const first = await makeSheetRow(tx, "2099-08-02");
      await approveSheet(tx, first.id);
      await tx.paySheetLine.create({
        data: {
          sheetId: first.id,
          memberId: w1.memberId,
          ...LINE,
          workerName: "ZZ E2E Export Worker One",
          jobTitle: "Garden worker",
          fullDays: 4,
          halfDays: 1,
          daysPayCents: 157_500,
          grossCents: 157_500,
          uifEmployeeCents: 1_575,
          uifEmployerCents: 1_575,
          deductionsCents: 10_000,
          netCents: 145_925,
        },
        select: { id: true },
      });
      // 16 to 31 August, paid 31 August: back to a draft, so left out.
      const second = await makeSheetRow(tx, "2099-08-20");
      await approveSheet(tx, second.id);
      await tx.paySheetLine.create({
        data: {
          sheetId: second.id,
          memberId: w2.memberId,
          ...LINE,
          workerName: "ZZ E2E Export Worker Two",
          jobTitle: "Team leader",
          fullDays: 9,
          halfDays: 0,
          daysPayCents: 900_000,
          grossCents: 900_000,
          uifEmployeeCents: 9_000,
          uifEmployerCents: 9_000,
          deductionsCents: 0,
          netCents: 891_000,
        },
        select: { id: true },
      });
      await tx.paySheet.update({
        where: { id: second.id },
        data: { status: "DRAFT", approvedAt: null, approvedById: null },
        select: { id: true },
      });

      const file = await exportWagesCsv(tx, owner, AUGUST);
      expect(file.filename).toBe("ace-wages-2099-08-01-to-2099-08-31.csv");
      expect(headerOf(file)).toBe(WAGES_COLUMNS.join(","));
      const rows = parse(file).filter((r) => r.Worker?.startsWith("ZZ E2E Export Worker"));
      expect(rows).toEqual([
        {
          "Pay date": "2099-08-15",
          "Period start": "2099-08-01",
          "Period end": "2099-08-15",
          Worker: "ZZ E2E Export Worker One",
          "Job title": "Garden worker",
          "Days worked": "4.5",
          Gross: "1575.00",
          "UIF taken from worker": "15.75",
          "UIF added by ACE": "15.75",
          "Other deductions": "100.00",
          "Net pay": "1459.25",
          "Sheet status": "Approved",
        },
      ]);
      expect(await lastAudit(tx)).toContainEqual({
        entityType: "accounting_export",
        after: { file: "wages", from: "2099-08-01", to: "2099-08-31", rows: file.rows },
      });
    });
  });

  it("exports approved commission statements with clawbacks netted off and leaves drafts out", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx, { name: "ZZ E2E Export Commission" });
      const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-07-31" });
      // July's commission, paid 15 August.
      const m1 = await makeManagerUser(tx);
      const s1 = await makeStatementRow(tx, m1.id, "2099-07-01");
      await approveStatement(tx, s1.id);
      const earned = await makeLineRow(tx, s1.id, c.customerId, inv, { commissionCents: 80_000 });
      await makeLineRow(tx, s1.id, c.customerId, inv, { commissionCents: 30_000 });
      await makeLineRow(tx, s1.id, c.customerId, inv, {
        rule: "CLAWBACK",
        paymentAllocationId: null,
        reversesLineId: earned.id,
        allocatedCents: -20_000,
        baseCents: -20_000,
        commissionCents: -20_000,
      });
      // Another earner's statement, back to a draft: left out.
      const m2 = await makeManagerUser(tx);
      const s2 = await makeStatementRow(tx, m2.id, "2099-07-01");
      await approveStatement(tx, s2.id);
      await makeLineRow(tx, s2.id, c.customerId, inv, { commissionCents: 55_000 });
      await tx.commissionStatement.update({
        where: { id: s2.id },
        data: { status: "DRAFT", approvedAt: null, approvedById: null },
        select: { id: true },
      });

      const file = await exportCommissionCsv(tx, owner, AUGUST);
      expect(file.filename).toBe("ace-commission-2099-08-01-to-2099-08-31.csv");
      expect(headerOf(file)).toBe(COMMISSION_COLUMNS.join(","));
      const rows = parse(file).filter((r) => [m1.name, m2.name].includes(r.Earner ?? ""));
      expect(rows).toEqual([
        {
          Month: "2099-07",
          Earner: m1.name,
          "Pay date": "2099-08-15",
          "Payments counted": "2",
          "Total commission": "900.00",
          Status: "Approved",
        },
      ]);
      expect(await lastAudit(tx)).toContainEqual({
        entityType: "accounting_export",
        after: { file: "commission", from: "2099-08-01", to: "2099-08-31", rows: file.rows },
      });
    });
  });

  it("refuses a manager and crew for every file, and writes no audit line for them", async () => {
    await withRollback(async (tx) => {
      for (const fn of [
        exportInvoicesCsv,
        exportPaymentsCsv,
        exportWagesCsv,
        exportCommissionCsv,
      ]) {
        await expect(fn(tx, manager, AUGUST)).rejects.toThrow("You do not have access");
        await expect(fn(tx, crew, AUGUST)).rejects.toThrow("You do not have access");
      }
      const refused = await tx.auditLog.count({
        where: { actorId: { in: [manager.id, crew.id] }, action: "accounting.exported" },
      });
      expect(refused).toBe(0);
    });
  });

  it("refuses a range with too many rows instead of cutting it short, and a bad range", async () => {
    await withRollback(async (tx) => {
      await makeInvoicesAndPayments(tx);
      const before = (await lastAudit(tx)).length;
      await expect(exportPaymentsCsv(tx, owner, { ...AUGUST, maxRows: 1 })).rejects.toThrow(
        "Pick a shorter range",
      );
      await expect(
        exportInvoicesCsv(tx, owner, { from: "2099-08-31", to: "2099-08-01", now: NOW }),
      ).rejects.toThrow("pick the dates again");
      await expect(
        exportInvoicesCsv(tx, owner, { from: "2099-09-01", to: "2099-09-11", now: NOW }),
      ).rejects.toThrow("cannot be after today");
      expect(await lastAudit(tx)).toHaveLength(before);
    });
  });
});
