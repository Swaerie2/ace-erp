import { describe, expect, it } from "vitest";
import { commissionOn, type CommissionSettingsView } from "./settings";

const base: CommissionSettingsView = {
  managerMonthlyBps: 1500,
  ownerFirstInvoiceBps: 1000,
  onceOffBps: 1000,
  firstYearMonths: 12,
  commissionManagerId: "11111111-1111-4111-8111-111111111111",
  commissionStartsOn: "2099-01-01",
};

describe("commissionOn", () => {
  it("is on only when both the earner and the start date are set", () => {
    expect(commissionOn(base)).toEqual({
      managerId: base.commissionManagerId,
      startsOn: "2099-01-01",
    });
    expect(commissionOn({ ...base, commissionManagerId: null })).toBeNull();
    expect(commissionOn({ ...base, commissionStartsOn: null })).toBeNull();
  });
});
