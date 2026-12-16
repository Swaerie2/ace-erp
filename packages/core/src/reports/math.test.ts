import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ageingBucket,
  assembleYear,
  changeWords,
  clientCounts,
  compareWithLastMonth,
  daysLate,
  expensesByCategory,
  monthDateRange,
  monthInstantRange,
  owedNow,
  pickReportMonth,
  REPORT_MONTHS_BACK,
  reportMonthChoices,
  saMonthOf,
  wholePercent,
  yearMonths,
  type MonthFigures,
  type OpenInvoice,
} from "./math";

describe("choosing the month", () => {
  const today = "2026-12-15";

  it("defaults to the current South African month", () => {
    expect(pickReportMonth(undefined, today)).toBe("2026-12");
    expect(pickReportMonth(null, today)).toBe("2026-12");
    expect(pickReportMonth("", today)).toBe("2026-12");
  });

  it("keeps a month inside the last 36 months", () => {
    expect(pickReportMonth("2026-12", today)).toBe("2026-12");
    expect(pickReportMonth("2026-01", today)).toBe("2026-01");
    expect(pickReportMonth("2024-01", today)).toBe("2024-01");
  });

  it("falls back to the current month outside the 36 months", () => {
    expect(pickReportMonth("2023-12", today)).toBe("2026-12");
    expect(pickReportMonth("2027-01", today)).toBe("2026-12");
    expect(pickReportMonth("2026-13", today)).toBe("2026-12");
    expect(pickReportMonth("2026-1", today)).toBe("2026-12");
    expect(pickReportMonth("nonsense", today)).toBe("2026-12");
  });

  it("offers exactly 36 months, newest first, across the year end", () => {
    const choices = reportMonthChoices("2027-01-03");
    expect(choices).toHaveLength(REPORT_MONTHS_BACK);
    expect(choices[0]).toBe("2027-01");
    expect(choices[1]).toBe("2026-12");
    expect(choices.at(-1)).toBe("2024-02");
    expect(pickReportMonth("2024-02", "2027-01-03")).toBe("2024-02");
    expect(pickReportMonth("2024-01", "2027-01-03")).toBe("2027-01");
  });
});

