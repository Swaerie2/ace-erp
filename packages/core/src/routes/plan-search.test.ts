import { describe, expect, it } from "vitest";
import type { PlanInput, PlanStop } from "./plan";
import {
  MAX_PLAN_STOPS_PER_TEAM,
  improveDay,
  numberDay,
  planSizeProblem,
  positionsTooMany,
} from "./plan-search";

const stop = (id: string, over: Partial<PlanStop> = {}): PlanStop => ({
  id,
  propertyId: id,
  onSiteMinutes: 60,
  windowStartMinute: null,
  windowEndMinute: null,
  joint: false,
  bakkieStays: false,
  ...over,
});

/** Places on a straight road: the base is at 0 and a place at `km` minutes away is `km * 60` seconds from it. */
function road(places: Record<string, number>, stops: PlanStop[]): PlanInput {
  const at = (node: string) => (node === "base" ? 0 : places[node]!);
  return {
    dayStartMinute: 450,
    dayLengthMinutes: 480,
    stops: new Map(stops.map((s) => [s.id, s])),
    driveSeconds: (from, to) => Math.abs(at(from) - at(to)) * 60,
    walkSeconds: () => null,
  };
}

describe("improveDay", () => {
  it("finds a shorter tour for one team and never makes the day worse", () => {
    // P is 30 minutes out, Q 10, R 20. P, Q, R drives 80 minutes; going outwards drives 60.
    const input = road({ P: 30, Q: 10, R: 20 }, [stop("P"), stop("Q"), stop("R")]);
    const result = improveDay(input, [{ teamId: "T1", stopIds: ["P", "Q", "R"] }]);
    expect(result.improved).toBe(true);
    expect(result.current.driveSeconds).toBe(80 * 60);
    expect(result.suggested.driveSeconds).toBe(60 * 60);
    expect(result.suggested.finishSec).toBeLessThan(result.current.finishSec);
  });

  it("keeps a good order exactly as it is", () => {
    const input = road({ P: 30, Q: 10, R: 20 }, [stop("P"), stop("Q"), stop("R")]);
    const result = improveDay(input, [{ teamId: "T1", stopIds: ["Q", "R", "P"] }]);
    expect(result.improved).toBe(false);
    expect(result.suggested).toBe(result.current);
    expect(result.suggested.orders).toEqual([{ teamId: "T1", stopIds: ["Q", "R", "P"] }]);
  });

  it("is the same every time", () => {
    const input = road({ P: 30, Q: 10, R: 20 }, [stop("P"), stop("Q"), stop("R")]);
    const orders = [{ teamId: "T1", stopIds: ["P", "Q", "R"] }];
    expect(improveDay(input, orders).suggested.orders).toEqual(
      improveDay(input, orders).suggested.orders,
    );
  });

  it("never moves a stop across a joint stop", () => {
    const input = road({ P: 30, Q: 10, J: 20 }, [stop("P"), stop("Q"), stop("J", { joint: true })]);
    const result = improveDay(input, [
      { teamId: "T1", stopIds: ["P", "Q", "J"] },
      { teamId: "T2", stopIds: ["J"] },
    ]);
    const lists = result.suggested.orders;
    expect(lists[0]!.stopIds.at(-1)).toBe("J");
    expect(lists[1]!.stopIds).toEqual(["J"]);
  });

  it("prefers a day that can be done inside its windows", () => {
    // Q must be finished by 09:30 (570), so it has to come first.
    const input = road({ P: 10, Q: 10 }, [stop("P"), stop("Q", { windowEndMinute: 570 })]);
    const result = improveDay(input, [{ teamId: "T1", stopIds: ["P", "Q"] }]);
    expect(result.current.infeasible.length).toBe(1);
    expect(result.suggested.infeasible).toEqual([]);
    expect(result.suggested.orders[0]!.stopIds).toEqual(["Q", "P"]);
  });

  it("improves each side of a joint stop without ever crossing it", () => {
    // One team: A(30) B(10) J(40, joint) C(20) D(5). D must be done by 08:40 (520), which is only possible if it
    // were first, but that would mean crossing J. Before J, going B then A drives 40 instead of 80 minutes to reach J.
    const input = road({ A: 30, B: 10, J: 40, C: 20, D: 5 }, [
      stop("A"),
      stop("B"),
      stop("J", { joint: true }),
      stop("C"),
      stop("D", { windowEndMinute: 520 }),
    ]);
    const result = improveDay(input, [{ teamId: "T1", stopIds: ["A", "B", "J", "C", "D"] }]);
    const ids = result.suggested.orders[0]!.stopIds;
    expect(result.improved).toBe(true);
    expect(ids.indexOf("J")).toBe(2);
    expect([...ids.slice(0, 2)].sort()).toEqual(["A", "B"]);
    expect([...ids.slice(3)].sort()).toEqual(["C", "D"]);
    expect(result.suggested.infeasible).toEqual([{ stopId: "D", reason: "after-window" }]);
  });
});

