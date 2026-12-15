import { describe, expect, it } from "vitest";
import { COMMISSION_MESSAGES as C } from "./labels";
import {
  commissionSettingsSchema,
  markPaidSchema,
  reopenSchema,
  setBroughtBySchema,
} from "./schemas";

const UUID = "11111111-1111-4111-8111-111111111111";
const GOOD = {
  managerMonthlyBps: 1500,
  ownerFirstInvoiceBps: 1000,
  onceOffBps: 1000,
  firstYearMonths: 12,
  commissionManagerId: UUID,
  commissionStartsOn: "2099-01-01",
};

const message = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? null : r.error?.issues[0]?.message;

describe("commissionSettingsSchema", () => {
  it("accepts good settings, and an empty earner and date (commission off)", () => {
    expect(commissionSettingsSchema.safeParse(GOOD).success).toBe(true);
    expect(
      commissionSettingsSchema.safeParse({
        ...GOOD,
        commissionManagerId: null,
        commissionStartsOn: null,
      }).success,
    ).toBe(true);
  });
  it("keeps each rate between 0 and 50 percent", () => {
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, onceOffBps: 5001 }))).toBe(
      C.rateRule,
    );
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, onceOffBps: -1 }))).toBe(
      C.rateRule,
    );
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, onceOffBps: 10.5 }))).toBe(
      C.rateRule,
    );
  });
  it("keeps the months between 1 and 60", () => {
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, firstYearMonths: 0 }))).toBe(
      C.monthsRule,
    );
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, firstYearMonths: 61 }))).toBe(
      C.monthsRule,
    );
  });
  it("refuses a bad earner id or date", () => {
    expect(
      message(commissionSettingsSchema.safeParse({ ...GOOD, commissionManagerId: "nope" })),
    ).toBe(C.staffNotFound);
    expect(
      message(commissionSettingsSchema.safeParse({ ...GOOD, commissionStartsOn: "2099-02-30" })),
    ).toBe(C.badDate);
  });
});

describe("markPaidSchema and reopenSchema", () => {
  it("need a real id and date, and a trimmed reason", () => {
    expect(markPaidSchema.safeParse({ statementId: UUID, paidOn: "2099-04-15" }).success).toBe(
      true,
    );
    expect(message(markPaidSchema.safeParse({ statementId: "x", paidOn: "2099-04-15" }))).toBe(
      C.statementNotFound,
    );
    expect(message(markPaidSchema.safeParse({ statementId: UUID, paidOn: "15 April" }))).toBe(
      C.badPayDate,
    );
    expect(reopenSchema.parse({ statementId: UUID, reason: "  typo  " }).reason).toBe("typo");
    expect(message(reopenSchema.safeParse({ statementId: UUID, reason: "   " }))).toBe(
      C.reasonNeeded,
    );
  });
});

describe("setBroughtBySchema", () => {
  it("takes a customer and a staff id or null (the owner)", () => {
    expect(setBroughtBySchema.safeParse({ customerId: UUID, staffUserId: UUID }).success).toBe(
      true,
    );
    expect(setBroughtBySchema.safeParse({ customerId: UUID, staffUserId: null }).success).toBe(
      true,
    );
    expect(message(setBroughtBySchema.safeParse({ customerId: "x", staffUserId: null }))).toBe(
      C.customerNotFound,
    );
    expect(message(setBroughtBySchema.safeParse({ customerId: UUID, staffUserId: "x" }))).toBe(
      C.staffNotFound,
    );
  });
});