describe("month ranges", () => {
  it("gives date columns the 1st up to (not including) the 1st of the next month", () => {
    const r = monthDateRange("2026-12");
    expect(r.from.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(r.to.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  it("gives time columns South African midnight (two hours before UTC midnight)", () => {
    const r = monthInstantRange("2027-01");
    expect(r.from.toISOString()).toBe("2026-12-31T22:00:00.000Z");
    expect(r.to.toISOString()).toBe("2027-01-31T22:00:00.000Z");
  });

  it("puts a moment in its South African month, not its UTC month", () => {
    // 23:30 UTC on 31 December is 01:30 on 1 January in South Africa.
    expect(saMonthOf(new Date("2026-12-31T23:30:00.000Z"))).toBe("2027-01");
    expect(saMonthOf(new Date("2026-12-31T21:59:59.000Z"))).toBe("2026-12");
    expect(saMonthOf(new Date("2026-12-31T22:00:00.000Z"))).toBe("2027-01");
  });

  it("lists 12 months ending at the chosen month, oldest first", () => {
    const months = yearMonths("2027-02");
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-03");
    expect(months.at(-1)).toBe("2027-02");
    expect(months).toContain("2026-12");
    expect(months).toContain("2027-01");
  });
});

describe("how late an invoice is", () => {
  it("counts whole days after the due date", () => {
    expect(daysLate("2026-12-15", "2026-12-15")).toBe(0);
    expect(daysLate("2026-12-20", "2026-12-15")).toBe(0);
    expect(daysLate("2026-12-14", "2026-12-15")).toBe(1);
    expect(daysLate("2026-11-30", "2027-01-01")).toBe(32);
    expect(daysLate(null, "2026-12-15")).toBe(0);
  });

  it("puts each edge in the right bucket", () => {
    expect(ageingBucket(0)).toBe("NOT_DUE");
    expect(ageingBucket(1)).toBe("LATE_1_30");
    expect(ageingBucket(30)).toBe("LATE_1_30");
    expect(ageingBucket(31)).toBe("LATE_31_60");
    expect(ageingBucket(60)).toBe("LATE_31_60");
    expect(ageingBucket(61)).toBe("LATE_61_PLUS");
    expect(ageingBucket(400)).toBe("LATE_61_PLUS");
  });
});

describe("what is owed now", () => {
  const today = "2026-12-31";
  const inv = (
    id: string,
    billTo: string,
    totalCents: number,
    dueDate: string | null,
  ): OpenInvoice => ({ id, billToCustomerId: billTo, totalCents, dueDate });

  it("is empty with no invoices", () => {
    const o = owedNow([], new Map(), today);
    expect(o.totalCents).toBe(0);
    expect(o.invoiceCount).toBe(0);
    expect(o.lateCents).toBe(0);
    expect(o.lateCount).toBe(0);
    expect(o.buckets.map((b) => b.amountCents)).toEqual([0, 0, 0, 0]);
    expect(o.debtors).toEqual([]);
  });

  it("takes off what was paid and leaves out paid and overpaid invoices", () => {
    const o = owedNow(
      [
        inv("a", "c1", 10000, "2027-01-10"),
        inv("b", "c1", 5000, "2026-12-01"),
        inv("c", "c2", 3000, "2026-12-01"),
        inv("d", "c3", 2000, "2026-12-01"),
      ],
      new Map([
        ["a", 4000],
        ["c", 3000],
        ["d", 2500],
      ]),
      today,
    );
    expect(o.totalCents).toBe(6000 + 5000);
    expect(o.invoiceCount).toBe(2);
    expect(o.lateCents).toBe(5000);
    expect(o.lateCount).toBe(1);
    expect(o.debtors).toEqual([
      { customerId: "c1", owedCents: 11000, invoiceCount: 2, oldestDaysLate: 30 },
    ]);
  });

  it("sorts the amounts into the four buckets at the edges", () => {
    const o = owedNow(
      [
        inv("due-today", "c1", 100, "2026-12-31"),
        inv("1", "c1", 200, "2026-12-30"),
        inv("30", "c1", 300, "2026-12-01"),
        inv("31", "c1", 400, "2026-11-30"),
        inv("60", "c1", 500, "2026-11-01"),
        inv("61", "c1", 600, "2026-10-31"),
      ],
      new Map(),
      today,
    );
    expect(o.buckets).toEqual([
      { key: "NOT_DUE", amountCents: 100, count: 1 },
      { key: "LATE_1_30", amountCents: 500, count: 2 },
      { key: "LATE_31_60", amountCents: 900, count: 2 },
      { key: "LATE_61_PLUS", amountCents: 600, count: 1 },
    ]);
    expect(o.totalCents).toBe(2100);
    expect(o.lateCents).toBe(2000);
    expect(o.lateCount).toBe(5);
    expect(o.debtors[0]?.oldestDaysLate).toBe(61);
  });

  it("keeps the 10 biggest, breaking ties by the oldest late invoice, then the customer id", () => {
    const invoices: OpenInvoice[] = [];
    for (let i = 0; i < 12; i += 1) {
      invoices.push(inv(`x${i}`, `c${String(i).padStart(2, "0")}`, 1000 + i * 100, "2027-01-31"));
    }
    invoices.push(inv("tieA", "tie-b", 5000, "2026-12-20"));
    invoices.push(inv("tieB", "tie-a", 5000, "2026-12-20"));
    invoices.push(inv("tieC", "tie-c", 5000, "2026-11-20"));
    const o = owedNow(invoices, new Map(), today);
    expect(o.debtors).toHaveLength(10);
    expect(o.debtors.slice(0, 3).map((d) => d.customerId)).toEqual(["tie-c", "tie-a", "tie-b"]);
    expect(o.debtors[3]?.customerId).toBe("c11");
    expect(o.debtors.at(-1)?.customerId).toBe("c05");
  });
});

describe("the twelve months", () => {
  it("is all zeros with no data", () => {
    const year = assembleYear("2026-12", {
      invoices: [],
      payments: [],
      paySheets: [],
      commission: [],
      expenses: [],
    });
    expect(year).toHaveLength(12);
    expect(year.every((m) => m.billedCents === 0 && m.leftCents === 0)).toBe(true);
    expect(year.every((m) => m.expensesCents === 0 && m.expenseCount === 0)).toBe(true);
    expect(year[0]?.month).toBe("2026-01");
    expect(year.at(-1)?.month).toBe("2026-12");
  });

  it("puts each amount in its month and works out staff cost, expenses and what is left", () => {
    const year = assembleYear("2027-01", {
      invoices: [
        // 23:30 UTC on 31 December is 1 January in South Africa.
        { issuedAt: new Date("2026-12-31T23:30:00.000Z"), totalCents: 10000 },
        { issuedAt: new Date("2026-12-31T21:30:00.000Z"), totalCents: 2000 },
        // Before the twelve months: ignored.
        { issuedAt: new Date("2025-12-31T21:30:00.000Z"), totalCents: 99999 },
      ],
      payments: [
        { receivedOn: "2027-01-01", amountCents: 7000, count: 2 },
        { receivedOn: "2026-12-31", amountCents: 1000, count: 1 },
      ],
      paySheets: [
        { payDate: "2027-01-15", grossCents: 3000, uifEmployerCents: 30, netCents: 2970 },
        { payDate: "2027-01-31", grossCents: 1000, uifEmployerCents: 10, netCents: 990 },
      ],
      commission: [
        { payDate: "2027-01-15", commissionCents: 800 },
        // A month with only a clawback: commission goes below zero.
        { payDate: "2026-12-15", commissionCents: -300 },
      ],
      expenses: [
        { spentOn: "2027-01-01", amountCents: 100, count: 1 },
        { spentOn: "2027-01-31", amountCents: 400, count: 2 },
        { spentOn: "2026-12-31", amountCents: 250, count: 1 },
        // Before the twelve months (they start in February 2026): ignored.
        { spentOn: "2026-01-31", amountCents: 99999, count: 9 },
      ],
    });
    const jan = year.at(-1);
    const dec = year.at(-2);
    expect(jan).toMatchObject({
      month: "2027-01",
      billedCents: 10000,
      billedCount: 1,
      receivedCents: 7000,
      receivedCount: 2,
      grossCents: 4000,
      uifEmployerCents: 40,
      netCents: 3960,
      commissionCents: 800,
      paySheetCount: 2,
      statementCount: 1,
      staffCostCents: 4840,
      expensesCents: 500,
      expenseCount: 3,
      leftCents: 1660,
    });
    expect(dec).toMatchObject({
      month: "2026-12",
      billedCents: 2000,
      billedCount: 1,
      receivedCents: 1000,
      commissionCents: -300,
      staffCostCents: -300,
      expensesCents: 250,
      expenseCount: 1,
      leftCents: 1050,
    });
    expect(year.reduce((s, m) => s + m.billedCents, 0)).toBe(12000);
    expect(year.reduce((s, m) => s + m.expensesCents, 0)).toBe(750);
  });
});

describe("client counts", () => {
  it("fills in missing statuses with zero", () => {
    expect(
      clientCounts([
        { status: "ACTIVE", count: 4 },
        { status: "LEAD", count: 1 },
      ]),
    ).toEqual({ LEAD: 1, ACTIVE: 4, PAUSED: 0, ARCHIVED: 0 });
    expect(clientCounts([])).toEqual({ LEAD: 0, ACTIVE: 0, PAUSED: 0, ARCHIVED: 0 });
  });
});

const fig = (month: string, over: Partial<MonthFigures> = {}): MonthFigures => ({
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
  ...over,
});

describe("expenses by category", () => {
  const names = new Map([
    ["c1", "Diesel"],
    ["c2", "Tools"],
    ["c3", "Insurance"],
    ["c4", "Airtime"],
  ]);

  it("is empty with no rows", () => {
    expect(expensesByCategory([], names)).toEqual({ totalCents: 0, count: 0, byCategory: [] });
  });

  it("puts the largest first, then by name, then by id, and adds up", () => {
    const r = expensesByCategory(
      [
        { categoryId: "c1", amountCents: 500, count: 2 },
        { categoryId: "c2", amountCents: 900, count: 1 },
        { categoryId: "c3", amountCents: 500, count: 1 },
        { categoryId: "c4", amountCents: 500, count: 3 },
      ],
      names,
    );
    expect(r.byCategory.map((c) => c.name)).toEqual(["Tools", "Airtime", "Diesel", "Insurance"]);
    expect(r.totalCents).toBe(2400);
    expect(r.count).toBe(7);
    expect(r.byCategory[0]).toEqual({
      categoryId: "c2",
      name: "Tools",
      amountCents: 900,
      count: 1,
    });
  });

  it("names a category it cannot find plainly", () => {
    const r = expensesByCategory([{ categoryId: "gone", amountCents: 1, count: 1 }], names);
    expect(r.byCategory[0]?.name).toBe("Unnamed category");
  });
});

describe("whole percent, half up", () => {
  it("has no answer when the whole is zero or below, or the part is below zero", () => {
    expect(wholePercent(0, 0)).toBeNull();
    expect(wholePercent(500, 0)).toBeNull();
    expect(wholePercent(5, -10)).toBeNull();
    expect(wholePercent(-1, 10)).toBeNull();
  });

  it("rounds half up to a whole percent", () => {
    expect(wholePercent(0, 100)).toBe(0);
    expect(wholePercent(1, 2)).toBe(50);
    expect(wholePercent(1, 3)).toBe(33);
    expect(wholePercent(2, 3)).toBe(67);
    expect(wholePercent(1, 200)).toBe(1); // 0.5 goes up
    expect(wholePercent(1, 201)).toBe(0); // 0.497 goes down
    expect(wholePercent(199, 200)).toBe(100); // 99.5 goes up
    expect(wholePercent(1, 400)).toBe(0);
    expect(wholePercent(150, 100)).toBe(150); // more collected than billed
    expect(wholePercent(123_456_789_00, 123_456_789_00)).toBe(100);
  });
});

describe("this month against last month", () => {
  const year = [
    ...Array.from({ length: 10 }, (_, i) => fig(`2098-${String(i + 1).padStart(2, "0")}`)),
    fig("2099-10", {
      billedCents: 1000,
      receivedCents: 800,
      expensesCents: 300,
      staffCostCents: 200,
      leftCents: 300,
    }),
    fig("2099-11", {
      billedCents: 1500,
      receivedCents: 800,
      expensesCents: 100,
      staffCostCents: 900,
      leftCents: -200,
    }),
  ];

  it("compares the last month in the list with the one before it", () => {
    const c = compareWithLastMonth(year);
    expect(c.billed).toEqual({
      key: "billed",
      nowCents: 1500,
      lastMonthCents: 1000,
      differenceCents: 500,
      direction: "up",
    });
    expect(c.collected).toMatchObject({ differenceCents: 0, direction: "same" });
    expect(c.expenses).toMatchObject({ nowCents: 100, differenceCents: -200, direction: "down" });
    expect(c.staffCosts).toMatchObject({ nowCents: 900, lastMonthCents: 200, direction: "up" });
    expect(c.leftOver).toMatchObject({
      nowCents: -200,
      lastMonthCents: 300,
      differenceCents: -500,
    });
  });

  it("needs two months", () => {
    expect(() => compareWithLastMonth([fig("2099-11")])).toThrow();
  });

  it("says the change in plain words", () => {
    const c = compareWithLastMonth(year);
    expect(changeWords(c.billed, "October 2099")).toBe("R5.00 more than October 2099 (R10.00)");
    expect(changeWords(c.expenses, "October 2099")).toBe("R2.00 less than October 2099 (R3.00)");
    expect(changeWords(c.collected, "October 2099")).toBe("The same as October 2099 (R8.00)");
    expect(changeWords(c.leftOver, "October 2099")).toBe("R5.00 less than October 2099 (R3.00)");
  });
});

describe("the report words", () => {
  it("hold no dash characters", () => {
    for (const f of ["labels.ts", "math.ts"]) {
      expect(readFileSync(join(__dirname, f), "utf8")).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