describe("planSizeProblem", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
  it("allows 6 teams of 20 stops", () => {
    const orders = Array.from({ length: 6 }, (_, i) => ({ teamId: `T${i}`, stopIds: list(20) }));
    expect(planSizeProblem(orders)).toBeNull();
  });
  it("refuses a seventh team", () => {
    const orders = Array.from({ length: 7 }, (_, i) => ({ teamId: `T${i}`, stopIds: list(1) }));
    expect(planSizeProblem(orders)).toBe("too-many-teams");
  });
  it("refuses more than 20 stops for a team", () => {
    expect(planSizeProblem([{ teamId: "T1", stopIds: list(21) }])).toBe("too-many-stops");
  });
  it("does not count a team with no stops", () => {
    const orders = [
      ...Array.from({ length: 6 }, (_, i) => ({ teamId: `T${i}`, stopIds: list(1) })),
      { teamId: "idle", stopIds: [] },
    ];
    expect(planSizeProblem(orders)).toBeNull();
  });
});

describe("numberDay", () => {
  const joint = (id: string) => id === "J" || id === "K";
  it("numbers each team from 1 when there is no joint stop", () => {
    const numbers = numberDay(
      [
        { teamId: "T1", stopIds: ["a", "b"] },
        { teamId: "T2", stopIds: ["c"] },
      ],
      joint,
    );
    expect([...numbers]).toEqual([
      ["a", 1],
      ["b", 2],
      ["c", 1],
    ]);
  });

  it("gives a joint stop one number and numbers the own stops around it", () => {
    // T1 has 1 stop before J, T2 has 2. J is 0 + 2 + 1 = 3. After J: T1 b = 4, T2 e = 4.
    const numbers = numberDay(
      [
        { teamId: "T1", stopIds: ["a", "J", "b"] },
        { teamId: "T2", stopIds: ["c", "d", "J", "e"] },
      ],
      joint,
    );
    expect(Object.fromEntries(numbers)).toEqual({ a: 1, J: 3, b: 4, c: 1, d: 2, e: 4 });
  });

  it("handles two joint stops", () => {
    // Segment 0: T1 has 0, T2 has 1 -> J = 2. Segment 1: T1 has 1, T2 has 0 -> K = 2 + 1 + 1 = 4.
    const numbers = numberDay(
      [
        { teamId: "T1", stopIds: ["J", "a", "K"] },
        { teamId: "T2", stopIds: ["b", "J", "K"] },
      ],
      joint,
    );
    expect(Object.fromEntries(numbers)).toEqual({ J: 2, a: 3, K: 4, b: 1 });
  });

  it("numbers nothing when there are no stops", () => {
    expect(numberDay([], joint).size).toBe(0);
    expect(numberDay([{ teamId: "T1", stopIds: [] }], joint).size).toBe(0);
  });
});

describe("positionsTooMany", () => {
  const own = (team: string, count: number) =>
    Array.from({ length: count }, (_, i) => `${team}${i + 1}`);
  const joint = (id: string) => id === "J" || id === "K";

  it("is false for an ordinary day", () => {
    expect(positionsTooMany([{ teamId: "T1", stopIds: ["a", "J", "b"] }], joint)).toBe(false);
    expect(positionsTooMany([], joint)).toBe(false);
  });

  it("is true when joint stops chain long own stretches within 3 teams of 20 stops, past position 50", () => {
    // Own stretches of 18, 18 and 19 stops, one after another, split by two joint stops.
    const orders = [
      { teamId: "T1", stopIds: [...own("a", 18), "J", "K"] },
      { teamId: "T2", stopIds: ["J", ...own("b", 18), "K"] },
      { teamId: "T3", stopIds: ["K", ...own("c", 19)] },
    ];
    for (const order of orders) {
      expect(order.stopIds.length).toBeLessThanOrEqual(MAX_PLAN_STOPS_PER_TEAM);
    }
    expect(planSizeProblem(orders)).toBeNull();
    expect(Math.max(...numberDay(orders, joint).values())).toBeGreaterThan(50);
    expect(positionsTooMany(orders, joint)).toBe(true);
  });
});
