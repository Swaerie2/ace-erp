import { describe, expect, it } from "vitest";
import { attendanceFlags, mapLink, type FlagInput } from "./rules";

const base: FlagInput = {
  date: "2099-03-02",
  source: "CHECKED_IN",
  locationMissing: false,
  checkOutAt: new Date("2099-03-02T13:00:00Z"),
  checkOutKind: "ALL",
  checkOutLat: -26.2,
};

describe("attendanceFlags", () => {
  it("has no flags for a clean day", () => {
    expect(attendanceFlags(base, "2099-03-02")).toEqual([]);
  });
  it("flags a missing check out only once the day has passed", () => {
    const open = { ...base, checkOutAt: null, checkOutKind: null, checkOutLat: null };
    expect(attendanceFlags(open, "2099-03-02")).toEqual([]);
    expect(attendanceFlags(open, "2099-03-03")).toEqual(["NO_CHECK_OUT"]);
  });
  it("flags a check in without location and a sign out without location", () => {
    expect(attendanceFlags({ ...base, locationMissing: true }, "2099-03-02")).toEqual([
      "NO_LOCATION",
    ]);
    expect(attendanceFlags({ ...base, checkOutLat: null }, "2099-03-02")).toEqual(["NO_LOCATION"]);
  });
  it("flags a day added by staff and does not expect a location for it", () => {
    const added = { ...base, source: "ADDED_BY_STAFF" as const, checkOutLat: null };
    expect(attendanceFlags(added, "2099-03-02")).toEqual(["ADDED_BY_STAFF"]);
  });
  it("flags an early sign out", () => {
    expect(attendanceFlags({ ...base, checkOutKind: "MANUAL" }, "2099-03-02")).toEqual([
      "EARLY_SIGN_OUT",
    ]);
  });
});

describe("mapLink", () => {
  it("builds a plain map address from numbers only", () => {
    expect(mapLink(-26.18, 28.25)).toBe("https://www.google.com/maps?q=-26.18,28.25");
  });
  it("refuses coordinates that are not finite or out of range", () => {
    expect(mapLink(Number.NaN, 1)).toBeNull();
    expect(mapLink(95, 1)).toBeNull();
    expect(mapLink(1, 181)).toBeNull();
  });
});
