// The two safety caps of improveDay. Real days settle long before either cap (a day of 6 teams of 20 stops is
// 3306 simulations a round), so here the simulation is replaced by one where every plan is strictly better than
// the one before. Then the number of simulations and rounds can be worked out by hand.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DayPlan, PlanInput, TeamOrder } from "./plan";

let calls = 0;
vi.mock("./plan", () => ({
  simulateDay: (_input: PlanInput, orders: readonly TeamOrder[]): DayPlan => {
    calls += 1;
    return {
      orders: orders.map((order) => ({ teamId: order.teamId, stopIds: [...order.stopIds] })),
      legs: [],
      visits: [],
      finishSec: 1_000_000 - calls,
      driveSeconds: 0,
      waitSeconds: 0,
      infeasible: [],
      overDay: false,
    };
  },
}));

const { improveDay, MAX_EVALUATIONS, MAX_ROUNDS } = await import("./plan-search");

const input: PlanInput = {
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  stops: new Map(),
  driveSeconds: () => 0,
  walkSeconds: () => null,
};
const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);

describe("improveDay caps", () => {
  beforeEach(() => {
    calls = 0;
  });

  it("stops after 200 rounds", () => {
    // 3 stops: 3 * 2 = 6 moves and 1 swap, so 7 simulations a round; 200 rounds is 1400, under the 20000 cap.
    const result = improveDay(input, [{ teamId: "T1", stopIds: ids(3) }]);
    expect(MAX_ROUNDS).toBe(200);
    expect(result.evaluations).toBe(200 * 7);
    expect(result.capped).toBe(false);
    expect(result.improved).toBe(true);
  });

  it("stops at 20000 simulations", () => {
    // 10 stops: 10 * 9 = 90 moves and 8 * 9 / 2 = 36 swaps, so 126 a round; the cap falls inside round 159.
    const result = improveDay(input, [{ teamId: "T1", stopIds: ids(10) }]);
    expect(MAX_EVALUATIONS).toBe(20_000);
    expect(result.evaluations).toBe(20_000);
    expect(result.capped).toBe(true);
    expect(result.improved).toBe(true);
  });
});
