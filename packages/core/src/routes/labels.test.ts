import { describe, expect, it } from "vitest";
import { BASE_NODE, minutesToTime, ROUTE_DEFAULTS, timeToMinutes } from "./labels";

describe("route labels", () => {
  it("turns minutes after midnight into HH:MM and back", () => {
    expect(minutesToTime(450)).toBe("07:30");
    expect(minutesToTime(0)).toBe("00:00");
    expect(minutesToTime(1020)).toBe("17:00");
    expect(minutesToTime(null)).toBe("");
    expect(minutesToTime(undefined)).toBe("");
    expect(timeToMinutes("07:30")).toBe(450);
    expect(timeToMinutes("7:05")).toBe(425);
    expect(timeToMinutes("23:59")).toBe(1439);
  });

  it("refuses times that are not a time of day", () => {
    for (const bad of ["", "24:00", "12:60", "7", "07-30", "ab:cd", "12:5"]) {
      expect(timeToMinutes(bad), bad).toBeNull();
    }
  });

  it("holds the agreed defaults", () => {
    expect(ROUTE_DEFAULTS).toEqual({
      dayStartMinute: 450,
      dayLengthMinutes: 480,
      defaultOnSiteMinutes: 60,
      walkLimitMeters: 1000,
      maxMoveSuggestions: 10,
      geocodeCapPerMonth: 500,
      pairCapPerMonth: 20000,
    });
    expect(BASE_NODE).toBe("base");
  });
});
