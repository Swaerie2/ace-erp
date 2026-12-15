import { describe, expect, it } from "vitest";
import { COMMISSION_MESSAGES as C } from "./labels";
import { commissionApproveBlocker } from "./statement";

describe("commissionApproveBlocker", () => {
  it("refuses until the month is over", () => {
    expect(commissionApproveBlocker({ end: "2099-03-31", enabled: true }, "2099-03-31")).toBe(
      C.monthNotEnded,
    );
    expect(commissionApproveBlocker({ end: "2099-03-31", enabled: true }, "2099-03-15")).toBe(
      C.monthNotEnded,
    );
    expect(commissionApproveBlocker({ end: "2099-03-31", enabled: true }, "2099-04-01")).toBeNull();
  });
  it("refuses when commission has been switched off", () => {
    expect(commissionApproveBlocker({ end: "2099-03-31", enabled: false }, "2099-04-01")).toBe(
      C.notEnabled,
    );
  });
});
