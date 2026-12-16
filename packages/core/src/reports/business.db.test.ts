// The business report against the development database, with made-up data only (names "ZZ E2E", emails
// @example.com, dates in 2099), inside a transaction that is always rolled back.

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeWorker } from "../attendance/test-helpers";
import { makeLineRow, makeManagerUser, makeStatementRow } from "../commission/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import {
  crew,
  makeBillingCustomer,
  makeIssuedInvoice,
  makePayment,
  manager,
  owner,
} from "../invoices/test-helpers";
import { makeCategory, makeExpenseRow, makeStaffActor } from "../expenses/test-helpers";
import { makeVisit } from "../jobs/test-helpers";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { makeSheetRow } from "../wages/test-helpers";
import { getBusinessReport, type BusinessReport } from "./business";
import { ANONYMISED_CLIENT } from "./labels";

type Tx = Prisma.TransactionClient;

/** "Today": 10 December 2099, 10:00 in South Africa. The report looks at November 2099. */
const NOW = new Date("2099-12-10T08:00:00.000Z");
const MONTH = "2099-11";

const report = (tx: Tx): Promise<BusinessReport> =>
  getBusinessReport(tx, owner, { month: MONTH, now: NOW });

const bucket = (r: BusinessReport, key: string) => {
  const b = r.owed.buckets.find((x) => x.key === key);
  if (!b) throw new Error(`no bucket ${key}`);
  return b;
};

const LINE = {
  workerName: "ZZ E2E Worker",
  jobTitle: "Garden worker",
  halfDays: 0,
  dayDetail: [],
  extraGrossCents: 0,
  deductionsCents: 0,
};

async function approveSheet(tx: Tx, id: string): Promise<void> {
  await tx.paySheet.update({
    where: { id },
    data: { status: "APPROVED", approvedAt: new Date(), approvedById: "ZZ E2E" },
    select: { id: true },
  });
}

