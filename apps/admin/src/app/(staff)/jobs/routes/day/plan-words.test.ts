import type { DayPlan } from "@ace/core";
import { describe, expect, it } from "vitest";
import { comparisonLine, INFEASIBLE_WORDS, ordersToPost } from "./plan-words";

const plan = (over: Partial<DayPlan>): DayPlan => ({
  orders: [],
  legs: [],
  visits: [],
  finishSec: 36_000,
  driveSeconds: 3_600,
  waitSeconds: 600,
  infeasible: [],
  overDay: false,
  ...over,
});

describe("comparisonLine", () => {
  it("says earlier and less when the suggestion is better", () => {
    const line = comparisonLine(
      plan({}),
      plan({ finishSec: 36_000 - 1_500, driveSeconds: 3_600 - 720, waitSeconds: 300 }),
    );
    expect(line).toBe(
      "Finish: 25 min earlier. Bakkie driving: 12 min less. Team waiting: 5 min less.",
    );
  });

  it("says later and more when the suggestion trades time for a fix", () => {
    const line = comparisonLine(plan({}), plan({ finishSec: 36_000 + 600, driveSeconds: 4_200 }));
    expect(line).toBe(
      "Finish: 10 min later. Bakkie driving: 10 min more. Team waiting: no change.",
    );
  });

  it("calls a difference under half a minute no change", () => {
    expect(comparisonLine(plan({}), plan({ finishSec: 36_020 }))).toContain("Finish: no change.");
  });
});

describe("ordersToPost", () => {
  it("leaves out teams with no stops", () => {
    const orders = [
      { teamId: "a", stopIds: ["1", "2"] },
      { teamId: "b", stopIds: [] },
    ];
    expect(ordersToPost(plan({ orders }))).toEqual([{ teamId: "a", stopIds: ["1", "2"] }]);
  });
});

describe("INFEASIBLE_WORDS", () => {
  it("has plain words for every reason", () => {
    expect(INFEASIBLE_WORDS["after-window"]).toBe("would finish after its time window");
    expect(INFEASIBLE_WORDS["no-route"]).toBe("has no drive time between the places");
    expect(INFEASIBLE_WORDS.stuck).toBe("could not be fitted in");
  });
});
