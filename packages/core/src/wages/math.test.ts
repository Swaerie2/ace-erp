import { describe, expect, it } from "vitest";
import { bpsToPercent, computePay, halfDayPay, percentOf, percentToBps, rateForDay } from "./math";

const RATES = [
  { effectiveFrom: "2099-01-01", dayRateCents: 30000 },
  { effectiveFrom: "2099-03-10", dayRateCents: 35000 },
];

describe("rateForDay", () => {
  it("uses the latest rate on or before the day", () => {
    expect(rateForDay(RATES, "2099-03-09")).toBe(30000);
    expect(rateForDay(RATES, "2099-03-10")).toBe(35000);
    expect(rateForDay(RATES, "2099-12-31")).toBe(35000);
  });
  it("is null before the first rate, and with no rates", () => {
    expect(rateForDay(RATES, "2098-12-31")).toBeNull();
    expect(rateForDay([], "2099-03-10")).toBeNull();
  });
  it("does not depend on the order of the rates", () => {
    expect(rateForDay([...RATES].reverse(), "2099-03-12")).toBe(35000);
  });
});

describe("halfDayPay", () => {
  it("is half, rounded half up", () => {
    expect(halfDayPay(35000)).toBe(17500);
    expect(halfDayPay(35001)).toBe(17501);
    expect(halfDayPay(1)).toBe(1);
  });
});

describe("percentOf", () => {
  it("rounds half up to the cent", () => {
    expect(percentOf(12345, 100)).toBe(123);
    expect(percentOf(12350, 100)).toBe(124);
    expect(percentOf(49, 100)).toBe(0);
    expect(percentOf(50, 100)).toBe(1);
    expect(percentOf(0, 100)).toBe(0);
    expect(percentOf(100000, 0)).toBe(0);
  });
});

describe("percentToBps and bpsToPercent", () => {
  it("reads and writes percentages", () => {
    expect(percentToBps("1")).toBe(100);
    expect(percentToBps(" 1.5 ")).toBe(150);
    expect(percentToBps("0.25")).toBe(25);
    expect(percentToBps("10")).toBe(1000);
    expect(percentToBps("0")).toBe(0);
    expect(bpsToPercent(100)).toBe("1");
    expect(bpsToPercent(150)).toBe("1.5");
    expect(bpsToPercent(125)).toBe("1.25");
    expect(bpsToPercent(0)).toBe("0");
    expect(bpsToPercent(5)).toBe("0.05");
  });
  it("refuses anything else", () => {
    for (const bad of ["", "abc", "1.234", "-1", "1,5", "100.5"]) {
      expect(percentToBps(bad), bad).toBeNull();
    }
  });
});

describe("computePay", () => {
  const base = { rates: RATES, uifEmployeeBps: 100, uifEmployerBps: 100 };

  it("adds days, extras, UIF and deductions the way the owner described", () => {
    const days = [
      ...Array.from({ length: 10 }, (_, i) => ({
        date: `2099-03-${String(16 + i).padStart(2, "0")}`,
        part: "FULL" as const,
      })),
      { date: "2099-03-26", part: "HALF" as const },
      { date: "2099-03-27", part: "HALF" as const },
    ];
    const pay = computePay({
      ...base,
      days,
      adjustments: [
        { kind: "BONUS", amountCents: 20000 },
        { kind: "ADVANCE", amountCents: 50000 },
      ],
    });
    expect(pay.fullDays).toBe(10);
    expect(pay.halfDays).toBe(2);
    expect(pay.daysPayCents).toBe(385000);
    expect(pay.extraGrossCents).toBe(20000);
    expect(pay.grossCents).toBe(405000);
    expect(pay.uifEmployeeCents).toBe(4050);
    expect(pay.uifEmployerCents).toBe(4050);
    expect(pay.deductionsCents).toBe(50000);
    expect(pay.netCents).toBe(350950);
    expect(pay.missingRateDates).toEqual([]);
    expect(pay.dayDetail).toHaveLength(12);
    expect(pay.dayDetail[0]).toEqual({ date: "2099-03-16", part: "FULL", rateCents: 35000 });
  });

  it("uses the rate in force on each day when the rate changes inside the period", () => {
    const pay = computePay({
      ...base,
      days: [
        { date: "2099-03-10", part: "FULL" },
        { date: "2099-03-09", part: "FULL" },
      ],
      adjustments: [],
    });
    expect(pay.dayDetail).toEqual([
      { date: "2099-03-09", part: "FULL", rateCents: 30000 },
      { date: "2099-03-10", part: "FULL", rateCents: 35000 },
    ]);
    expect(pay.daysPayCents).toBe(65000);
  });

  it("counts a day with no rate as worked, pays nothing for it and names it", () => {
    const pay = computePay({
      rates: [{ effectiveFrom: "2099-03-10", dayRateCents: 35000 }],
      uifEmployeeBps: 100,
      uifEmployerBps: 100,
      days: [
        { date: "2099-03-09", part: "FULL" },
        { date: "2099-03-10", part: "HALF" },
      ],
      adjustments: [],
    });
    expect(pay.fullDays).toBe(1);
    expect(pay.halfDays).toBe(1);
    expect(pay.missingRateDates).toEqual(["2099-03-09"]);
    expect(pay.daysPayCents).toBe(17500);
  });

  it("treats paid time off as pay and a fine or loan repayment as a deduction", () => {
    const pay = computePay({
      ...base,
      days: [{ date: "2099-03-10", part: "FULL" }],
      adjustments: [
        { kind: "PAID_TIME_OFF", amountCents: 35000 },
        { kind: "LOAN_REPAYMENT", amountCents: 10000 },
        { kind: "FINE", amountCents: 5000 },
      ],
    });
    expect(pay.grossCents).toBe(70000);
    expect(pay.deductionsCents).toBe(15000);
    expect(pay.uifEmployeeCents).toBe(700);
    expect(pay.netCents).toBe(54300);
  });

  it("goes below zero when deductions are too big (the sheet then refuses approval)", () => {
    const pay = computePay({
      ...base,
      days: [{ date: "2099-03-10", part: "FULL" }],
      adjustments: [{ kind: "ADVANCE", amountCents: 90000 }],
    });
    expect(pay.netCents).toBeLessThan(0);
  });

  it("is all zeros for a worker with only a deduction and no days", () => {
    const pay = computePay({
      ...base,
      days: [],
      adjustments: [{ kind: "FINE", amountCents: 100 }],
    });
    expect(pay.grossCents).toBe(0);
    expect(pay.netCents).toBe(-100);
  });
});
