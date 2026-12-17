import { describe, expect, it } from "vitest";
import { allocatedBase, chooseRule, type RuleInput } from "./math";

describe("allocatedBase", () => {
  it("is the whole amount when there is no late fee", () => {
    expect(allocatedBase(100000, 100000, 0)).toBe(100000);
  });
  it("leaves the late fee out in proportion, half up", () => {
    // 100000 x 100000 / 105000 = 95238.09...
    expect(allocatedBase(100000, 105000, 5000)).toBe(95238);
    // 50000 x 100000 / 105000 = 47619.04...
    expect(allocatedBase(50000, 105000, 5000)).toBe(47619);
  });
  it("rounds an exact half up", () => {
    // 2 x 1 / 4 = 0.5 -> 1
    expect(allocatedBase(2, 4, 3)).toBe(1);
  });
  it("is zero when nothing is left after the late fee or the total is not positive", () => {
    expect(allocatedBase(1000, 5000, 5000)).toBe(0);
    expect(allocatedBase(1000, 0, 0)).toBe(0);
  });
  it("does not overflow on big amounts", () => {
    expect(allocatedBase(2_000_000_000, 2_000_000_000, 1)).toBe(1_999_999_999);
  });
});

const RATES = {
  managerMonthlyBps: 1500,
  ownerFirstInvoiceBps: 1000,
  onceOffBps: 1000,
  firstYearMonths: 12,
};
const M = "11111111-1111-4111-8111-111111111111";
const X = "22222222-2222-4222-8222-222222222222";
const FIRST = { invoiceId: "inv-first", month: "2099-01-01" };

const base = (over: Partial<RuleInput>): RuleInput => ({
  invoiceKind: "MONTHLY",
  invoiceId: "inv-first",
  serviceMonth: "2099-01-01",
  broughtById: null,
  commissionManagerId: M,
  existingClient: false,
  firstMonthly: FIRST,
  rates: RATES,
  ...over,
});

describe("chooseRule: once-off", () => {
  it("earns the once-off rate for an owner-brought client, for the commission manager", () => {
    expect(
      chooseRule(base({ invoiceKind: "ONCE_OFF", serviceMonth: null, firstMonthly: null })),
    ).toEqual({
      rule: "ONCE_OFF",
      earnerId: M,
      bps: 1000,
    });
  });
  it("earns the brought-in-by person for their own client", () => {
    expect(
      chooseRule(
        base({ invoiceKind: "ONCE_OFF", serviceMonth: null, firstMonthly: null, broughtById: X }),
      ),
    ).toEqual({ rule: "ONCE_OFF", earnerId: X, bps: 1000 });
  });
});

describe("chooseRule: manager-brought monthly client", () => {
  it("earns the monthly rate in the first month and the eleventh month after", () => {
    expect(chooseRule(base({ broughtById: M }))).toEqual({
      rule: "MANAGER_MONTHLY",
      earnerId: M,
      bps: 1500,
    });
    expect(
      chooseRule(base({ broughtById: M, invoiceId: "inv-12", serviceMonth: "2099-12-01" }))?.rule,
    ).toBe("MANAGER_MONTHLY");
  });
  it("earns nothing from the twelfth month after the first invoice", () => {
    expect(
      chooseRule(base({ broughtById: M, invoiceId: "inv-13", serviceMonth: "2100-01-01" })),
    ).toBeNull();
  });
  it("uses the firstYearMonths setting", () => {
    const six = { ...RATES, firstYearMonths: 6 };
    expect(
      chooseRule(base({ broughtById: M, rates: six, invoiceId: "i", serviceMonth: "2099-06-01" }))
        ?.rule,
    ).toBe("MANAGER_MONTHLY");
    expect(
      chooseRule(base({ broughtById: M, rates: six, invoiceId: "i", serviceMonth: "2099-07-01" })),
    ).toBeNull();
  });
});

describe("chooseRule: owner-brought monthly client", () => {
  it("earns once, on the first monthly invoice, for the commission manager", () => {
    expect(chooseRule(base({}))).toEqual({ rule: "OWNER_FIRST_INVOICE", earnerId: M, bps: 1000 });
  });
  it("earns nothing on later monthly invoices", () => {
    expect(chooseRule(base({ invoiceId: "inv-2", serviceMonth: "2099-02-01" }))).toBeNull();
  });
});

describe("chooseRule: nothing to earn", () => {
  it("is null without a first monthly invoice or a service month", () => {
    expect(chooseRule(base({ firstMonthly: null }))).toBeNull();
    expect(chooseRule(base({ serviceMonth: null }))).toBeNull();
  });
  it("is null when the rate is zero", () => {
    expect(
      chooseRule(
        base({
          invoiceKind: "ONCE_OFF",
          serviceMonth: null,
          firstMonthly: null,
          rates: { ...RATES, onceOffBps: 0 },
        }),
      ),
    ).toBeNull();
  });
});

describe("chooseRule: clients imported with an existing agreement", () => {
  it("never earns the first-invoice share for them", () => {
    expect(chooseRule(base({ existingClient: true }))).toBeNull();
  });
  it("still earns the manager's monthly share on a client the manager brought in", () => {
    expect(chooseRule(base({ existingClient: true, broughtById: X }))?.rule).toBe(
      "MANAGER_MONTHLY",
    );
  });
  it("still earns on once-off work", () => {
    expect(chooseRule(base({ existingClient: true, invoiceKind: "ONCE_OFF" }))?.rule).toBe(
      "ONCE_OFF",
    );
  });
});
