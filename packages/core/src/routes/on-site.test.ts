import { describe, expect, it } from "vitest";
import { onSiteMinutes } from "./on-site";

describe("onSiteMinutes", () => {
  it("uses the default until there are two finished visits", () => {
    expect(onSiteMinutes([], 60)).toBe(60);
    expect(onSiteMinutes([45], 60)).toBe(60);
  });

  it("takes the middle of the last five, so one odd visit does not move it", () => {
    expect(onSiteMinutes([40, 50, 60], 60)).toBe(50);
    expect(onSiteMinutes([40, 50], 60)).toBe(45);
    expect(onSiteMinutes([40, 41, 42, 43, 400], 60)).toBe(42);
  });

  it("looks at the newest five only (newest first)", () => {
    // The newest five are 10, 10, 10, 200, 200 (middle 10). All six would give 105.
    expect(onSiteMinutes([10, 10, 10, 200, 200, 200], 60)).toBe(10);
  });

  it("keeps the answer between 10 minutes and 8 hours, and ignores nonsense", () => {
    expect(onSiteMinutes([2, 3], 60)).toBe(10);
    expect(onSiteMinutes([700, 900], 60)).toBe(480);
    expect(onSiteMinutes([0, -5, Number.NaN, 30], 60)).toBe(60);
  });
});
