import { ATTENDANCE_MESSAGES, DomainError, ForbiddenError, WAGES_MESSAGES } from "@ace/core";
import { describe, expect, it, vi } from "vitest";

// redirect() throws in Next.js to stop the page; the same here, with the address as the message.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { WAGES_ERROR_NOTICES, wagesNoticeCode } from "./wages-notice";

describe("wagesNoticeCode", () => {
  it("names the sentence a refusal matches", () => {
    expect(wagesNoticeCode(new DomainError(WAGES_MESSAGES.blockedNoRate))).toBe("blockedNoRate");
    expect(wagesNoticeCode(new DomainError(WAGES_MESSAGES.sheetPaid))).toBe("sheetPaid");
  });

  it("knows the attendance sentence for a locked day", () => {
    expect(wagesNoticeCode(new DomainError(ATTENDANCE_MESSAGES.periodLocked))).toBe("periodLocked");
  });

  it("gives the plain code for a refusal it does not know", () => {
    expect(wagesNoticeCode(new DomainError("Something else entirely."))).toBe("cannot");
  });

  it("calls a timed out or clashing transaction busy", () => {
    expect(wagesNoticeCode(Object.assign(new Error("ZZ E2E busy"), { code: "P2034" }))).toBe(
      "busy",
    );
  });

  it("sends a refused role to /forbidden and throws anything unexpected again", () => {
    expect(() => wagesNoticeCode(new ForbiddenError())).toThrow("REDIRECT /forbidden");
    const boom = new Error("ZZ E2E boom");
    expect(() => wagesNoticeCode(boom)).toThrow(boom);
  });
});

describe("WAGES_ERROR_NOTICES", () => {
  it("has words for every wages sentence, as an error, and for busy and cannot", () => {
    for (const [code, text] of Object.entries(WAGES_MESSAGES)) {
      expect(WAGES_ERROR_NOTICES[code]).toEqual({ text, ok: false });
    }
    expect(WAGES_ERROR_NOTICES.periodLocked?.ok).toBe(false);
    expect(WAGES_ERROR_NOTICES.busy?.ok).toBe(false);
    expect(WAGES_ERROR_NOTICES.cannot?.ok).toBe(false);
  });

  it("uses no em dash", () => {
    for (const notice of Object.values(WAGES_ERROR_NOTICES)) {
      expect(notice.text).not.toContain("\u2014");
    }
  });
});
