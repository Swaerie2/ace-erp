import { describe, expect, it } from "vitest";
import { retentionCutoff } from "./cleanup";

describe("retentionCutoff", () => {
  it("is the same day of the month, 12 or 6 months back, on the South African date", () => {
    // 01:30 on 15 June 2099 in South Africa is still 14 June in UTC.
    const now = new Date("2099-06-14T23:30:00.000Z");
    expect(retentionCutoff(now, 12)).toBe("2098-06-15");
    expect(retentionCutoff(now, 6)).toBe("2098-12-15");
  });

  it("uses the last day of a shorter month", () => {
    expect(retentionCutoff(new Date("2099-08-31T08:00:00.000Z"), 6)).toBe("2099-02-28");
    expect(retentionCutoff(new Date("2100-02-28T08:00:00.000Z"), 12)).toBe("2099-02-28");
  });
});
