import { describe, expect, it } from "vitest";
import { monthKey } from "./usage";

describe("monthKey", () => {
  it("is the South African calendar month", () => {
    expect(monthKey(new Date("2099-06-15T10:00:00Z"))).toBe("2099-06");
    // 22:30 UTC on the 30th is 00:30 on the 1st in South Africa.
    expect(monthKey(new Date("2099-06-30T22:30:00Z"))).toBe("2099-07");
  });
});
