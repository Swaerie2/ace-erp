import { describe, expect, it } from "vitest";
import {
  isMonthStart,
  monthFor,
  monthLabel,
  monthsBetween,
  nextMonth,
  previousMonth,
} from "./months";

describe("monthFor", () => {
  it("gives the first and last day and the 15th of the next month", () => {
    expect(monthFor("2099-03-17")).toEqual({
      start: "2099-03-01",
      end: "2099-03-31",
      payDate: "2099-04-15",
    });
  });
  it("handles February in a normal year and a leap year", () => {
    expect(monthFor("2099-02-10").end).toBe("2099-02-28");
    expect(monthFor("2096-02-10").end).toBe("2096-02-29");
  });
  it("pays a December month in January of the next year", () => {
    expect(monthFor("2099-12-31")).toEqual({
      start: "2099-12-01",
      end: "2099-12-31",
      payDate: "2100-01-15",
    });
  });
});

describe("previousMonth and nextMonth", () => {
  it("steps over a year end", () => {
    expect(previousMonth(monthFor("2100-01-05")).start).toBe("2099-12-01");
    expect(nextMonth(monthFor("2099-12-05")).start).toBe("2100-01-01");
  });
});

describe("isMonthStart", () => {
  it("accepts only the first day of a real month", () => {
    expect(isMonthStart("2099-03-01")).toBe(true);
    expect(isMonthStart("2099-03-02")).toBe(false);
    expect(isMonthStart("2099-13-01")).toBe(false);
    expect(isMonthStart("nope")).toBe(false);
  });
});

describe("monthLabel and monthsBetween", () => {
  it("writes the month in words", () => {
    expect(monthLabel({ start: "2099-03-01" })).toBe("March 2099");
  });
  it("counts whole months between two dates", () => {
    expect(monthsBetween("2099-01-01", "2099-01-01")).toBe(0);
    expect(monthsBetween("2099-01-01", "2099-12-01")).toBe(11);
    expect(monthsBetween("2099-01-01", "2100-01-01")).toBe(12);
    expect(monthsBetween("2099-03-01", "2099-01-01")).toBe(-2);
  });
});
