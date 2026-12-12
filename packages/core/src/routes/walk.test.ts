import { describe, expect, it } from "vitest";
import { orderIds, walkKey } from "./walk";

describe("walk keys", () => {
  it("puts the smaller id first whichever way round, and ignores letter case", () => {
    const a = "0a000000-0000-4000-8000-000000000001";
    const b = "0b000000-0000-4000-8000-000000000002";
    expect(orderIds(a, b)).toEqual([a, b]);
    expect(orderIds(b, a)).toEqual([a, b]);
    expect(walkKey(b, a)).toBe(`${a}:${b}`);
    expect(walkKey(a.toUpperCase(), b)).toBe(`${a}:${b}`);
  });
});
