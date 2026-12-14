import { describe, expect, it } from "vitest";
import {
  allowedTargets,
  balancePenalty,
  cycleWeek,
  GARDENS_SPREAD_WEIGHT,
  HOURS_SPREAD_WEIGHT,
  isLongCycle,
  newStartDate,
  scoreOf,
  targetKey,
  weekdayName,
} from "./moves-score";

const ctx = (over: Partial<Parameters<typeof allowedTargets>[1]> = {}) => ({
  teamIds: ["a", "b"],
  workingDays: ["Monday", "Tuesday", "Wednesday"],
  allowedWeekdays: [] as string[],
  ...over,
});
const round = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  teamId: "a",
  frequency: "WEEKLY" as const,
  startDate: "2099-01-05", // a Monday
  allTeams: false,
  ...over,
});

describe("balancePenalty", () => {
  it("is 0 for fewer than two teams or equal loads", () => {
    expect(balancePenalty([])).toBe(0);
    expect(balancePenalty([{ teamId: "a", minutes: 100, gardens: 5 }])).toBe(0);
    expect(
      balancePenalty([
        { teamId: "a", minutes: 100, gardens: 5 },
        { teamId: "b", minutes: 100, gardens: 5 },
      ]),
    ).toBe(0);
  });
  it("weighs the spread of minutes and of gardens", () => {
    const loads = [
      { teamId: "a", minutes: 600, gardens: 10 },
      { teamId: "b", minutes: 400, gardens: 7 },
    ];
    expect(balancePenalty(loads)).toBeCloseTo(
      200 * HOURS_SPREAD_WEIGHT + 3 * GARDENS_SPREAD_WEIGHT,
    );
    expect(scoreOf(30, loads)).toBeCloseTo(30 + balancePenalty(loads));
  });
});

describe("weekdays and cycles", () => {
  it("names the weekday of a date", () => {
    expect(weekdayName("2099-01-05")).toBe("Monday");
    expect(weekdayName("2099-01-11")).toBe("Sunday");
  });
  it("tells the two weeks of a fortnightly cycle apart", () => {
    expect(cycleWeek("2099-01-05")).toBe(cycleWeek("2099-01-09")); // same week
    expect(cycleWeek("2099-01-05")).not.toBe(cycleWeek("2099-01-12")); // next week
    expect(cycleWeek("2099-01-05")).toBe(cycleWeek("2099-01-19")); // two weeks on
  });
  it("knows the long cycles", () => {
    expect(isLongCycle("MONTHLY")).toBe(true);
    expect(isLongCycle("YEARLY")).toBe(true);
    expect(isLongCycle("WEEKLY")).toBe(false);
    expect(isLongCycle("FORTNIGHTLY")).toBe(false);
  });
});

describe("allowedTargets", () => {
  it("lets a weekly round change weekday (working days) and team, never staying put", () => {
    const t = allowedTargets(round(), ctx()).map((x) => `${x.teamId}:${x.weekday}`);
    expect(t.sort()).toEqual(
      ["a:Tuesday", "a:Wednesday", "b:Monday", "b:Tuesday", "b:Wednesday"].sort(),
    );
  });
  it("keeps to the property's allowed weekdays", () => {
    const t = allowedTargets(round(), ctx({ allowedWeekdays: ["Monday", "Wednesday"] }));
    expect(t.every((x) => x.weekday === "Monday" || x.weekday === "Wednesday")).toBe(true);
    expect(t.some((x) => x.weekday === "Tuesday")).toBe(false);
  });
  it("lets a joint round change weekday only", () => {
    const t = allowedTargets(round({ allTeams: true }), ctx());
    expect(t.every((x) => x.teamId === "a")).toBe(true);
    expect(t.map((x) => x.weekday).sort()).toEqual(["Tuesday", "Wednesday"]);
  });
  it("lets a long-cycle round change team only", () => {
    const t = allowedTargets(round({ frequency: "QUARTERLY" }), ctx());
    expect(t).toEqual([{ teamId: "b", weekday: "Monday" }]);
  });
  it("lets a fortnightly round change weekday and team within its own week", () => {
    const t = allowedTargets(round({ frequency: "FORTNIGHTLY" }), ctx());
    expect(t).toHaveLength(5);
  });
  it("has no target when only one team and one working day exist", () => {
    expect(allowedTargets(round(), ctx({ teamIds: ["a"], workingDays: ["Monday"] }))).toEqual([]);
  });
});

describe("targetKey", () => {
  it("is the same for the same round, team and weekday", () => {
    expect(targetKey("r1", { teamId: "b", weekday: "Friday" })).toBe("r1|b|Friday");
  });
});

describe("newStartDate", () => {
  it("keeps the start date when the weekday stays", () => {
    expect(
      newStartDate(
        { startDate: "2099-01-05", frequency: "WEEKLY" },
        { weekday: "Monday" },
        "2099-02-01",
      ),
    ).toBe("2099-01-05");
  });
  it("takes the first matching weekday on or after the agreed date (weekly)", () => {
    // 2099-02-04 is a Wednesday; the next Friday is 2099-02-06.
    expect(
      newStartDate(
        { startDate: "2099-01-05", frequency: "WEEKLY" },
        { weekday: "Friday" },
        "2099-02-04",
      ),
    ).toBe("2099-02-06");
  });
  it("keeps the cycle week for a fortnightly round", () => {
    const start = "2099-01-05"; // Monday
    const date = newStartDate(
      { startDate: start, frequency: "FORTNIGHTLY" },
      { weekday: "Thursday" },
      "2099-01-26",
    );
    expect(weekdayName(date)).toBe("Thursday");
    expect(cycleWeek(date)).toBe(cycleWeek(start));
    expect(date >= "2099-01-26").toBe(true);
  });
  it("never starts before the round's own start date when that is later than the agreed date", () => {
    // The round starts on Monday 2099-03-02; agreed from 2099-02-04. The first Friday on or after the round's
    // start is 2099-03-06.
    expect(
      newStartDate(
        { startDate: "2099-03-02", frequency: "WEEKLY" },
        { weekday: "Friday" },
        "2099-02-04",
      ),
    ).toBe("2099-03-06");
    const date = newStartDate(
      { startDate: "2099-03-02", frequency: "FORTNIGHTLY" },
      { weekday: "Thursday" },
      "2099-02-04",
    );
    expect(date >= "2099-03-02").toBe(true);
    expect(weekdayName(date)).toBe("Thursday");
    expect(cycleWeek(date)).toBe(cycleWeek("2099-03-02"));
    // An agreed date after the round's start still wins.
    expect(
      newStartDate(
        { startDate: "2099-03-02", frequency: "WEEKLY" },
        { weekday: "Friday" },
        "2099-03-10",
      ),
    ).toBe("2099-03-13");
  });
  it("refuses a weekday change for a long-cycle round", () => {
    expect(() =>
      newStartDate(
        { startDate: "2099-01-05", frequency: "MONTHLY" },
        { weekday: "Friday" },
        "2099-02-04",
      ),
    ).toThrow();
  });
});
