import { describe, expect, it } from "vitest";
import {
  checkExportRange,
  defaultExportRange,
  exportDateRange,
  exportFilename,
  exportInstantRange,
  exportRangeDays,
  pickExportRange,
} from "./range";

describe("defaultExportRange", () => {
  it("is the previous full month", () => {
    expect(defaultExportRange("2099-12-15")).toEqual({ from: "2099-11-01", to: "2099-11-30" });
    expect(defaultExportRange("2099-03-01")).toEqual({ from: "2099-02-01", to: "2099-02-28" });
  });

  it("goes back to December of last year in January", () => {
    expect(defaultExportRange("2099-01-10")).toEqual({ from: "2098-12-01", to: "2098-12-31" });
  });

  it("knows a leap February", () => {
    expect(defaultExportRange("2096-03-05")).toEqual({ from: "2096-02-01", to: "2096-02-29" });
  });
});

describe("checkExportRange", () => {
  const today = "2099-12-15";

  it("accepts a good range, up to and including today", () => {
    expect(checkExportRange("2099-12-01", "2099-12-15", today)).toEqual({
      ok: true,
      range: { from: "2099-12-01", to: "2099-12-15" },
    });
    expect(checkExportRange("2099-12-15", "2099-12-15", today).ok).toBe(true);
  });

  it("refuses a To date after today", () => {
    const r = checkExportRange("2099-12-01", "2099-12-16", today);
    expect(r.ok).toBe(false);
  });

  it("refuses a reversed range", () => {
    const r = checkExportRange("2099-11-30", "2099-11-01", today);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.problem).toMatch(/after the To date/);
  });

  it("allows 366 days and refuses 367", () => {
    expect(checkExportRange("2098-12-15", "2099-12-15", today).ok).toBe(true);
    expect(exportRangeDays({ from: "2098-12-15", to: "2099-12-15" })).toBe(366);
    const r = checkExportRange("2098-12-14", "2099-12-15", today);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toMatch(/366 days/);
  });

  it("allows a whole leap year (366 days)", () => {
    expect(exportRangeDays({ from: "2096-01-01", to: "2096-12-31" })).toBe(366);
    expect(checkExportRange("2096-01-01", "2096-12-31", today).ok).toBe(true);
  });

  it("accepts a leap day and refuses a 29 February that does not exist", () => {
    expect(checkExportRange("2096-02-29", "2096-03-01", today).ok).toBe(true);
    expect(checkExportRange("2097-02-29", "2097-03-01", today).ok).toBe(false);
  });

  it("refuses words, missing dates and dates before 2000", () => {
    expect(checkExportRange("yesterday", "2099-12-01", today).ok).toBe(false);
    expect(checkExportRange(null, "2099-12-01", today).ok).toBe(false);
    expect(checkExportRange("2099-12-01", undefined, today).ok).toBe(false);
    expect(checkExportRange("1999-12-01", "1999-12-02", today).ok).toBe(false);
    expect(checkExportRange("2099-13-01", "2099-12-02", today).ok).toBe(false);
  });
});

describe("pickExportRange", () => {
  const today = "2099-12-15";
  const last = { from: "2099-11-01", to: "2099-11-30" };

  it("gives last month with no message when nothing is asked for", () => {
    expect(pickExportRange(undefined, undefined, today)).toEqual({ range: last, message: null });
    expect(pickExportRange("", "", today)).toEqual({ range: last, message: null });
  });

  it("keeps a good range", () => {
    expect(pickExportRange("2099-01-01", "2099-06-30", today)).toEqual({
      range: { from: "2099-01-01", to: "2099-06-30" },
      message: null,
    });
  });

  it("falls back to last month with a plain message", () => {
    for (const [from, to] of [
      ["2099-11-30", "2099-11-01"],
      ["2099-12-01", "2099-12-31"],
      ["2097-01-01", "2099-01-01"],
      ["nonsense", "2099-01-01"],
      ["2099-01-01", ""],
    ] as const) {
      const r = pickExportRange(from, to, today);
      expect(r.range).toEqual(last);
      expect(r.message).toMatch(/last month/);
    }
  });
});

describe("the ranges for the database", () => {
  it("date columns run from the From date up to the day after To", () => {
    const r = exportDateRange({ from: "2099-11-01", to: "2099-11-30" });
    expect(r.gte.toISOString()).toBe("2099-11-01T00:00:00.000Z");
    expect(r.lt.toISOString()).toBe("2099-12-01T00:00:00.000Z");
  });

  it("moments run from South African midnight on From to South African midnight after To", () => {
    const r = exportInstantRange({ from: "2099-11-01", to: "2099-11-30" });
    expect(r.gte.toISOString()).toBe("2099-10-31T22:00:00.000Z");
    expect(r.lt.toISOString()).toBe("2099-11-30T22:00:00.000Z");
  });
});

describe("exportFilename", () => {
  it("names the file after the kind and the range", () => {
    expect(exportFilename("invoices", { from: "2099-11-01", to: "2099-11-30" })).toBe(
      "ace-invoices-2099-11-01-to-2099-11-30.csv",
    );
  });
});
