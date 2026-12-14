import { describe, expect, it } from "vitest";
import { simulateDay, type PlanInput, type PlanStop } from "./plan";
import {
  bakkieStopIds,
  clockOf,
  guidanceText,
  guideFor,
  timelineLines,
  tourLink,
  windowText,
} from "./plan-text";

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
const drive = (pairs: Record<string, number>) => (from: string, to: string) =>
  pairs[`${from}>${to}`] ?? pairs[`${to}>${from}`] ?? null;
const input = (
  stops: PlanStop[],
  pairs: Record<string, number>,
  walk: PlanInput["walkSeconds"] = () => null,
): PlanInput => ({
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  stops: new Map(stops.map((s) => [s.id, s])),
  driveSeconds: drive(pairs),
  walkSeconds: walk,
});
const labels = {
  stop: (id: string) => ({ A: "Smith", B: "Jones" })[id] ?? id,
  team: (id: string) => ({ T1: "Team 1", T2: "Team 2" })[id] ?? id,
};

describe("clockOf and windowText", () => {
  it("writes a clock time", () => {
    expect(clockOf(27600)).toBe("07:40");
  });
  it("writes a window in words", () => {
    expect(windowText(480, 720)).toBe("Between 08:00 and 12:00");
    expect(windowText(480, null)).toBe("Not before 08:00");
    expect(windowText(null, 720)).toBe("Finished by 12:00");
    expect(windowText(null, null)).toBeNull();
  });
});

describe("timelineLines", () => {
  it("tells the day in order", () => {
    const plan = simulateDay(input([stop("A")], { "base>A": 600 }), [
      { teamId: "T1", stopIds: ["A"] },
    ]);
    expect(timelineLines(plan, labels, 450).map((l) => l.text)).toEqual([
      "Everyone leaves the base in the bakkie.",
      "The bakkie drops Team 1 at Smith.",
      "Team 1 works at Smith until 08:40.",
      "The bakkie collects Team 1 from Smith.",
      "The bakkie is back at the base.",
    ]);
  });

  it("mentions a walk and a wait for a window", () => {
    const plan = simulateDay(
      input(
        [stop("A"), stop("B", { windowStartMinute: 600 })],
        { "base>A": 600, "A>B": 300, "base>B": 900 },
        (a, b) => ((a === "A" && b === "B") || (a === "B" && b === "A") ? 480 : null),
      ),
      [{ teamId: "T1", stopIds: ["A", "B"] }],
    );
    const text = timelineLines(plan, labels, 450).map((l) => l.text);
    expect(text).toContain("Team 1 walks to Jones, about 8 min.");
    expect(
      text.some((t) => t.startsWith("Team 1 works at Jones until") && t.includes("waits")),
    ).toBe(true);
  });

  it("names every team at a joint stop", () => {
    const plan = simulateDay(input([stop("A", { joint: true })], { "base>A": 600 }), [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["A"] },
    ]);
    const text = timelineLines(plan, labels, 450).map((l) => l.text);
    expect(text).toContain("The bakkie drops Team 1 and Team 2 at Smith.");
    expect(text).toContain("Team 1 and Team 2 work at Smith until 08:40.");
  });
});

describe("guideFor", () => {
  const drivePairs = { "base>A": 600, "A>B": 300, "base>B": 900 };

  it("says walk when the team walks to the next stop", () => {
    const plan = simulateDay(
      input([stop("A"), stop("B")], drivePairs, (a, b) =>
        (a === "A" && b === "B") || (a === "B" && b === "A") ? 480 : null,
      ),
      [{ teamId: "T1", stopIds: ["A", "B"] }],
    );
    const guide = guideFor(plan, "T1", "A", "B");
    expect(guide).toEqual({ kind: "WALK", minutes: 8 });
    expect(guidanceText(guide!)).toBe("Walk, about 8 minutes");
  });

  it("says when the bakkie collects the team", () => {
    const plan = simulateDay(input([stop("A"), stop("B")], drivePairs), [
      { teamId: "T1", stopIds: ["A", "B"] },
    ]);
    const guide = guideFor(plan, "T1", "A", "B");
    expect(guide).toEqual({ kind: "BAKKIE", atSec: 31200 });
    expect(guidanceText(guide!)).toBe("The bakkie collects you from here, planned about 08:40");
  });

  it("says nothing it does not know", () => {
    const plan = simulateDay(input([stop("A")], { "base>A": 600 }), [
      { teamId: "T1", stopIds: ["A"] },
    ]);
    expect(guideFor(plan, "T1", "A", "Z")).toBeNull();
  });

  it("writes one minute in the singular", () => {
    expect(guidanceText({ kind: "WALK", minutes: 1 })).toBe("Walk, about 1 minute");
  });
});

describe("bakkieStopIds and tourLink", () => {
  it("lists the stops the bakkie goes to, in order", () => {
    const plan = simulateDay(
      input([stop("A"), stop("B")], { "base>A": 600, "base>B": 900, "A>B": 300 }),
      [
        { teamId: "T1", stopIds: ["A"] },
        { teamId: "T2", stopIds: ["B"] },
      ],
    );
    expect(bakkieStopIds(plan)).toEqual(["A", "B", "A", "B"]);
  });

  it("follows time, not the order the legs were recorded in", () => {
    const plan = simulateDay(
      input([stop("A"), stop("B")], { "base>A": 600, "base>B": 900, "A>B": 300 }),
      [
        { teamId: "T1", stopIds: ["A"] },
        { teamId: "T2", stopIds: ["B"] },
      ],
    );
    expect(bakkieStopIds({ ...plan, legs: [...plan.legs].reverse() })).toEqual([
      "A",
      "B",
      "A",
      "B",
    ]);
  });

  it("builds a Google Maps link from addresses", () => {
    const { url, shown, total } = tourLink("1 Yard Road, Boksburg", [
      "2 Oak Street",
      "3 Elm Street",
    ]);
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://www.google.com/maps/dir/");
    expect(parsed.searchParams.get("api")).toBe("1");
    expect(parsed.searchParams.get("origin")).toBe("1 Yard Road, Boksburg");
    expect(parsed.searchParams.get("destination")).toBe("1 Yard Road, Boksburg");
    expect(parsed.searchParams.get("waypoints")).toBe("2 Oak Street|3 Elm Street");
    expect([shown, total]).toEqual([2, 2]);
  });

  it("shows at most 9 stops and says how many were left out", () => {
    const addresses = Array.from({ length: 12 }, (_, i) => `${i + 1} Road`);
    const { url, shown, total } = tourLink("Base", addresses);
    expect(new URL(url).searchParams.get("waypoints")!.split("|").length).toBe(9);
    expect([shown, total]).toEqual([9, 12]);
  });
});
