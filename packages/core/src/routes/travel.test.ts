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

  it("asks for just the places that need something when that rectangle is dense enough", () => {
    // Two walks, a to b and c to d, among ten places: 2 needed of the 2 by 2 that need anything (4), so one
    // 2 by 2 request (cost 4 for 2 wanted) rather than the whole 10 by 10.
    const nodes = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(node);
    const requests = planRequests(nodes, new Set(["a|b", "c|d"]), "WALK");
    expect(requests).toHaveLength(1);
    expect(requests[0]!.origins.map((n) => n.key)).toEqual(["a", "c"]);
    expect(requests[0]!.destinations.map((n) => n.key)).toEqual(["b", "d"]);
    expect(requests[0]!.wanted).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("asks one origin at a time when a few scattered pairs are needed", () => {
    // Five pairs a->b ... i->j: 5 needed of the 5 by 5 that need anything (25): 20 < 25, too sparse.
    const nodes = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(node);
    const requests = planRequests(nodes, new Set(["a|b", "c|d", "e|f", "g|h", "i|j"]), "WALK");
    expect(requests.map((r) => [r.origins.length, r.destinations.length])).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
    expect(requests.flatMap((r) => r.wanted)).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["e", "f"],
      ["g", "h"],
      ["i", "j"],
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

/** Pending pairs when these keys are new: every pair that touches one, in both directions. */
function touching(keys: string[], fresh: string[]): Set<string> {
  const set = new Set<string>();
  for (const f of fresh) {
    for (const k of keys) {
      if (k === f) continue;
      set.add(`${f}|${k}`);
      set.add(`${k}|${f}`);
    }
  }
  return set;
}

describe("planRequests on a large, mostly saved set", () => {
  // The base and 100 properties: 101 places, in blocks of 25 (25, 25, 25, 25, 1).
  const keys = ["base", ...Array.from({ length: 100 }, (_, i) => `p${String(i).padStart(3, "0")}`)];
  const nodes = keys.map((k, i) => node(k, i));

  function check(fresh: string[]) {
    const pending = touching(keys, fresh);
    const requests = planRequests(nodes, pending, "DRIVE");
    let elements = 0;
    let wantedCount = 0;
    const seen = new Set<string>();
    for (const r of requests) {
      expect(r.origins.length).toBeLessThanOrEqual(25);
      expect(r.destinations.length).toBeLessThanOrEqual(25);
      const origins = new Set(r.origins.map((n) => n.key));
      const destinations = new Set(r.destinations.map((n) => n.key));
      for (const [a, b] of r.wanted) {
        expect(origins.has(a) && destinations.has(b)).toBe(true);
        expect(pending.has(`${a}|${b}`)).toBe(true);
        seen.add(`${a}|${b}`);
      }
      elements += r.origins.length * r.destinations.length;
      wantedCount += r.wanted.length;
    }
    // Every wanted pair exactly once.
    expect(wantedCount).toBe(pending.size);
    expect(seen.size).toBe(pending.size);
    // A request never costs more than four times what it brings in.
    expect(elements).toBeLessThanOrEqual(4 * pending.size);
    return requests;
  }

  it("covers one new property in a handful of calls, not 105", () => {
    // p050 is place 51 of 101, in the third block (places 50 to 74). By hand: in its own block the row of p050
    // is one 1 by 24 request and the column is one 24 by 1 request (2). Each of the other four blocks gives
    // one 1 by n request for the row and one n by 1 request for the column (8). 10 in all, 200 elements for
    // 200 wanted pairs.
    const requests = check(["p050"]);
    expect(requests).toHaveLength(10);
  });

  it("covers five new properties in a small number of calls, not 409", () => {
    const requests = check(["p010", "p030", "p050", "p070", "p090"]);
    expect(requests.length).toBeLessThanOrEqual(45);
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
