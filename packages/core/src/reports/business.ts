import { assertRole, OWNER_ONLY, type Actor } from "../customers/access";
import { addMonths, formatMonthLabel } from "../invoices/dates";
import { toDateString, todaySA } from "../quotes/reference";
import { AGEING_WORDS, ANONYMISED_CLIENT } from "./labels";
import {
  assembleYear,
  clientCounts,
  compareWithLastMonth,
  expensesByCategory,
  monthDateRange,
  monthInstantRange,
  owedNow,
  pickReportMonth,
  reportMonthChoices,
  wholePercent,
  yearMonths,
  type AgeingBucket,
  type ClientStatus,
  type ComparedFigure,
  type FigureChange,
  type MonthFigures,
  type ReportExpenses,
} from "./math";
import type { ReportsStore } from "./store";

export type BusinessReport = {
  /** The month shown, "YYYY-MM". */
  month: string;
  monthLabel: string;
  /** The month before the chosen one, for "than October 2099". */
  lastMonthLabel: string;
  /** Today in South Africa, "YYYY-MM-DD". */
  today: string;
  /** The months the picker offers, newest first. */
  monthChoices: { value: string; label: string }[];
  /** The chosen month's figures (the last row of `year`). */
  thisMonth: MonthFigures;
  /** The chosen month's expenses (not voided), by category, largest first. */
  expenses: ReportExpenses;
  /** Billed, Collected, Expenses, Staff costs and Left over against the month before. */
  changes: Record<ComparedFigure, FigureChange>;
  /** Collected as a whole percent of Billed (half up); null when nothing was billed. */
  collectedPercent: number | null;
  /** What is owed today, whatever month is chosen. */
  owed: {
    totalCents: number;
    invoiceCount: number;
    /** Balances past their due date. */
    lateCents: number;
    lateCount: number;
    buckets: { key: AgeingBucket; label: string; amountCents: number; count: number }[];
    topDebtors: {
      customerId: string;
      name: string;
      owedCents: number;
      invoiceCount: number;
      /** Days the oldest unpaid invoice is late (0 when none is late yet). */
      daysLate: number;
    }[];
  };
  /** Clients as they are now (anonymised ones left out), plus those created in the chosen month. */
  clients: Record<ClientStatus, number> & { newThisMonth: number };
  /** Visits in the chosen month. */
  work: { done: number; missed: number };
  /** The twelve months ending at the chosen month, oldest first. */
  year: MonthFigures[];
};

const COUNTED = ["APPROVED", "PAID"] as const;

/**
 * The owner's business report for one month. Read only. `month` is "YYYY-MM"; anything outside the last 36
 * months (or not a month) gives the current South African month. `now` is for tests.
 */
