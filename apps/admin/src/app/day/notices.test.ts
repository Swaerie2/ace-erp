import { describe, expect, it } from "vitest";
import { dayNotice } from "./notices";

describe("dayNotice", () => {
  it("returns the words for a known code", () => {
    expect(dayNotice("completed")).toBe("Job completed.");
    expect(dayNotice("not-done")).toBe("Recorded as Not done.");
  });

  it("returns null for no code or an unknown one", () => {
    expect(dayNotice(undefined)).toBeNull();
    expect(dayNotice("")).toBeNull();
    expect(dayNotice("other")).toBeNull();
  });

  it("returns null for names every object inherits", () => {
    for (const code of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      expect(dayNotice(code)).toBeNull();
    }
  });
});
