import { COMMISSION_MESSAGES, DomainError, ForbiddenError } from "@ace/core";
import { describe, expect, it, vi } from "vitest";

// redirect() throws in Next.js to stop the page; the same here, with the address as the message.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { COMMISSION_ERROR_NOTICES, commissionNoticeCode } from "./commission-notice";

describe("commissionNoticeCode", () => {
  it("names the sentence a refusal matches", () => {
    expect(commissionNoticeCode(new DomainError(COMMISSION_MESSAGES.earlierDraft))).toBe(
      "earlierDraft",
    );
    expect(commissionNoticeCode(new DomainError(COMMISSION_MESSAGES.statementPaid))).toBe(
      "statementPaid",
    );
    expect(commissionNoticeCode(new DomainError(COMMISSION_MESSAGES.notManager))).toBe(
      "notManager",
    );
  });

  it("gives the plain code for a refusal it does not know", () => {
    expect(commissionNoticeCode(new DomainError("Something else entirely."))).toBe("cannot");
  });

  it("calls a timed out or clashing transaction busy", () => {
    expect(commissionNoticeCode(Object.assign(new Error("ZZ E2E busy"), { code: "P2034" }))).toBe(
      "busy",
    );
  });

  it("sends a refused role to /forbidden and throws anything unexpected again", () => {
    expect(() => commissionNoticeCode(new ForbiddenError())).toThrow("REDIRECT /forbidden");
    const boom = new Error("ZZ E2E boom");
    expect(() => commissionNoticeCode(boom)).toThrow(boom);
  });
});

describe("COMMISSION_ERROR_NOTICES", () => {
  it("has a red notice for every commission sentence, busy and cannot", () => {
    for (const key of [...Object.keys(COMMISSION_MESSAGES), "busy", "cannot"]) {
      expect(COMMISSION_ERROR_NOTICES[key], key).toMatchObject({ ok: false });
      expect(COMMISSION_ERROR_NOTICES[key]!.text.length).toBeGreaterThan(5);
    }
  });

  it("holds no dash characters", () => {
    expect(JSON.stringify(COMMISSION_ERROR_NOTICES)).not.toMatch(/[\u2013\u2014]/);
  });
});
