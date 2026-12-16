import { DomainError, EXPENSE_MESSAGES, ForbiddenError } from "@ace/core";
import { describe, expect, it, vi } from "vitest";

// redirect() throws in Next.js to stop the page; the same here, with the address as the message.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { EXPENSE_ERROR_NOTICES, expenseNoticeCode } from "./expense-notice";

describe("expenseNoticeCode", () => {
  it("names the sentence a refusal matches", () => {
    expect(expenseNoticeCode(new DomainError(EXPENSE_MESSAGES.reasonNeeded))).toBe("reasonNeeded");
    expect(expenseNoticeCode(new DomainError(EXPENSE_MESSAGES.monthlyOff))).toBe("monthlyOff");
    expect(expenseNoticeCode(new DomainError(EXPENSE_MESSAGES.categoryNameTaken))).toBe(
      "categoryNameTaken",
    );
  });

  it("gives the plain code for a refusal it does not know", () => {
    expect(expenseNoticeCode(new DomainError("Something else entirely."))).toBe("cannot");
  });

  it("calls a timed out or clashing transaction busy", () => {
    expect(expenseNoticeCode(Object.assign(new Error("ZZ E2E busy"), { code: "P2034" }))).toBe(
      "busy",
    );
  });

  it("sends a refused role to /forbidden and throws anything unexpected again", () => {
    expect(() => expenseNoticeCode(new ForbiddenError())).toThrow("REDIRECT /forbidden");
    const boom = new Error("ZZ E2E boom");
    expect(() => expenseNoticeCode(boom)).toThrow(boom);
  });
});

describe("EXPENSE_ERROR_NOTICES", () => {
  it("has a red notice for every expense sentence, busy and cannot", () => {
    for (const key of [...Object.keys(EXPENSE_MESSAGES), "busy", "cannot"]) {
      expect(EXPENSE_ERROR_NOTICES[key], key).toMatchObject({ ok: false });
      expect(EXPENSE_ERROR_NOTICES[key]!.text.length).toBeGreaterThan(5);
    }
  });

  it("holds no dash characters", () => {
    expect(JSON.stringify(EXPENSE_ERROR_NOTICES)).not.toMatch(/[\u2013\u2014]/);
    expect(JSON.stringify(EXPENSE_MESSAGES)).not.toMatch(/[\u2013\u2014]/);
  });
});
