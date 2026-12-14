import { DomainError, ROUTE_MESSAGES } from "@ace/core";
import { describe, expect, it } from "vitest";
import { ROUTE_ERROR_NOTICES, routeNoticeCode } from "./route-notice";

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
