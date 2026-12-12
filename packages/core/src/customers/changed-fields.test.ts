import { describe, expect, it } from "vitest";
import { changedFields } from "./store";

describe("changedFields", () => {
  it("treats a missing value and null as the same", () => {
    expect(changedFields({ a: null }, { a: undefined })).toEqual([]);
  });

  it("compares lists by their items, not by identity", () => {
    expect(changedFields({ days: ["Tuesday"] }, { days: ["Tuesday"] })).toEqual([]);
    expect(changedFields({ days: ["Tuesday"] }, { days: ["Tuesday", "Friday"] })).toEqual(["days"]);
    expect(changedFields({ days: [] }, { days: [] })).toEqual([]);
    expect(changedFields({ days: ["Friday", "Tuesday"] }, { days: ["Tuesday", "Friday"] })).toEqual(
      ["days"],
    );
  });

  it("still reports a plain change", () => {
    expect(changedFields({ a: 1, b: "x" }, { a: 2, b: "x" })).toEqual(["a"]);
  });
});
