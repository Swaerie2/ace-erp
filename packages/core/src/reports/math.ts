// Pure maths for the owner's business report. No database. Months are "YYYY-MM", dates "YYYY-MM-DD" (South
// African dates), money is whole cents.

import { addMonths, firstDayOf, isMonthString, monthOf } from "../invoices/dates";
import { formatZAR } from "../money";
import { fromDateString, todaySA } from "../quotes/reference";
import { UNNAMED_CATEGORY } from "./labels";

/** How many months the picker offers: the current month and the 35 before it. */
export const REPORT_MONTHS_BACK = 36;
/** How many months the table shows, ending at the chosen month. */
export const YEAR_MONTHS = 12;
/** How many customers the "owing the most" list shows. */
export const TOP_DEBTORS = 10;

/** The months the picker offers, newest first. */
export function reportMonthChoices(today: string): string[] {
  const current = monthOf(today);
  return Array.from({ length: REPORT_MONTHS_BACK }, (_, i) => addMonths(current, -i));
}

/** The month asked for when it is one of the offered months, otherwise the current month. */
export function pickReportMonth(value: string | null | undefined, today: string): string {
  const current = monthOf(today);
  if (typeof value !== "string" || !isMonthString(value)) return current;
  const oldest = addMonths(current, -(REPORT_MONTHS_BACK - 1));
  return value >= oldest && value <= current ? value : current;
}

/** For date columns: the 1st of the month up to (not including) the 1st of the next month. */
export function monthDateRange(month: string): { from: Date; to: Date } {
  return {
    from: fromDateString(firstDayOf(month)),
    to: fromDateString(firstDayOf(addMonths(month, 1))),
  };
}

/** Midnight in South Africa (always two hours ahead of UTC, no summer time) on this date. */
function saMidnight(date: string): Date {
  return new Date(`${date}T00:00:00+02:00`);
}

/** For time columns: South African midnight on the 1st up to South African midnight on the next 1st. */
export function monthInstantRange(month: string): { from: Date; to: Date } {
  return {
    from: saMidnight(firstDayOf(month)),
    to: saMidnight(firstDayOf(addMonths(month, 1))),
  };
}

/** The South African month a moment falls in. */
export function saMonthOf(moment: Date): string {
  return monthOf(todaySA(moment));
}

