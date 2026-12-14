import { describe, expect, it } from "vitest";
import { ownPlaces } from "./board-place";

const OTHER = { joint: "OTHER" as const };
const OWN = { joint: null };
const LEAD = { joint: "LEAD" as const };

describe("ownPlaces", () => {
  it("is first and last for a single card, and for none", () => {
    expect(ownPlaces([OWN])).toEqual([{ first: true, last: true }]);
    expect(ownPlaces([])).toEqual([]);
  });

  it("ignores joint copies from other teams when finding the first and last own card", () => {
    expect(ownPlaces([OTHER, OWN, OTHER, OWN, OTHER])).toEqual([
      { first: true, last: false },
      { first: true, last: false },
      { first: false, last: false },
      { first: false, last: true },
      { first: false, last: true },
    ]);
  });

  it("treats a lead joint card as the team's own", () => {
    expect(ownPlaces([OTHER, LEAD, OWN])).toEqual([
      { first: true, last: false },
      { first: true, last: false },
      { first: false, last: true },
    ]);
  });

  it("makes a lone own card between copies both first and last", () => {
    expect(ownPlaces([OTHER, OWN, OTHER])[1]).toEqual({ first: true, last: true });
  });
});
