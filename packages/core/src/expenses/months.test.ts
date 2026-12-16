import { describe, expect, it } from "vitest";
import { chargeDate, dueMonths, startMonthAllowed, type MonthlyPlan } from "./months";

const plan = (over: Partial<MonthlyPlan>): MonthlyPlan => ({
  startsMonth: "2099-01",
  endsMonth: null,
  dayOfMonth: 5,
  active: true,
  ...over,
});

describe("chargeDate", () => {
  it("puts the day in the month", () => {
    expect(chargeDate("2099-03", 5)).toBe("2099-03-05");
    expect(chargeDate("2099-02", 28)).toBe("2099-02-28");
  });
});

describe("dueMonths", () => {
  it("gives every month from the first one, this month once its day has come", () => {
    expect(dueMonths(plan({}), "2099-03-10")).toEqual(["2099-01", "2099-02", "2099-03"]);
    expect(dueMonths(plan({ dayOfMonth: 10 }), "2099-03-10")).toEqual([
      "2099-01",
      "2099-02",
      "2099-03",
    ]);
  });
  it("leaves this month out before its day", () => {
    expect(dueMonths(plan({ dayOfMonth: 15 }), "2099-03-10")).toEqual(["2099-01", "2099-02"]);
  });
  it("stops at the last month", () => {
    expect(dueMonths(plan({ endsMonth: "2099-02" }), "2099-03-10")).toEqual(["2099-01", "2099-02"]);
  });
  it("crosses a year end", () => {
    expect(dueMonths(plan({ startsMonth: "2098-11", dayOfMonth: 1 }), "2099-01-01")).toEqual([
      "2098-11",
      "2098-12",
      "2099-01",
    ]);
  });
  it("gives nothing for a future start, a switched off plan or a bad day", () => {
    expect(dueMonths(plan({ startsMonth: "2099-04" }), "2099-03-10")).toEqual([]);
    expect(dueMonths(plan({ active: false }), "2099-03-10")).toEqual([]);
    expect(dueMonths(plan({ dayOfMonth: 29 }), "2099-03-10")).toEqual([]);
  });
});

describe("startMonthAllowed", () => {
  it("allows 12 months back and ahead of this month", () => {
    expect(startMonthAllowed("2098-03", "2099-03-10")).toBe(true);
    expect(startMonthAllowed("2098-02", "2099-03-10")).toBe(false);
    expect(startMonthAllowed("2100-03", "2099-03-10")).toBe(true);
    expect(startMonthAllowed("2100-04", "2099-03-10")).toBe(false);
    expect(startMonthAllowed("2099-13", "2099-03-10")).toBe(false);
  });
});
