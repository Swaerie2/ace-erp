import { describe, expect, it } from "vitest";
import { roundInputFromForm } from "./schemas";
import { boardWeek, cardActions, neighbourWeeks, roundWorkFields, roundWorkText } from "./office";

// 7 December 2026 is a Monday.
const TODAY = "2026-12-09";

describe("boardWeek", () => {
  it("shows this week without a date", () => {
    expect(boardWeek(undefined, TODAY)).toBe("2026-12-07");
  });

  it("shows the week holding a given date, across a year end", () => {
    expect(boardWeek("2027-01-01", TODAY)).toBe("2026-12-28");
    expect(boardWeek("2026-12-13", TODAY)).toBe("2026-12-07");
  });

  it("ignores anything that is not a real date", () => {
    for (const bad of ["", "2026-02-30", "next", "2026-12-7", "2026-12-07x"]) {
      expect(boardWeek(bad, TODAY)).toBe("2026-12-07");
    }
  });
});

describe("neighbourWeeks", () => {
  it("steps one week either way", () => {
    expect(neighbourWeeks("2026-12-28")).toEqual({ previous: "2026-12-21", next: "2027-01-04" });
  });
});

describe("cardActions", () => {
  const middle = { first: false, last: false };
  const card = (
    status: Parameters<typeof cardActions>[0]["status"],
    date = TODAY,
    source: Parameters<typeof cardActions>[0]["source"] = "ROUND",
  ) => ({ status, date, source });

  it("offers everything but Put back and Cancel on a planned round visit from today", () => {
    expect(cardActions(card("PLANNED"), TODAY, middle)).toEqual({
      move: true,
      up: true,
      down: true,
      skip: true,
      putBack: false,
      cancel: false,
    });
  });

  it("offers Put back instead of Skip on a skipped visit", () => {
    const actions = cardActions(card("SKIPPED", "2026-12-10"), TODAY, middle);
    expect(actions.skip).toBe(false);
    expect(actions.putBack).toBe(true);
    expect(actions.move).toBe(true);
  });

  it("leaves out Up on the first visit of a day and Down on the last", () => {
    const only = cardActions(card("PLANNED"), TODAY, { first: true, last: true });
    expect(only.up).toBe(false);
    expect(only.down).toBe(false);
  });

  it("offers nothing on an earlier day", () => {
    expect(cardActions(card("PLANNED", "2026-12-08"), TODAY, middle)).toEqual({
      move: false,
      up: false,
      down: false,
      skip: false,
      putBack: false,
      cancel: false,
    });
  });

  it("only lets a started or finished visit be put in order", () => {
    for (const status of ["IN_PROGRESS", "COMPLETED", "MISSED"] as const) {
      expect(cardActions(card(status), TODAY, middle)).toEqual({
        move: false,
        up: true,
        down: true,
        skip: false,
        putBack: false,
        cancel: false,
      });
    }
  });

  it("offers Cancel only on an open extra or rescheduled job", () => {
    expect(cardActions(card("PLANNED", TODAY, "EXTRA"), TODAY, middle).cancel).toBe(true);
    expect(cardActions(card("SKIPPED", TODAY, "RESCHEDULE"), TODAY, middle).cancel).toBe(true);
    expect(cardActions(card("COMPLETED", TODAY, "EXTRA"), TODAY, middle).cancel).toBe(false);
    expect(cardActions(card("PLANNED", "2026-12-01", "EXTRA"), TODAY, middle).cancel).toBe(false);
  });
});

describe("roundWorkText", () => {
  it("puts the ticked lines first, then the free lines, one per line", () => {
    expect(roundWorkText(["Mow lawns", "Edge beds"], "Sweep paths\r\n\r\n  Empty bins  \n")).toBe(
      "Mow lawns\nEdge beds\nSweep paths\nEmpty bins",
    );
  });

  it("keeps each line once, ignoring case and repeated spaces", () => {
    expect(roundWorkText(["Mow lawns"], "mow  LAWNS\nEdge beds\nedge beds")).toBe(
      "Mow lawns\nEdge beds",
    );
  });

  it("is empty when nothing is ticked or typed", () => {
    expect(roundWorkText([], " \n ")).toBe("");
  });

  it("keeps the round's own order when the same lines come back in another order", () => {
    const previous = ["Sweep paths", "Mow lawns", "Edge beds"];
    expect(roundWorkText(["Mow lawns", "Edge beds"], "Sweep paths", previous)).toBe(
      "Sweep paths\nMow lawns\nEdge beds",
    );
  });

  it("uses the new order when the lines changed", () => {
    const previous = ["Sweep paths", "Mow lawns"];
    expect(roundWorkText(["Mow lawns"], "Sweep paths\nEdge beds", previous)).toBe(
      "Mow lawns\nSweep paths\nEdge beds",
    );
    expect(roundWorkText(["Mow lawns"], "sweep paths", previous)).toBe("Mow lawns\nsweep paths");
  });
});

describe("roundWorkFields", () => {
  const choices = ["Mow lawns", "Edge beds", "Trim hedges"];

  it("ticks every agreed-scope line for a new round", () => {
    expect(roundWorkFields(null, choices)).toEqual({
      choices: choices.map((c) => ({ label: c, value: c, ticked: true })),
      free: "",
    });
  });

  it("ticks the lines a round has and puts the rest in the free box", () => {
    expect(roundWorkFields(["mow lawns", "Sweep paths", "Trim hedges"], choices)).toEqual({
      choices: [
        { label: "Mow lawns", value: "mow lawns", ticked: true },
        { label: "Edge beds", value: "Edge beds", ticked: false },
        { label: "Trim hedges", value: "Trim hedges", ticked: true },
      ],
      free: "Sweep paths",
    });
  });

  it("gives back the round's work unchanged when the form is saved untouched", () => {
    const items = ["Sweep paths", "mow lawns", "Trim hedges"];
    const fields = roundWorkFields(items, choices);
    const ticked = fields.choices.filter((c) => c.ticked).map((c) => c.value);
    const text = roundWorkText(ticked, fields.free, items);
    expect(text.split("\n")).toEqual(items);
    const parsed = roundInputFromForm(
      {
        name: "Weekly maintenance",
        teamId: "0b7c3c1e-55b4-4f8e-9a51-6d2f3f1f5a10",
        frequency: "WEEKLY",
        startDate: TODAY,
        dayPosition: "1",
        items: text,
      },
      TODAY,
    );
    expect(parsed.ok && parsed.input.items).toEqual(items);
  });
});
