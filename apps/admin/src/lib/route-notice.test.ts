import { DomainError, ROUTE_MESSAGES } from "@ace/core";
import { describe, expect, it } from "vitest";
import { isBusyError, ROUTE_ERROR_NOTICES, routeNoticeCode } from "./route-notice";

describe("plan notices", () => {
  it("maps the plan messages to fixed notice codes", () => {
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planDayChanged))).toBe(
      "plan-day-changed",
    );
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planClosed))).toBe("plan-closed");
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planTooLarge))).toBe("plan-too-large");
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planPositions))).toBe("plan-positions");
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planBadDate))).toBe("plan-bad-date");
  });

  it("keeps the older mappings, and a refusal it does not know becomes the plain code", () => {
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.noBase))).toBe("no-base");
    expect(routeNoticeCode(new DomainError("Something else entirely."))).toBe("cannot");
  });

  it("has words for each code, and none shows a raw error", () => {
    for (const code of [
      "plan-day-changed",
      "plan-closed",
      "plan-too-large",
      "plan-positions",
      "plan-bad-date",
    ]) {
      expect(ROUTE_ERROR_NOTICES[code]?.text).toBeTruthy();
      expect(ROUTE_ERROR_NOTICES[code]?.ok).toBe(false);
    }
    expect(ROUTE_ERROR_NOTICES["plan-too-large"]?.text).toBe(
      "That day is too large to plan: at most 6 teams and 20 stops a team.",
    );
    expect(ROUTE_ERROR_NOTICES["plan-positions"]?.text).toBe(
      "That day has too many stops in a row to number. Split the day or end some rounds.",
    );
  });
});

describe("move notices", () => {
  const MOVE_CODES = [
    ["moveOutOfDate", "move-out-of-date"],
    ["moveNotFound", "move-not-found"],
    ["moveWrongStep", "move-wrong-step"],
    ["moveBadDate", "move-bad-date"],
    ["moveNoteNeeded", "move-note-needed"],
    ["moveLimitNone", "move-limit-none"],
  ] as const;

  it("maps each move message to its fixed notice code", () => {
    for (const [key, code] of MOVE_CODES) {
      expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES[key]))).toBe(code);
    }
  });

  it("shows the move messages as errors, in the same words as core", () => {
    for (const [key, code] of MOVE_CODES) {
      expect(ROUTE_ERROR_NOTICES[code]).toEqual({ text: ROUTE_MESSAGES[key], ok: false });
    }
  });

  it("has words for the no-teams refusal", () => {
    expect(ROUTE_ERROR_NOTICES["no-teams"]).toEqual({ text: "Add a team first.", ok: false });
  });
});

describe("isBusyError", () => {
  it("knows a transaction that timed out and a deadlock or write conflict", () => {
    for (const code of ["P2028", "P2034", "40P01"]) {
      expect(isBusyError(Object.assign(new Error("ZZ E2E busy"), { code }))).toBe(true);
    }
  });

  it("is false for anything else", () => {
    expect(isBusyError(Object.assign(new Error("ZZ E2E unique"), { code: "P2002" }))).toBe(false);
    expect(isBusyError(Object.assign(new Error("ZZ E2E number"), { code: 2028 }))).toBe(false);
    expect(isBusyError(new DomainError(ROUTE_MESSAGES.noBase))).toBe(false);
    expect(isBusyError(new Error("ZZ E2E plain"))).toBe(false);
    expect(isBusyError(null)).toBe(false);
    expect(isBusyError("P2028")).toBe(false);
  });
});
