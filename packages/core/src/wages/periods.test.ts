import { describe, expect, it } from "vitest";
import { isPeriodStart, nextPeriod, periodFor, periodLabel, previousPeriod } from "./periods";

describe("periodFor", () => {
  it("puts the 1st to the 15th in the first half", () => {
    for (const day of ["2099-03-01", "2099-03-02", "2099-03-15"]) {
      expect(periodFor(day)).toEqual({
        start: "2099-03-01",
        end: "2099-03-15",
        payDate: "2099-03-15",
      });
    }
  });

  it("puts the 16th to the last day in the second half, paid on the last day", () => {
    expect(periodFor("2099-03-16")).toEqual({
      start: "2099-03-16",
      end: "2099-03-31",
      payDate: "2099-03-31",
    });
    expect(periodFor("2099-04-30")).toEqual({
      start: "2099-04-16",
      end: "2099-04-30",
      payDate: "2099-04-30",
    });
  });

  it("handles February, in a leap year and not", () => {
    expect(periodFor("2099-02-20").end).toBe("2099-02-28");
    expect(periodFor("2096-02-20").end).toBe("2096-02-29");
    expect(periodFor("2100-02-16").end).toBe("2100-02-28");
  });
});

describe("previousPeriod and nextPeriod", () => {
  it("steps back and forward across month and year ends", () => {
    expect(previousPeriod(periodFor("2099-03-02"))).toEqual(periodFor("2099-02-20"));
    expect(previousPeriod(periodFor("2099-03-20"))).toEqual(periodFor("2099-03-02"));
    expect(previousPeriod(periodFor("2099-01-05"))).toEqual(periodFor("2098-12-31"));
    expect(nextPeriod(periodFor("2099-03-20"))).toEqual(periodFor("2099-04-01"));
    expect(nextPeriod(periodFor("2099-03-02"))).toEqual(periodFor("2099-03-16"));
    expect(nextPeriod(periodFor("2099-12-20"))).toEqual(periodFor("2100-01-01"));
  });
});

describe("isPeriodStart", () => {
  it("accepts the 1st and the 16th of a real month only", () => {
    expect(isPeriodStart("2099-03-01")).toBe(true);
    expect(isPeriodStart("2099-03-16")).toBe(true);
    expect(isPeriodStart("2099-03-02")).toBe(false);
    expect(isPeriodStart("2099-13-01")).toBe(false);
    expect(isPeriodStart("not a date")).toBe(false);
  });
});

describe("periodLabel", () => {
  it("names the days and the month", () => {
    expect(periodLabel(periodFor("2099-03-02"))).toBe("1 to 15 March 2099");
    expect(periodLabel(periodFor("2099-03-20"))).toBe("16 to 31 March 2099");
    expect(periodLabel(periodFor("2096-02-20"))).toBe("16 to 29 February 2096");
  });

  it("uses no em dash", () => {
    expect(periodLabel(periodFor("2099-12-20"))).not.toContain("\u2014");
  });
});
