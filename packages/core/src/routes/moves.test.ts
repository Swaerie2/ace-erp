import { describe, expect, it } from "vitest";
import {
  findImprovements,
  isStale,
  needsAttention,
  type MoveForStale,
  type MoveRound,
  type MoveWriteStore,
} from "./moves";

const T = new Date("2099-01-01T00:00:00.000Z");
const LATER = new Date("2099-01-02T00:00:00.000Z");

const move = (over: Partial<MoveForStale> = {}): MoveForStale => ({
  status: "TO_DISCUSS",
  fromTeamId: "a",
  fromWeekday: "Monday",
  toWeekday: "Tuesday",
  roundUpdatedAt: T,
  toTeam: { archivedAt: null },
  ...over,
});
const round = (over: Partial<MoveRound> = {}): MoveRound => ({
  endedAt: null,
  updatedAt: T,
  teamId: "a",
  // A Monday.
  startDate: new Date("2099-01-05T00:00:00.000Z"),
  frequency: "WEEKLY",
  team: { archivedAt: null },
  property: { customer: { anonymisedAt: null } },
  ...over,
});

const OPEN = ["SUGGESTED", "TO_DISCUSS", "AGREED"] as const;
const CONTACTED = ["TO_DISCUSS", "AGREED"] as const;

describe("isStale", () => {
  describe.each(OPEN)("for every open move (%s)", (status) => {
    it.each([
      ["nothing changed", move(), round(), false],
      ["the round ended", move(), round({ endedAt: LATER }), true],
      ["the round's team was archived", move(), round({ team: { archivedAt: LATER } }), true],
      ["the target team was archived", move({ toTeam: { archivedAt: LATER } }), round(), true],
      [
        "the customer was anonymised",
        move(),
        round({ property: { customer: { anonymisedAt: LATER } } }),
        true,
      ],
    ])("%s", (_name, m, r, expected) => {
      expect(isStale({ ...m, status }, r)).toBe(expected);
    });
  });

  it("a suggestion goes out of date whenever its round changes, even when nothing material did", () => {
    expect(isStale(move({ status: "SUGGESTED" }), round({ updatedAt: LATER }))).toBe(true);
  });

  describe.each(CONTACTED)("once the client is involved (%s)", (status) => {
    it.each([
      // Plan a day renumbers every round of the day: that alone must not undo a conversation.
      ["the round changed, but nothing material", round({ updatedAt: LATER }), false],
      ["the round's team changed", round({ teamId: "b", updatedAt: LATER }), true],
      [
        "the round's weekday changed",
        round({ startDate: new Date("2099-01-07T00:00:00.000Z"), updatedAt: LATER }),
        true,
      ],
      [
        "the round's start date moved but kept its weekday",
        round({ startDate: new Date("2099-01-12T00:00:00.000Z"), updatedAt: LATER }),
        false,
      ],
      ["the round became monthly (cannot change weekday)", round({ frequency: "MONTHLY" }), true],
      ["the round became fortnightly", round({ frequency: "FORTNIGHTLY" }), false],
    ])("%s", (_name, r, expected) => {
      expect(isStale(move({ status }), r)).toBe(expected);
    });

    it("a team-only move still holds when the round became monthly", () => {
      expect(
        isStale(
          move({ status, toWeekday: "Monday" }),
          round({ frequency: "QUARTERLY", updatedAt: LATER }),
        ),
      ).toBe(false);
    });
  });
});

describe("needsAttention", () => {
  const row = (over: Partial<Parameters<typeof needsAttention>[0]> = {}) => ({
    status: "OUT_OF_DATE" as const,
    discussedAt: null,
    agreedAt: null,
    appliedAt: null,
    declinedAt: null,
    ...over,
  });
  it("is a contacted move that went out of date", () => {
    expect(needsAttention(row({ discussedAt: T }))).toBe(true);
    expect(needsAttention(row({ discussedAt: T, agreedAt: T }))).toBe(true);
  });
  it("is not a suggestion that went out of date, nor a finished or open move", () => {
    expect(needsAttention(row())).toBe(false);
    expect(needsAttention(row({ status: "TO_DISCUSS", discussedAt: T }))).toBe(false);
    expect(needsAttention(row({ discussedAt: T, declinedAt: T }))).toBe(false);
    expect(needsAttention(row({ agreedAt: T, appliedAt: T }))).toBe(false);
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
