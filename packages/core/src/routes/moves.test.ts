import { describe, expect, it } from "vitest";
import {
  findImprovements,
  isStale,
  type MoveForStale,
  type MoveRound,
  type MoveWriteStore,
} from "./moves";

const T = new Date("2099-01-01T00:00:00.000Z");
const LATER = new Date("2099-01-02T00:00:00.000Z");

const move = (over: Partial<MoveForStale> = {}): MoveForStale => ({
  roundUpdatedAt: T,
  toTeam: { archivedAt: null },
  ...over,
});
const round = (over: Partial<MoveRound> = {}): MoveRound => ({
  endedAt: null,
  updatedAt: T,
  team: { archivedAt: null },
  property: { customer: { anonymisedAt: null } },
  ...over,
});

describe("isStale", () => {
  it.each([
    ["nothing changed", move(), round(), false],
    ["the round ended", move(), round({ endedAt: LATER }), true],
    ["the round changed", move(), round({ updatedAt: LATER }), true],
    ["the round's team was archived", move(), round({ team: { archivedAt: LATER } }), true],
    ["the target team was archived", move({ toTeam: { archivedAt: LATER } }), round(), true],
    [
      "the customer was anonymised",
      move(),
      round({ property: { customer: { anonymisedAt: LATER } } }),
      true,
    ],
  ])("%s", (_name, m, r, expected) => {
    expect(isStale(m, r)).toBe(expected);
  });
});

describe("findImprovements locking", () => {
  it("takes the advisory lock before it reads anything", async () => {
    const calls: string[] = [];
    const stop = new Error("stop after the first read");
    const store = {
      $queryRaw: (strings: TemplateStringsArray) => {
        calls.push(`lock:${strings.join("?").replace(/\s+/g, " ").trim()}`);
        return Promise.resolve([]);
      },
      get routeSettings(): never {
        calls.push("read");
        throw stop;
      },
    } as unknown as MoveWriteStore;
    await expect(findImprovements(store, { id: "u", role: "MANAGER" })).rejects.toBe(stop);
    expect(calls).toEqual([
      "lock:select count(pg_advisory_xact_lock(hashtextextended('ace-route-moves', 8)))",
      "read",
    ]);
  });
});
