import { describe, expect, it } from "vitest";
import { DomainError } from "../customers/access";
import {
  VISIT_HORIZON_DAYS,
  addMonthsToDate,
  mondayOf,
  nextMidnightSA,
  nextWeekday,
  occurrences,
} from "./schedule";

describe("VISIT_HORIZON_DAYS", () => {
  it("is four weeks", () => {
    expect(VISIT_HORIZON_DAYS).toBe(28);
  });
});

describe("occurrences", () => {
  // 3 November 2026 is the first Tuesday of that month; 22 December 2026 is a Tuesday.
  it("repeats weekly across a year end", () => {
    expect(occurrences("2026-12-22", "WEEKLY", "2026-12-22", "2027-01-12")).toEqual([
      "2026-12-22",
      "2026-12-29",
      "2027-01-05",
      "2027-01-12",
    ]);
  });

  it("repeats every 2 weeks across a year end", () => {
    expect(occurrences("2026-12-22", "FORTNIGHTLY", "2026-12-01", "2027-01-31")).toEqual([
      "2026-12-22",
      "2027-01-05",
      "2027-01-19",
    ]);
  });

  it("repeats monthly on the same weekday position across a year end", () => {
    expect(occurrences("2026-11-03", "MONTHLY", "2026-11-01", "2027-03-31")).toEqual([
      "2026-11-03",
      "2026-12-01",
      "2027-01-05",
      "2027-02-02",
      "2027-03-02",
    ]);
  });

  it("repeats every 3 months from the start month across a year end", () => {
    expect(occurrences("2026-11-03", "QUARTERLY", "2026-11-01", "2027-08-31")).toEqual([
      "2026-11-03",
      "2027-02-02",
      "2027-05-04",
      "2027-08-03",
    ]);
  });

  it("repeats every 6 months from the start month across a year end", () => {
    expect(occurrences("2026-11-03", "HALF_YEARLY", "2026-11-01", "2027-12-31")).toEqual([
      "2026-11-03",
      "2027-05-04",
      "2027-11-02",
    ]);
  });

  it("repeats yearly on the same weekday position", () => {
    expect(occurrences("2026-11-03", "YEARLY", "2026-11-01", "2028-12-31")).toEqual([
      "2026-11-03",
      "2027-11-02",
      "2028-11-07",
    ]);
  });

  it("treats a fifth weekday as the last such weekday of each month", () => {
    // 29 December 2026 is the fifth Tuesday. March 2027 has five Tuesdays, January and February four.
    expect(occurrences("2026-12-29", "MONTHLY", "2026-12-01", "2027-04-30")).toEqual([
      "2026-12-29",
      "2027-01-26",
      "2027-02-23",
      "2027-03-30",
      "2027-04-27",
    ]);
  });

  it("keeps a fourth weekday fourth, even in a month with five", () => {
    expect(occurrences("2026-12-22", "MONTHLY", "2027-03-01", "2027-03-31")).toEqual([
      "2027-03-23",
    ]);
  });

  it("handles a 29 February start", () => {
    // 29 February 2028 is the fifth Tuesday of that month.
    expect(occurrences("2028-02-29", "WEEKLY", "2028-02-29", "2028-03-07")).toEqual([
      "2028-02-29",
      "2028-03-07",
    ]);
    expect(occurrences("2028-02-29", "MONTHLY", "2028-02-01", "2028-03-31")).toEqual([
      "2028-02-29",
      "2028-03-28",
    ]);
    expect(occurrences("2028-02-29", "YEARLY", "2028-01-01", "2030-12-31")).toEqual([
      "2028-02-29",
      "2029-02-27",
      "2030-02-26",
    ]);
  });

  it("keeps the fortnight phase when the window starts mid-cycle", () => {
    // 10 November is the off week of a fortnight that started on 3 November.
    expect(occurrences("2026-11-03", "FORTNIGHTLY", "2026-11-10", "2026-12-15")).toEqual([
      "2026-11-17",
      "2026-12-01",
      "2026-12-15",
    ]);
    expect(occurrences("2026-11-03", "FORTNIGHTLY", "2027-01-01", "2027-01-31")).toEqual([
      "2027-01-12",
      "2027-01-26",
    ]);
  });

  it("keeps the month cycle when the window starts mid-cycle", () => {
    expect(occurrences("2026-11-03", "QUARTERLY", "2027-03-01", "2027-05-31")).toEqual([
      "2027-05-04",
    ]);
    // The window opens after this month's occurrence.
    expect(occurrences("2026-11-03", "MONTHLY", "2026-12-02", "2027-01-31")).toEqual([
      "2027-01-05",
    ]);
  });

  it("includes both edges of the window", () => {
    expect(occurrences("2026-12-01", "WEEKLY", "2026-12-08", "2026-12-15")).toEqual([
      "2026-12-08",
      "2026-12-15",
    ]);
    expect(occurrences("2026-12-01", "WEEKLY", "2026-12-08", "2026-12-08")).toEqual(["2026-12-08"]);
    expect(occurrences("2026-12-01", "WEEKLY", "2026-12-09", "2026-12-14")).toEqual([]);
    expect(occurrences("2026-11-03", "MONTHLY", "2026-12-01", "2026-12-01")).toEqual([
      "2026-12-01",
    ]);
  });

  it("never returns a date before the start date", () => {
    expect(occurrences("2026-12-08", "WEEKLY", "2026-11-01", "2026-12-08")).toEqual(["2026-12-08"]);
    expect(occurrences("2026-12-08", "MONTHLY", "2026-10-01", "2026-12-07")).toEqual([]);
    expect(occurrences("2026-12-08", "WEEKLY", "2026-11-01", "2026-12-07")).toEqual([]);
  });

  it("returns nothing for a window that ends before it starts", () => {
    expect(occurrences("2026-12-01", "WEEKLY", "2026-12-15", "2026-12-08")).toEqual([]);
    expect(occurrences("2026-12-01", "MONTHLY", "2027-02-01", "2027-01-01")).toEqual([]);
  });
});