export async function getBusinessReport(
  store: ReportsStore,
  actor: Actor,
  input: { month?: string | null; now?: Date },
): Promise<BusinessReport> {
  assertRole(actor, OWNER_ONLY);
  const today = todaySA(input.now ?? new Date());
  const month = pickReportMonth(input.month, today);
  const months = yearMonths(month);
  const oldest = months[0] ?? month;
  const yearDates = { gte: monthDateRange(oldest).from, lt: monthDateRange(month).to };
  const yearInstants = { gte: monthInstantRange(oldest).from, lt: monthInstantRange(month).to };
  const monthDates = monthDateRange(month);
  const monthInstants = monthInstantRange(month);

  const [
    issued,
    payments,
    sheets,
    sheetSums,
    statements,
    statementSums,
    open,
    allocations,
    statusRows,
    newClients,
    visitRows,
    expenseDays,
    expenseCategories,
    categoryNames,
  ] = await Promise.all([
    store.invoice.findMany({
      where: { status: "ISSUED", issuedAt: yearInstants },
      select: { issuedAt: true, totalCents: true },
    }),
    store.payment.groupBy({
      by: ["receivedOn"],
      where: { voidedAt: null, receivedOn: yearDates },
      _sum: { amountCents: true },
      _count: { _all: true },
    }),
    store.paySheet.findMany({
      where: { status: { in: [...COUNTED] }, payDate: yearDates },
      select: { id: true, payDate: true },
    }),
    store.paySheetLine.groupBy({
      by: ["sheetId"],
      where: { sheet: { status: { in: [...COUNTED] }, payDate: yearDates } },
      _sum: { grossCents: true, uifEmployerCents: true, netCents: true },
    }),
    store.commissionStatement.findMany({
      where: { status: { in: [...COUNTED] }, payDate: yearDates },
      select: { id: true, payDate: true },
    }),
    store.commissionLine.groupBy({
      by: ["statementId"],
      where: { statement: { status: { in: [...COUNTED] }, payDate: yearDates } },
      _sum: { commissionCents: true },
    }),
    store.invoice.findMany({
      where: { status: "ISSUED" },
      select: { id: true, billToCustomerId: true, totalCents: true, dueDate: true },
    }),
    store.paymentAllocation.groupBy({
      by: ["invoiceId"],
      where: { payment: { voidedAt: null }, invoice: { status: "ISSUED" } },
      _sum: { amountCents: true },
    }),
    store.customer.groupBy({
      by: ["status"],
      where: { anonymisedAt: null },
      _count: { _all: true },
    }),
    store.customer.count({
      where: {
        anonymisedAt: null,
        createdAt: { gte: monthInstants.from, lt: monthInstants.to },
      },
    }),
    store.visit.groupBy({
      by: ["status"],
      where: {
        status: { in: ["COMPLETED", "MISSED"] },
        date: { gte: monthDates.from, lt: monthDates.to },
      },
      _count: { _all: true },
    }),
    store.expense.groupBy({
      by: ["spentOn"],
      where: { voidedAt: null, spentOn: yearDates },
      _sum: { amountCents: true },
      _count: { _all: true },
    }),
    store.expense.groupBy({
      by: ["categoryId"],
      where: { voidedAt: null, spentOn: { gte: monthDates.from, lt: monthDates.to } },
      _sum: { amountCents: true },
      _count: { _all: true },
    }),
    // About ten rows; switched-off categories included so old expenses keep their names.
    store.expenseCategory.findMany({ select: { id: true, name: true } }),
  ]);

  const sheetTotals = new Map(sheetSums.map((s) => [s.sheetId, s._sum]));
  const statementTotals = new Map(
    statementSums.map((s) => [s.statementId, s._sum.commissionCents ?? 0]),
  );
  const year = assembleYear(month, {
    invoices: issued.flatMap((i) =>
      i.issuedAt ? [{ issuedAt: i.issuedAt, totalCents: i.totalCents ?? 0 }] : [],
    ),
    payments: payments.map((p) => ({
      receivedOn: toDateString(p.receivedOn),
      amountCents: p._sum.amountCents ?? 0,
      count: p._count._all,
    })),
    paySheets: sheets.map((s) => {
      const sum = sheetTotals.get(s.id);
      return {
        payDate: toDateString(s.payDate),
        grossCents: sum?.grossCents ?? 0,
        uifEmployerCents: sum?.uifEmployerCents ?? 0,
        netCents: sum?.netCents ?? 0,
      };
    }),
    commission: statements.map((s) => ({
      payDate: toDateString(s.payDate),
      commissionCents: statementTotals.get(s.id) ?? 0,
    })),
    expenses: expenseDays.map((e) => ({
      spentOn: toDateString(e.spentOn),
      amountCents: e._sum.amountCents ?? 0,
      count: e._count._all,
    })),
  });

  const owed = owedNow(
    open.map((i) => ({
      id: i.id,
      billToCustomerId: i.billToCustomerId,
      totalCents: i.totalCents ?? 0,
      dueDate: i.dueDate ? toDateString(i.dueDate) : null,
    })),
    new Map(allocations.map((a) => [a.invoiceId, a._sum.amountCents ?? 0])),
    today,
  );
  const names = owed.debtors.length
    ? await store.customer.findMany({
        where: { id: { in: owed.debtors.map((d) => d.customerId) } },
        select: { id: true, displayName: true, anonymisedAt: true },
      })
    : [];
  const nameOf = new Map(
    names.map((c) => [c.id, c.anonymisedAt ? ANONYMISED_CLIENT : c.displayName]),
  );

  const visits = new Map(visitRows.map((v) => [v.status, v._count._all]));
  const thisMonth = year.at(-1);
  if (!thisMonth) throw new Error("The report has no months.");
  const expenses = expensesByCategory(
    expenseCategories.map((e) => ({
      categoryId: e.categoryId,
      amountCents: e._sum.amountCents ?? 0,
      count: e._count._all,
    })),
    new Map(categoryNames.map((c) => [c.id, c.name])),
  );

  return {
    month,
    monthLabel: formatMonthLabel(month),
    lastMonthLabel: formatMonthLabel(addMonths(month, -1)),
    today,
    monthChoices: reportMonthChoices(today).map((value) => ({
      value,
      label: formatMonthLabel(value),
    })),
    thisMonth,
    expenses,
    changes: compareWithLastMonth(year),
    collectedPercent: wholePercent(thisMonth.receivedCents, thisMonth.billedCents),
    owed: {
      totalCents: owed.totalCents,
      invoiceCount: owed.invoiceCount,
      lateCents: owed.lateCents,
      lateCount: owed.lateCount,
      buckets: owed.buckets.map((b) => ({ ...b, label: AGEING_WORDS[b.key] })),
      topDebtors: owed.debtors.map((d) => ({
        customerId: d.customerId,
        name: nameOf.get(d.customerId) ?? ANONYMISED_CLIENT,
        owedCents: d.owedCents,
        invoiceCount: d.invoiceCount,
        daysLate: d.oldestDaysLate,
      })),
    },
    clients: {
      ...clientCounts(statusRows.map((r) => ({ status: r.status, count: r._count._all }))),
      newThisMonth: newClients,
    },
    work: { done: visits.get("COMPLETED") ?? 0, missed: visits.get("MISSED") ?? 0 },
    year,
  };
}
