import { describe, expect, it } from "vitest";
import { describeChange, resolveDayRange } from "./trail";

describe("describeChange", () => {
  it("words a day part change", () => {
    expect(describeChange({ dayPart: "FULL" }, { dayPart: "HALF" })).toEqual([
      "Day part: full day to half day",
    ]);
  });

  it("words a day added by staff as a day added, not a day part change", () => {
    expect(describeChange({}, { source: "ADDED_BY_STAFF", dayPart: "FULL", teamId: "t1" })).toEqual(
      ["Day added"],
    );
    expect(
      describeChange(null, { source: "ADDED_BY_STAFF", dayPart: "HALF", teamId: "t1" }),
    ).toEqual(["Day added"]);
  });

  it("does not call a real change a day added", () => {
    expect(
      describeChange({ dayPart: "FULL" }, { source: "ADDED_BY_STAFF", dayPart: "HALF" }),
    ).toEqual(["Day part: full day to half day"]);
  });

  it("words a check out time, in South African time", () => {
    expect(
      describeChange({ checkOutAt: "none" }, { checkOutAt: "2099-03-02T13:30:00.000Z" }),
    ).toEqual(["Check out time: none to 15:30"]);
    expect(
      describeChange(
        { checkOutAt: "2099-03-02T13:30:00.000Z" },
        { checkOutAt: "2099-03-02T14:00:00.000Z" },
      ),
    ).toEqual(["Check out time: 15:30 to 16:00"]);
  });

  it("words both changes in a fixed order", () => {
    expect(
      describeChange(
        { dayPart: "HALF", checkOutAt: "none" },
        { dayPart: "FULL", checkOutAt: "2099-03-02T13:30:00.000Z" },
      ),
    ).toEqual(["Day part: half day to full day", "Check out time: none to 15:30"]);
  });

  it("says nothing it does not know, and never throws on odd data", () => {
    expect(describeChange(null, null)).toEqual([]);
    expect(describeChange("x", 5)).toEqual([]);
    expect(describeChange({ other: "a" }, { other: "b" })).toEqual([]);
    expect(describeChange({ dayPart: "WEIRD" }, { dayPart: "HALF" })).toEqual([
      "Day part: changed to half day",
    ]);
    expect(describeChange({}, { checkOutAt: "not a date" })).toEqual(["Check out time: changed"]);
  });

  it("uses no em dash", () => {
    const all = describeChange(
      { dayPart: "FULL", checkOutAt: "none" },
      { dayPart: "HALF", checkOutAt: "2099-03-02T13:30:00.000Z" },
    );
    expect(all.join(" ")).not.toContain("\u2014");
  });
});

describe("resolveDayRange", () => {
  // 20 March 2099 is in the 16 to 31 March period.
  it("defaults to the start of the current pay period up to today", () => {
    expect(resolveDayRange(undefined, undefined, "2099-03-20")).toEqual({
      from: "2099-03-16",
      to: "2099-03-20",
    });
  });

  it("keeps a good range", () => {
    expect(resolveDayRange("2099-03-01", "2099-03-10", "2099-03-20")).toEqual({
      from: "2099-03-01",
      to: "2099-03-10",
    });
  });

  it("falls back to the default for a bad, reversed, future or too long range", () => {
    const fallback = { from: "2099-03-16", to: "2099-03-20" };
    expect(resolveDayRange("nope", "2099-03-10", "2099-03-20")).toEqual(fallback);
    expect(resolveDayRange("2099-03-10", "2099-03-01", "2099-03-20")).toEqual(fallback);
    expect(resolveDayRange("2099-03-10", "2099-03-25", "2099-03-20")).toEqual(fallback);
    expect(resolveDayRange("2098-01-01", "2099-03-20", "2099-03-20")).toEqual(fallback);
    expect(resolveDayRange("2099-02-30", "2099-03-10", "2099-03-20")).toEqual(fallback);
  });

  it("allows exactly 62 days", () => {
    expect(resolveDayRange("2099-01-18", "2099-03-20", "2099-03-20")).toEqual({
      from: "2099-01-18",
      to: "2099-03-20",
    });
    expect(resolveDayRange("2099-01-17", "2099-03-20", "2099-03-20")).toEqual({
      from: "2099-03-16",
      to: "2099-03-20",
    });
  });
});
