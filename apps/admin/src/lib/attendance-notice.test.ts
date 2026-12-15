import { ATTENDANCE_MESSAGES, DomainError, ForbiddenError } from "@ace/core";
import { describe, expect, it, vi } from "vitest";

// redirect() throws in Next.js to stop the page; the same here, with the address as the message.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { ATTENDANCE_ERROR_NOTICES, attendanceNoticeCode } from "./attendance-notice";

describe("attendanceNoticeCode", () => {
  it("names the sentence a refusal matches", () => {
    expect(attendanceNoticeCode(new DomainError(ATTENDANCE_MESSAGES.alreadyOut))).toBe(
      "alreadyOut",
    );
    expect(attendanceNoticeCode(new DomainError(ATTENDANCE_MESSAGES.badTime))).toBe("badTime");
  });

  it("gives the plain code for a refusal it does not know", () => {
    expect(attendanceNoticeCode(new DomainError("Something else entirely."))).toBe("cannot");
  });

  it("calls a timed out or clashing transaction busy", () => {
    expect(attendanceNoticeCode(Object.assign(new Error("ZZ E2E busy"), { code: "P2034" }))).toBe(
      "busy",
    );
  });

  it("sends a refused role to /forbidden", () => {
    expect(() => attendanceNoticeCode(new ForbiddenError())).toThrow("REDIRECT /forbidden");
  });

  it("throws anything unexpected again", () => {
    const boom = new Error("ZZ E2E boom");
    expect(() => attendanceNoticeCode(boom)).toThrow(boom);
  });
});

describe("ATTENDANCE_ERROR_NOTICES", () => {
  it("has words for every sentence, as an error, and for busy and cannot", () => {
    for (const [code, text] of Object.entries(ATTENDANCE_MESSAGES)) {
      expect(ATTENDANCE_ERROR_NOTICES[code]).toEqual({ text, ok: false });
    }
    expect(ATTENDANCE_ERROR_NOTICES.busy?.ok).toBe(false);
    expect(ATTENDANCE_ERROR_NOTICES.cannot?.ok).toBe(false);
  });

  it("uses no em dash", () => {
    for (const notice of Object.values(ATTENDANCE_ERROR_NOTICES)) {
      expect(notice.text).not.toContain("\u2014");
    }
  });
});