/** The twelve months that end at `endMonth`, oldest first. */
export function yearMonths(endMonth: string): string[] {
  return Array.from({ length: YEAR_MONTHS }, (_, i) => addMonths(endMonth, i - (YEAR_MONTHS - 1)));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days after the due date (0 when not yet due, due today, or no due date). */
export function daysLate(dueDate: string | null, today: string): number {
  if (dueDate === null) return 0;
  const days = Math.round(
    (fromDateString(today).getTime() - fromDateString(dueDate).getTime()) / DAY_MS,
  );
  return days > 0 ? days : 0;
}

export const AGEING_BUCKETS = ["NOT_DUE", "LATE_1_30", "LATE_31_60", "LATE_61_PLUS"] as const;
export type AgeingBucket = (typeof AGEING_BUCKETS)[number];

export function ageingBucket(late: number): AgeingBucket {
  if (late <= 0) return "NOT_DUE";
  if (late <= 30) return "LATE_1_30";
  if (late <= 60) return "LATE_31_60";
  return "LATE_61_PLUS";
}

/** An issued invoice, as read for "owed now". */
export type OpenInvoice = {
  id: string;
  billToCustomerId: string;
  totalCents: number;
  dueDate: string | null;
};

export type OwedBucket = { key: AgeingBucket; amountCents: number; count: number };
export type Debtor = {
  customerId: string;
  owedCents: number;
  invoiceCount: number;
  /** Days the oldest unpaid invoice is late (0 when none is late yet). */
  oldestDaysLate: number;
};
export type OwedSummary = {
  totalCents: number;
  invoiceCount: number;
  /** The part of the total that is past its due date (the three late buckets together). */
  lateCents: number;
  lateCount: number;
  buckets: OwedBucket[];
  debtors: Debtor[];
};

/**
 * What is owed today: each invoice's total less what non-voided payments allocated to it, only where that is
 * above zero. Grouped by age and by the bill-to customer (the `top` customers owing the most; ties go to the
 * one with the oldest late invoice, then the customer id, so the order never wobbles).
 */
export function owedNow(
  invoices: readonly OpenInvoice[],
  allocated: ReadonlyMap<string, number>,
  today: string,
  top: number = TOP_DEBTORS,
): OwedSummary {
  const buckets = new Map<AgeingBucket, OwedBucket>(
    AGEING_BUCKETS.map((key) => [key, { key, amountCents: 0, count: 0 }]),
  );
  const debtors = new Map<string, Debtor>();
  let totalCents = 0;
  let invoiceCount = 0;
  let lateCents = 0;
  let lateCount = 0;
  for (const inv of invoices) {
    const balance = inv.totalCents - (allocated.get(inv.id) ?? 0);
    if (balance <= 0) continue;
    const late = daysLate(inv.dueDate, today);
    if (late > 0) {
      lateCents += balance;
      lateCount += 1;
    }
    const bucket = buckets.get(ageingBucket(late));
    if (bucket) {
      bucket.amountCents += balance;
      bucket.count += 1;
    }
    totalCents += balance;
    invoiceCount += 1;
    const d = debtors.get(inv.billToCustomerId) ?? {
      customerId: inv.billToCustomerId,
      owedCents: 0,
      invoiceCount: 0,
      oldestDaysLate: 0,
    };
    d.owedCents += balance;
    d.invoiceCount += 1;
    d.oldestDaysLate = Math.max(d.oldestDaysLate, late);
    debtors.set(inv.billToCustomerId, d);
  }
  const sorted = [...debtors.values()].sort(
    (a, b) =>
      b.owedCents - a.owedCents ||
      b.oldestDaysLate - a.oldestDaysLate ||
      (a.customerId < b.customerId ? -1 : a.customerId > b.customerId ? 1 : 0),
  );
  return {
    totalCents,
    invoiceCount,
    lateCents,
    lateCount,
    buckets: AGEING_BUCKETS.map((key) => buckets.get(key) ?? { key, amountCents: 0, count: 0 }),
    debtors: sorted.slice(0, Math.max(0, top)),
  };
}

/** What is read for the twelve months. Payments come grouped by the day received. */
export type YearInputs = {
  invoices: readonly { issuedAt: Date; totalCents: number }[];
  payments: readonly { receivedOn: string; amountCents: number; count: number }[];
  paySheets: readonly {
    payDate: string;
    grossCents: number;
    uifEmployerCents: number;
    netCents: number;
  }[];
  commission: readonly { payDate: string; commissionCents: number }[];
  /** Expenses that are not voided, grouped by the day they were spent. */
  expenses: readonly { spentOn: string; amountCents: number; count: number }[];
};

export type MonthFigures = {
  month: string;
  billedCents: number;
  billedCount: number;
  receivedCents: number;
  receivedCount: number;
  grossCents: number;
  uifEmployerCents: number;
  netCents: number;
  commissionCents: number;
  paySheetCount: number;
  statementCount: number;
  /** Gross wages plus employer UIF plus commission. */
  staffCostCents: number;
  /** Expenses that are not voided, by the date spent. */
  expensesCents: number;
  expenseCount: number;
  /** Received less staff cost less expenses: a rough cash guide. */
  leftCents: number;
};

/** The twelve months ending at `endMonth`, oldest first. Anything outside them is left out. */
export function assembleYear(endMonth: string, inputs: YearInputs): MonthFigures[] {
  const months = new Map<string, MonthFigures>(
    yearMonths(endMonth).map((month) => [
      month,
      {
        month,
        billedCents: 0,
        billedCount: 0,
        receivedCents: 0,
        receivedCount: 0,
        grossCents: 0,
        uifEmployerCents: 0,
        netCents: 0,
        commissionCents: 0,
        paySheetCount: 0,
        statementCount: 0,
        staffCostCents: 0,
        expensesCents: 0,
        expenseCount: 0,
        leftCents: 0,
      },
    ]),
  );
  for (const inv of inputs.invoices) {
    const m = months.get(saMonthOf(inv.issuedAt));
    if (!m) continue;
    m.billedCents += inv.totalCents;
    m.billedCount += 1;
  }
  for (const p of inputs.payments) {
    const m = months.get(monthOf(p.receivedOn));
    if (!m) continue;
    m.receivedCents += p.amountCents;
    m.receivedCount += p.count;
  }
  for (const s of inputs.paySheets) {
    const m = months.get(monthOf(s.payDate));
    if (!m) continue;
    m.grossCents += s.grossCents;
    m.uifEmployerCents += s.uifEmployerCents;
    m.netCents += s.netCents;
    m.paySheetCount += 1;
  }
  for (const c of inputs.commission) {
    const m = months.get(monthOf(c.payDate));
    if (!m) continue;
    m.commissionCents += c.commissionCents;
    m.statementCount += 1;
  }
  for (const e of inputs.expenses) {
    const m = months.get(monthOf(e.spentOn));
    if (!m) continue;
    m.expensesCents += e.amountCents;
    m.expenseCount += e.count;
  }
  for (const m of months.values()) {
    m.staffCostCents = m.grossCents + m.uifEmployerCents + m.commissionCents;
    m.leftCents = m.receivedCents - m.staffCostCents - m.expensesCents;
  }
  return [...months.values()];
}

export const CLIENT_STATUSES = ["LEAD", "ACTIVE", "PAUSED", "ARCHIVED"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

/** Counts per client status, with every status present. */
export function clientCounts(
  rows: readonly { status: string; count: number }[],
): Record<ClientStatus, number> {
  const out: Record<ClientStatus, number> = { LEAD: 0, ACTIVE: 0, PAUSED: 0, ARCHIVED: 0 };
  for (const r of rows) {
    if ((CLIENT_STATUSES as readonly string[]).includes(r.status)) {
      out[r.status as ClientStatus] += r.count;
    }
  }
  return out;
}

export type ExpenseCategoryFigure = {
  categoryId: string;
  name: string;
  amountCents: number;
  count: number;
};
export type ReportExpenses = {
  totalCents: number;
  count: number;
  byCategory: ExpenseCategoryFigure[];
};

/** The month's expenses by category, largest first (ties by name, then id, so the order never wobbles). */
export function expensesByCategory(
  rows: readonly { categoryId: string; amountCents: number; count: number }[],
  names: ReadonlyMap<string, string>,
): ReportExpenses {
  const byCategory = rows
    .map((r) => ({
      categoryId: r.categoryId,
      name: names.get(r.categoryId) ?? UNNAMED_CATEGORY,
      amountCents: r.amountCents,
      count: r.count,
    }))
    .sort(
      (a, b) =>
        b.amountCents - a.amountCents ||
        a.name.localeCompare(b.name) ||
        (a.categoryId < b.categoryId ? -1 : a.categoryId > b.categoryId ? 1 : 0),
    );
  return {
    totalCents: byCategory.reduce((s, c) => s + c.amountCents, 0),
    count: byCategory.reduce((s, c) => s + c.count, 0),
    byCategory,
  };
}

/**
 * `part` as a whole percent of `whole`, half up, in whole numbers only (no floating point on money). No answer
 * (null) when `whole` is zero or below or `part` is below zero.
 */
export function wholePercent(part: number, whole: number): number | null {
  if (whole <= 0 || part < 0) return null;
  return Math.floor((part * 200 + whole) / (whole * 2));
}

export const COMPARED_FIGURES = [
  "billed",
  "collected",
  "expenses",
  "staffCosts",
  "leftOver",
] as const;
export type ComparedFigure = (typeof COMPARED_FIGURES)[number];
export type FigureChange = {
  key: ComparedFigure;
  nowCents: number;
  lastMonthCents: number;
  /** Now less last month. */
  differenceCents: number;
  direction: "up" | "down" | "same";
};

const FIGURE_OF: Record<ComparedFigure, (m: MonthFigures) => number> = {
  billed: (m) => m.billedCents,
  collected: (m) => m.receivedCents,
  expenses: (m) => m.expensesCents,
  staffCosts: (m) => m.staffCostCents,
  leftOver: (m) => m.leftCents,
};

/** The last month in `year` (the chosen one) against the month before it. */
export function compareWithLastMonth(
  year: readonly MonthFigures[],
): Record<ComparedFigure, FigureChange> {
  const now = year.at(-1);
  const last = year.at(-2);
  if (!now || !last) throw new Error("Two months are needed to compare.");
  const one = (key: ComparedFigure): FigureChange => {
    const nowCents = FIGURE_OF[key](now);
    const lastMonthCents = FIGURE_OF[key](last);
    const differenceCents = nowCents - lastMonthCents;
    return {
      key,
      nowCents,
      lastMonthCents,
      differenceCents,
      direction: differenceCents > 0 ? "up" : differenceCents < 0 ? "down" : "same",
    };
  };
  return {
    billed: one("billed"),
    collected: one("collected"),
    expenses: one("expenses"),
    staffCosts: one("staffCosts"),
    leftOver: one("leftOver"),
  };
}

/** "R200.00 more than October 2099 (R1,000.00)", "... less than ..." or "The same as October 2099 (...)". */
export function changeWords(change: FigureChange, lastMonthLabel: string): string {
  const last = `${lastMonthLabel} (${formatZAR(change.lastMonthCents)})`;
  if (change.direction === "same") return `The same as ${last}`;
  const word = change.direction === "up" ? "more" : "less";
  return `${formatZAR(Math.abs(change.differenceCents))} ${word} than ${last}`;
}
