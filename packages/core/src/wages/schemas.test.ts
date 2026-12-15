import { describe, expect, it } from "vitest";
import { WAGES_MESSAGES as W } from "./labels";
import {
  adjustmentSchema,
  markPaidSchema,
  reopenSchema,
  setRateSchema,
  settingsSchema,
} from "./schemas";

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

function firstMessage(result: {
  success: boolean;
  error?: { issues: { message: string }[] };
}): string | undefined {
  return result.error?.issues[0]?.message;
}

describe("setRateSchema", () => {
  const good = { memberId: ID, effectiveFrom: "2099-03-01", dayRateCents: 35000 };
  it("accepts a sound rate", () => {
    expect(setRateSchema.safeParse(good).success).toBe(true);
  });
  it("refuses a rate outside R0.01 to R100 000, a fraction, and a bad date", () => {
    for (const dayRateCents of [0, -5, 10_000_001, 10.5]) {
      const result = setRateSchema.safeParse({ ...good, dayRateCents });
      expect(result.success, String(dayRateCents)).toBe(false);
      expect(firstMessage(result)).toBe(W.amountRule);
    }
    expect(firstMessage(setRateSchema.safeParse({ ...good, effectiveFrom: "2099-02-30" }))).toBe(
      W.badDate,
    );
    expect(firstMessage(setRateSchema.safeParse({ ...good, memberId: "nope" }))).toBe(
      W.workerNotFound,
    );
  });
});

describe("adjustmentSchema", () => {
  const good = {
    sheetId: ID,
    memberId: ID2,
    kind: "BONUS",
    amountCents: 20000,
    note: "  Good work  ",
  };
  it("accepts a sound line and trims the note", () => {
    const result = adjustmentSchema.safeParse(good);
    expect(result.success).toBe(true);
    expect(result.data?.note).toBe("Good work");
  });
  it("needs a note, a known kind and a sensible amount", () => {
    expect(firstMessage(adjustmentSchema.safeParse({ ...good, note: "   " }))).toBe(W.noteNeeded);
    expect(firstMessage(adjustmentSchema.safeParse({ ...good, note: "x".repeat(201) }))).toBe(
      W.noteNeeded,
    );
    expect(firstMessage(adjustmentSchema.safeParse({ ...good, kind: "GIFT" }))).toBe(W.kindNeeded);
    expect(firstMessage(adjustmentSchema.safeParse({ ...good, amountCents: 0 }))).toBe(
      W.amountRule,
    );
    expect(firstMessage(adjustmentSchema.safeParse({ ...good, sheetId: "x" }))).toBe(
      W.sheetNotFound,
    );
  });
});

describe("settingsSchema", () => {
  const good = {
    uifEmployeeBps: 100,
    uifEmployerBps: 100,
    uifReference: " U123456/7 ",
    photoRetentionMonths: 2,
  };
  it("accepts sound settings and trims the reference", () => {
    const result = settingsSchema.safeParse(good);
    expect(result.success).toBe(true);
    expect(result.data?.uifReference).toBe("U123456/7");
  });
  it("turns a blank reference into null", () => {
    expect(settingsSchema.parse({ ...good, uifReference: "   " }).uifReference).toBeNull();
    expect(settingsSchema.parse({ ...good, uifReference: null }).uifReference).toBeNull();
  });
  it("keeps rates to 0 to 10 percent, the reference short and retention 1 to 24 months", () => {
    expect(firstMessage(settingsSchema.safeParse({ ...good, uifEmployeeBps: 1001 }))).toBe(
      W.percentRule,
    );
    expect(firstMessage(settingsSchema.safeParse({ ...good, uifEmployerBps: -1 }))).toBe(
      W.percentRule,
    );
    expect(firstMessage(settingsSchema.safeParse({ ...good, uifReference: "x".repeat(41) }))).toBe(
      W.referenceRule,
    );
    expect(firstMessage(settingsSchema.safeParse({ ...good, photoRetentionMonths: 0 }))).toBe(
      W.retentionRule,
    );
    expect(firstMessage(settingsSchema.safeParse({ ...good, photoRetentionMonths: 25 }))).toBe(
      W.retentionRule,
    );
  });
});

describe("markPaidSchema and reopenSchema", () => {
  it("need a real date and a reason", () => {
    expect(markPaidSchema.safeParse({ sheetId: ID, paidOn: "2099-03-31" }).success).toBe(true);
    expect(firstMessage(markPaidSchema.safeParse({ sheetId: ID, paidOn: "2099-03-32" }))).toBe(
      W.badPayDate,
    );
    expect(reopenSchema.parse({ sheetId: ID, reason: "  Missed a day  " }).reason).toBe(
      "Missed a day",
    );
    expect(firstMessage(reopenSchema.safeParse({ sheetId: ID, reason: " " }))).toBe(W.reasonNeeded);
    expect(firstMessage(reopenSchema.safeParse({ sheetId: ID, reason: "x".repeat(201) }))).toBe(
      W.reasonNeeded,
    );
  });
});
