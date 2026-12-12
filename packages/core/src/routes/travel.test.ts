import { describe, expect, it } from "vitest";
import { countWalkablePairs, planRequests, UNREACHABLE_METERS, type TravelNode } from "./travel";

const node = (key: string, i = 0): TravelNode => ({
  key,
  coord: { lat: -26.2 - i * 0.001, lng: 28.0 },
  locatedAt: new Date(0),
});
const pairs = (keys: string[]) => {
  const set = new Set<string>();
  for (const a of keys) for (const b of keys) if (a !== b) set.add(`${a}|${b}`);
  return set;
};

describe("planRequests", () => {
  it("asks for one whole rectangle when most pairs are needed", () => {
    const nodes = ["a", "b", "c", "d"].map(node);
    const requests = planRequests(nodes, pairs(["a", "b", "c", "d"]), "DRIVE");
    expect(requests).toHaveLength(1);
    expect(requests[0]!.origins).toHaveLength(4);
    expect(requests[0]!.destinations).toHaveLength(4);
    expect(requests[0]!.wanted).toHaveLength(12);
  });

  it("asks one origin at a time when only a few pairs are needed", () => {
    const nodes = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(node);
    const requests = planRequests(nodes, new Set(["a|b", "c|d"]), "WALK");
    expect(requests.map((r) => [r.origins.length, r.destinations.length])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    expect(requests.flatMap((r) => r.wanted)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("never sends more than 25 places a side and covers every pair exactly once", () => {
    const keys = Array.from({ length: 30 }, (_, i) => `n${i}`);
    const requests = planRequests(
      keys.map((k, i) => node(k, i)),
      pairs(keys),
      "DRIVE",
    );
    for (const r of requests) {
      expect(r.origins.length).toBeLessThanOrEqual(25);
      expect(r.destinations.length).toBeLessThanOrEqual(25);
    }
    const wanted = requests.flatMap((r) => r.wanted.map(([a, b]) => `${a}|${b}`));
    expect(wanted).toHaveLength(30 * 29);
    expect(new Set(wanted).size).toBe(30 * 29);
  });

  it("asks for nothing when nothing is pending", () => {
    expect(planRequests(["a", "b"].map(node), new Set(), "DRIVE")).toEqual([]);
  });
});

describe("countWalkablePairs", () => {
  const rows = [
    { fromNode: "a", toNode: "b", meters: 300 },
    { fromNode: "b", toNode: "a", meters: 320 },
    { fromNode: "a", toNode: "c", meters: 4000 },
    { fromNode: "c", toNode: "d", meters: UNREACHABLE_METERS },
  ];

  it("counts a pair once when it is within the limit either way", () => {
    expect(countWalkablePairs(rows, new Map(), 1000)).toBe(1);
  });

  it("lets staff add a pair that is too far and remove one that is close", () => {
    expect(countWalkablePairs(rows, new Map([["a:c", true]]), 1000)).toBe(2);
    expect(countWalkablePairs(rows, new Map([["a:b", false]]), 1000)).toBe(0);
  });

  it("counts nothing automatically when the limit is zero", () => {
    expect(countWalkablePairs(rows, new Map(), 0)).toBe(0);
  });
});