describe("nextWeekday", () => {
  // 4 December 2026 is a Friday.
  it("finds the next such day, across a year end too", () => {
    expect(nextWeekday("2026-12-04", "Monday")).toBe("2026-12-07");
    expect(nextWeekday("2026-12-04", "Thursday")).toBe("2026-12-10");
    expect(nextWeekday("2026-12-31", "Friday")).toBe("2027-01-01");
    expect(nextWeekday("2026-12-04", "Sunday")).toBe("2026-12-06");
  });

  it("returns the same day when it is already that weekday", () => {
    expect(nextWeekday("2026-12-04", "Friday")).toBe("2026-12-04");
  });

  it("refuses a name that is not a day of the week", () => {
    expect(() => nextWeekday("2026-12-04", "Someday")).toThrow(DomainError);
    expect(() => nextWeekday("2026-12-04", "")).toThrow("Choose a day of the week.");
  });
});

describe("mondayOf", () => {
  it("gives the Monday that starts the week, with Sunday ending it", () => {
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
    expect(mondayOf("2026-12-04")).toBe("2026-11-30");
    expect(mondayOf("2026-12-06")).toBe("2026-11-30");
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2027-01-03")).toBe("2026-12-28");
  });
});

describe("addMonthsToDate", () => {
  it("moves by whole months in either direction, across a year end", () => {
    expect(addMonthsToDate("2026-11-15", 2)).toBe("2027-01-15");
    expect(addMonthsToDate("2027-01-15", -2)).toBe("2026-11-15");
    expect(addMonthsToDate("2026-12-04", -12)).toBe("2025-12-04");
    expect(addMonthsToDate("2026-12-04", -6)).toBe("2026-06-04");
    expect(addMonthsToDate("2026-12-04", 0)).toBe("2026-12-04");
  });

  it("clamps the day to the end of a shorter month", () => {
    expect(addMonthsToDate("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonthsToDate("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsToDate("2028-02-29", -12)).toBe("2027-02-28");
    expect(addMonthsToDate("2026-12-31", -1)).toBe("2026-11-30");
  });
});

describe("nextMidnightSA", () => {
  const next = (iso: string) => nextMidnightSA(new Date(iso)).toISOString();

  it("is 22:00 UTC the same day just before midnight in South Africa", () => {
    expect(next("2026-12-04T21:59:00.000Z")).toBe("2026-12-04T22:00:00.000Z");
    expect(next("2026-12-04T21:59:59.999Z")).toBe("2026-12-04T22:00:00.000Z");
  });

  it("is a full day later from midnight itself", () => {
    expect(next("2026-12-04T22:00:00.000Z")).toBe("2026-12-05T22:00:00.000Z");
  });

  it("works during the day and across a year end, summer and winter alike", () => {
    expect(next("2026-12-04T08:00:00.000Z")).toBe("2026-12-04T22:00:00.000Z");
    expect(next("2026-12-31T22:00:00.000Z")).toBe("2027-01-01T22:00:00.000Z");
    expect(next("2027-06-30T23:30:00.000Z")).toBe("2027-07-01T22:00:00.000Z");
  });
});
