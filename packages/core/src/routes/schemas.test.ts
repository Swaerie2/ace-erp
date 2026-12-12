import { describe, expect, it } from "vitest";
import { parseRouteSettingsForm } from "./schemas";

const good = {
  baseAddress: "1 Made Up Yard, Testville",
  dayStart: "07:30",
  dayLengthHours: "8",
  defaultOnSiteMinutes: "60",
  walkLimitMeters: "1000",
  maxMoveSuggestions: "10",
  geocodeCapPerMonth: "500",
  pairCapPerMonth: "20000",
};

describe("parseRouteSettingsForm", () => {
  it("reads the settings form into whole numbers", () => {
    expect(parseRouteSettingsForm(good)).toEqual({
      ok: true,
      data: {
        baseAddress: "1 Made Up Yard, Testville",
        dayStartMinute: 450,
        dayLengthMinutes: 480,
        defaultOnSiteMinutes: 60,
        walkLimitMeters: 1000,
        maxMoveSuggestions: 10,
        geocodeCapPerMonth: 500,
        pairCapPerMonth: 20000,
      },
    });
  });

  it("reads half hours and an empty base address", () => {
    const result = parseRouteSettingsForm({ ...good, dayLengthHours: "7.5", baseAddress: "  " });
    expect(result).toMatchObject({ ok: true, data: { dayLengthMinutes: 450, baseAddress: null } });
  });

  it("names every field that is wrong", () => {
    const result = parseRouteSettingsForm({
      ...good,
      dayStart: "25:00",
      dayLengthHours: "0.5",
      defaultOnSiteMinutes: "5",
      walkLimitMeters: "9000",
      maxMoveSuggestions: "0",
      geocodeCapPerMonth: "-1",
      pairCapPerMonth: "abc",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.fieldErrors).sort()).toEqual([
        "dayLengthHours",
        "dayStart",
        "defaultOnSiteMinutes",
        "geocodeCapPerMonth",
        "maxMoveSuggestions",
        "pairCapPerMonth",
        "walkLimitMeters",
      ]);
    }
  });

  it("refuses an address that is too long", () => {
    expect(parseRouteSettingsForm({ ...good, baseAddress: "x".repeat(301) }).ok).toBe(false);
  });
});