async function payLine(
  tx: Tx,
  sheetId: string,
  memberId: string,
  grossCents: number,
  uifCents: number,
): Promise<void> {
  await tx.paySheetLine.create({
    data: {
      sheetId,
      memberId,
      ...LINE,
      fullDays: 1,
      daysPayCents: grossCents,
      grossCents,
      uifEmployeeCents: uifCents,
      uifEmployerCents: uifCents,
      netCents: grossCents - uifCents,
    },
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

describe.skipIf(!dbTestsEnabled)("the business report", () => {
  it("adds up a small made-up month", async () => {
    await withRollback(async (tx) => {
      const before = await report(tx);

      // Clients: two active, one lead, one anonymised (never counted, never named).
      const a = await makeBillingCustomer(tx, { name: "ZZ E2E Report A" });
      const b = await makeBillingCustomer(tx, { name: "ZZ E2E Report B" });
      const lead = await makeBillingCustomer(tx, { status: "LEAD" });
      const gone = await makeBillingCustomer(tx, { name: "ZZ E2E Report Gone" });
      await tx.customer.update({
        where: { id: gone.customerId },
        data: { anonymisedAt: new Date() },
        select: { id: true },
      });
      // A joined on 10 November (South Africa); the lead at 01:00 on 1 December in South Africa.
      await tx.customer.update({
        where: { id: a.customerId },
        data: { createdAt: new Date("2099-11-10T08:00:00.000Z") },
        select: { id: true },
      });
      await tx.customer.update({
        where: { id: lead.customerId },
        data: { createdAt: new Date("2099-11-30T23:00:00.000Z") },
        select: { id: true },
      });

      // Invoices: two issued in November, one issued in October to the anonymised client.
      const inv1 = await makeIssuedInvoice(tx, {
        customerId: a.customerId,
        totalCents: 300_000_000,
        dueDate: "2099-11-30",
        issuedOn: "2099-11-05",
      });
      const inv2 = await makeIssuedInvoice(tx, {
        customerId: b.customerId,
        totalCents: 200_000_000,
        dueDate: "2099-12-31",
        issuedOn: "2099-11-20",
      });
      await makeIssuedInvoice(tx, {
        customerId: gone.customerId,
        totalCents: 400_000_000,
        dueDate: "2099-10-05",
        issuedOn: "2099-10-01",
      });
      // A void invoice and a draft invoice in November: both left out everywhere.
      const voided = await makeIssuedInvoice(tx, {
        customerId: a.customerId,
        totalCents: 7_000_000,
        dueDate: "2099-11-30",
        issuedOn: "2099-11-06",
      });
      await tx.invoice.update({
        where: { id: voided },
        data: { status: "VOID", voidedAt: new Date(), voidedById: "ZZ E2E" },
        select: { id: true },
      });
      await tx.invoice.create({
        data: {
          customerId: a.customerId,
          billToCustomerId: a.customerId,
          kind: "ONCE_OFF",
          status: "DRAFT",
          dueDate: fromDateString("2099-11-30"),
          totalCents: 9_000_000,
        },
        select: { id: true },
      });

      // Payments: one partly allocated (the rest is a credit), one voided.
      await makePayment(tx, {
        payerCustomerId: a.customerId,
        amountCents: 120_000_000,
        receivedOn: "2099-11-25",
        allocations: [{ invoiceId: inv1, amountCents: 100_000_000 }],
      });
      await makePayment(tx, {
        payerCustomerId: b.customerId,
        amountCents: 50_000_000,
        receivedOn: "2099-11-26",
        allocations: [{ invoiceId: inv2, amountCents: 50_000_000 }],
        voided: true,
      });

      // Pay sheets: the first half of November approved (counted); the second half back to a draft with a
      // line still on it (not counted).
      const w1 = await makeWorker(tx);
      const w2 = await makeWorker(tx);
      const first = await makeSheetRow(tx, "2099-11-02");
      await approveSheet(tx, first.id);
      await payLine(tx, first.id, w1.memberId, 70_000, 700);
      await payLine(tx, first.id, w2.memberId, 50_000, 500);
      const second = await makeSheetRow(tx, "2099-11-20");
      await approveSheet(tx, second.id);
      await payLine(tx, second.id, w1.memberId, 999_000, 9_990);
      await tx.paySheet.update({
        where: { id: second.id },
        data: { status: "DRAFT", approvedAt: null, approvedById: null },
        select: { id: true },
      });

      // Commission for October (paid 15 November): one approved statement with a line and a clawback;
      // one statement back to a draft with a line on it (not counted).
      const m1 = await makeManagerUser(tx);
      const s1 = await makeStatementRow(tx, m1.id, "2099-10-01");
      await approveStatement(tx, s1.id);
      const earned = await makeLineRow(tx, s1.id, a.customerId, inv1, { commissionCents: 80_000 });
      await makeLineRow(tx, s1.id, a.customerId, inv1, {
        rule: "CLAWBACK",
        paymentAllocationId: null,
        reversesLineId: earned.id,
        allocatedCents: -20_000,
        baseCents: -20_000,
        commissionCents: -20_000,
      });
      const m2 = await makeManagerUser(tx);
      const s2 = await makeStatementRow(tx, m2.id, "2099-10-01");
      await approveStatement(tx, s2.id);
      await makeLineRow(tx, s2.id, a.customerId, inv1, {
        paymentAllocationId: randomUUID(),
        commissionCents: 55_000,
      });
      await tx.commissionStatement.update({
        where: { id: s2.id },
        data: { status: "DRAFT", approvedAt: null, approvedById: null },
        select: { id: true },
      });

      // Visits: two done and one missed in November; one done in December and one planned in November.
      const v = { propertyId: a.propertyId, teamId: w1.teamId };
      await makeVisit(tx, { ...v, date: "2099-11-01", status: "COMPLETED" });
      await makeVisit(tx, { ...v, date: "2099-11-30", status: "COMPLETED", position: 2 });
      await makeVisit(tx, { ...v, date: "2099-11-15", status: "MISSED" });
      await makeVisit(tx, { ...v, date: "2099-12-01", status: "COMPLETED" });
      await makeVisit(tx, { ...v, date: "2099-11-16", status: "PLANNED" });

      const r = await report(tx);

      expect(r.month).toBe(MONTH);
      expect(r.today).toBe("2099-12-10");

      // 1. November money.
      expect(r.thisMonth.billedCents).toBe(500_000_000);
      expect(r.thisMonth.billedCount).toBe(2);
      expect(r.thisMonth.receivedCents).toBe(120_000_000);
      expect(r.thisMonth.receivedCount).toBe(1);

      // 2. Owed now: inv1 200,000,000 (10 days late), inv2 200,000,000 (not due), the October invoice
      // 400,000,000 (66 days late, the largest). The voided payment does not reduce inv2; the credit is not netted.
      expect(r.owed.totalCents - before.owed.totalCents).toBe(800_000_000);
      expect(r.owed.invoiceCount - before.owed.invoiceCount).toBe(3);
      expect(bucket(r, "NOT_DUE").amountCents - bucket(before, "NOT_DUE").amountCents).toBe(
        200_000_000,
      );
      expect(bucket(r, "LATE_1_30").amountCents - bucket(before, "LATE_1_30").amountCents).toBe(
        200_000_000,
      );
      expect(bucket(r, "LATE_31_60").amountCents - bucket(before, "LATE_31_60").amountCents).toBe(
        0,
      );
      expect(
        bucket(r, "LATE_61_PLUS").amountCents - bucket(before, "LATE_61_PLUS").amountCents,
      ).toBe(400_000_000);
      const mine = r.owed.topDebtors.filter((d) =>
        [a.customerId, b.customerId].includes(d.customerId),
      );
      // A tie on the amount: the one with the late invoice comes first.
      expect(mine).toEqual([
        {
          customerId: a.customerId,
          name: "ZZ E2E Report A",
          owedCents: 200_000_000,
          invoiceCount: 1,
          daysLate: 10,
        },
        {
          customerId: b.customerId,
          name: "ZZ E2E Report B",
          owedCents: 200_000_000,
          invoiceCount: 1,
          daysLate: 0,
        },
      ]);
      const goneRow = r.owed.topDebtors.find((d) => d.customerId === gone.customerId);
      expect(goneRow).toBeDefined();
      expect(goneRow?.name).toBe(ANONYMISED_CLIENT);
      expect(r.owed.topDebtors.some((d) => d.name === "ZZ E2E Report Gone")).toBe(false);

      // 3. Clients (the anonymised one is not counted).
      expect(r.clients.ACTIVE - before.clients.ACTIVE).toBe(2);
      expect(r.clients.LEAD - before.clients.LEAD).toBe(1);
      expect(r.clients.newThisMonth - before.clients.newThisMonth).toBe(1);

      // 4. Work.
      expect(r.work.done - before.work.done).toBe(2);
      expect(r.work.missed - before.work.missed).toBe(1);

      // 5. Staff costs by pay date in November.
      expect(r.thisMonth.grossCents).toBe(120_000);
      expect(r.thisMonth.uifEmployerCents).toBe(1_200);
      expect(r.thisMonth.netCents).toBe(118_800);
      expect(r.thisMonth.paySheetCount).toBe(1);
      expect(r.thisMonth.commissionCents).toBe(60_000);
      expect(r.thisMonth.statementCount).toBe(1);
      expect(r.thisMonth.staffCostCents).toBe(181_200);
      expect(r.thisMonth.expensesCents).toBe(before.thisMonth.expensesCents);
      expect(r.thisMonth.leftCents).toBe(120_000_000 - 181_200 - r.thisMonth.expensesCents);
      // Late: inv1 (10 days) and the October invoice (66 days); inv2 is not due yet.
      expect(r.owed.lateCents - before.owed.lateCents).toBe(600_000_000);
      expect(r.owed.lateCount - before.owed.lateCount).toBe(2);
      expect(r.collectedPercent).toBe(24); // 120,000,000 of 500,000,000
      expect(r.lastMonthLabel).toBe("October 2099");

      // 6. The twelve months end at November, oldest first; October has the anonymised client's invoice.
      expect(r.year).toHaveLength(12);
      expect(r.year[0]?.month).toBe("2098-12");
      expect(r.year.at(-1)).toEqual(r.thisMonth);
      expect(r.year.at(-2)).toMatchObject({ month: "2099-10", billedCents: 400_000_000 });
    });
  });

  it("counts the month's expenses by the date spent, leaving voided ones out", async () => {
    await withRollback(async (tx) => {
      const before = await report(tx);
      const who = await makeStaffActor(tx, "OWNER");
      const fuel = await makeCategory(tx, { name: "ZZ E2E Report Fuel" });
      const tools = await makeCategory(tx, { name: "ZZ E2E Report Tools" });
      const old = await makeCategory(tx, { name: "ZZ E2E Report Old" });
      const spend = (categoryId: string, spentOn: string, amountCents: number) =>
        makeExpenseRow(tx, {
          categoryId,
          loggedById: who.id,
          spentOn: fromDateString(spentOn),
          amountCents,
        });

      // November 2099, both edges included.
      await spend(fuel.id, "2099-11-01", 30_000);
      await spend(fuel.id, "2099-11-30", 20_000);
      await spend(tools.id, "2099-11-15", 70_000);
      await spend(old.id, "2099-11-20", 5_000);
      // The day before and the day after November: not in November.
      await spend(fuel.id, "2099-10-31", 11_000);
      await spend(fuel.id, "2099-12-01", 99_000);
      // Voided in November: never counted.
      const wrong = await spend(tools.id, "2099-11-16", 444_000);
      await tx.expense.update({
        where: { id: wrong.id },
        data: { voidedAt: new Date(), voidedById: who.id, voidReason: "ZZ E2E typed twice" },
        select: { id: true },
      });
      // A switched-off category is still named.
      await tx.expenseCategory.update({
        where: { id: old.id },
        data: { active: false },
        select: { id: true },
      });

      const r = await report(tx);
      const prevOf = (x: BusinessReport) => x.year.at(-2);

      expect(r.thisMonth.expensesCents - before.thisMonth.expensesCents).toBe(125_000);
      expect(r.thisMonth.expenseCount - before.thisMonth.expenseCount).toBe(4);
      expect(r.expenses.totalCents).toBe(r.thisMonth.expensesCents);
      expect(r.expenses.count).toBe(r.thisMonth.expenseCount);
      expect(
        r.expenses.byCategory.filter((c) => [fuel.id, tools.id, old.id].includes(c.categoryId)),
      ).toEqual([
        { categoryId: tools.id, name: "ZZ E2E Report Tools", amountCents: 70_000, count: 1 },
        { categoryId: fuel.id, name: "ZZ E2E Report Fuel", amountCents: 50_000, count: 2 },
        { categoryId: old.id, name: "ZZ E2E Report Old", amountCents: 5_000, count: 1 },
      ]);

      // October holds the 31 October one; Left over drops by exactly November's expenses.
      expect((prevOf(r)?.expensesCents ?? 0) - (prevOf(before)?.expensesCents ?? 0)).toBe(11_000);
      expect(r.thisMonth.leftCents - before.thisMonth.leftCents).toBe(-125_000);

      // The comparison comes from the twelve months already read.
      expect(r.changes.expenses.nowCents).toBe(r.thisMonth.expensesCents);
      expect(r.changes.expenses.lastMonthCents).toBe(prevOf(r)?.expensesCents);
      expect(r.changes.expenses.differenceCents - before.changes.expenses.differenceCents).toBe(
        125_000 - 11_000,
      );
      expect(r.changes.leftOver.nowCents).toBe(r.thisMonth.leftCents);
    });
  });

  it("falls back to the current month for a month outside the last 36", async () => {
    await withRollback(async (tx) => {
      const r = await getBusinessReport(tx, owner, { month: "2095-01", now: NOW });
      expect(r.month).toBe("2099-12");
      expect(r.monthChoices).toHaveLength(36);
      expect(r.monthChoices[0]).toEqual({ value: "2099-12", label: "December 2099" });
    });
  });

  it("refuses a manager and crew", async () => {
    await withRollback(async (tx) => {
      await expect(getBusinessReport(tx, manager, { month: MONTH, now: NOW })).rejects.toThrow();
      await expect(getBusinessReport(tx, crew, { month: MONTH, now: NOW })).rejects.toThrow();
    });
  });
});
