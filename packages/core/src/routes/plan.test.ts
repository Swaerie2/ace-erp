import { describe, expect, it } from "vitest";
import { simulateDay, type PlanInput, type PlanStop } from "./plan";

const DAY_START = 450 * 60; // 07:30 = 27000 seconds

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

/** Symmetric drive times by pair. A pair that is not listed has no route. */
function edges(list: Array<[string, string, number]>) {
  const known = new Map<string, number>();
  for (const [a, b, seconds] of list) {
    known.set(`${a}>${b}`, seconds);
    known.set(`${b}>${a}`, seconds);
  }
  return (from: string, to: string): number | null => known.get(`${from}>${to}`) ?? null;
}

function world(
  stops: PlanStop[],
  drive: PlanInput["driveSeconds"],
  walk: PlanInput["walkSeconds"] = () => null,
): PlanInput {
  return {
    dayStartMinute: 450,
    dayLengthMinutes: 480,
    stops: new Map(stops.map((s) => [s.id, s])),
    driveSeconds: drive,
    walkSeconds: walk,
  };
}

describe("simulateDay", () => {
  it("has nothing to do on an empty day", () => {
    const plan = simulateDay(world([], edges([])), [{ teamId: "T1", stopIds: [] }]);
    expect(plan.legs).toEqual([]);
    expect(plan.finishSec).toBe(DAY_START);
    expect(plan.driveSeconds).toBe(0);
  });

  it("drops one team, waits for the job, collects it and goes home", () => {
    // base to A 600 s. Drop 27600, job 27600 to 31200, collect 31200, home 31800.
    const plan = simulateDay(world([stop("A")], edges([["base", "A", 600]])), [
      { teamId: "T1", stopIds: ["A"] },
    ]);
    expect(plan.legs.map((l) => l.kind)).toEqual(["DROP", "COLLECT", "RETURN"]);
    expect(plan.visits).toEqual([
      { stopId: "A", teamIds: ["T1"], arriveSec: 27600, startSec: 27600, endSec: 31200 },
    ]);
    expect(plan.finishSec).toBe(31800);
    expect(plan.driveSeconds).toBe(1200);
    expect(plan.waitSeconds).toBe(0);
    expect(plan.infeasible).toEqual([]);
    expect(plan.overDay).toBe(false);
  });

  it("drives a team from one stop to the next when they are not walkable", () => {
    // base-A 600, A-B 300, B-base 900. Finish 36000, driving 600 + 300 + 900.
    const drive = edges([
      ["base", "A", 600],
      ["A", "B", 300],
      ["base", "B", 900],
    ]);
    const plan = simulateDay(world([stop("A"), stop("B")], drive), [
      { teamId: "T1", stopIds: ["A", "B"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:A",
      "COLLECT:A",
      "DROP:B",
      "COLLECT:B",
      "RETURN:null",
    ]);
    expect(plan.finishSec).toBe(36000);
    expect(plan.driveSeconds).toBe(1800);
  });

  it("walks to the next stop when the pair is walkable, and the bakkie waits ahead", () => {
    // Walk A to B 480 s: arrives B 31680, job to 35280. The bakkie drives A to B (300 s) and waits.
    const drive = edges([
      ["base", "A", 600],
      ["A", "B", 300],
      ["base", "B", 900],
    ]);
    const walk = (a: string, b: string) =>
      (a === "A" && b === "B") || (a === "B" && b === "A") ? 480 : null;
    const plan = simulateDay(world([stop("A"), stop("B")], drive, walk), [
      { teamId: "T1", stopIds: ["A", "B"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:A",
      "WALK:B",
      "COLLECT:B",
      "RETURN:null",
    ]);
    const walkLeg = plan.legs[1]!;
    expect(walkLeg.departSec).toBe(31200);
    expect(walkLeg.arriveSec).toBe(31680);
    expect(plan.finishSec).toBe(36180);
    expect(plan.driveSeconds).toBe(600 + 300 + 900);
    expect(plan.waitSeconds).toBe(0);
  });

  it("makes a team wait for a window to open and counts the waiting", () => {
    // Window opens 09:00 = 32400. Arrives 27600, waits 4800, works to 36000, home 36600.
    const plan = simulateDay(
      world([stop("A", { windowStartMinute: 540 })], edges([["base", "A", 600]])),
      [{ teamId: "T1", stopIds: ["A"] }],
    );
    expect(plan.visits[0]).toMatchObject({ arriveSec: 27600, startSec: 32400, endSec: 36000 });
    expect(plan.waitSeconds).toBe(4800);
    expect(plan.finishSec).toBe(36600);
    expect(plan.infeasible).toEqual([]);
  });

  it("reports a job that would finish after its window ends", () => {
    // Window ends 08:00 = 28800 but the job ends 31200.
    const plan = simulateDay(
      world([stop("A", { windowEndMinute: 480 })], edges([["base", "A", 600]])),
      [{ teamId: "T1", stopIds: ["A"] }],
    );
    expect(plan.infeasible).toEqual([{ stopId: "A", reason: "after-window" }]);
  });

  it("reports a drive with no route", () => {
    const plan = simulateDay(world([stop("A")], edges([])), [{ teamId: "T1", stopIds: ["A"] }]);
    expect(plan.infeasible.some((i) => i.stopId === "A" && i.reason === "no-route")).toBe(true);
  });

  it("shares one bakkie between two teams", () => {
    // base-A 600, base-B 900, A-B 300. Drop T1 at A (27600), drop T2 at B (27900 + ...), collect both, home.
    // Drop T1 27600; then drop T2 arrives 27900 (before A's job ends 31200); T2 works 27900 to 31500.
    // Collect T1 at A (moment 31200), then T2 at B (31500); home 31500 + 900 = 32400.
    const drive = edges([
      ["base", "A", 600],
      ["base", "B", 900],
      ["A", "B", 300],
    ]);
    const plan = simulateDay(world([stop("A"), stop("B")], drive), [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["B"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}:${l.teamIds.join("+")}`)).toEqual([
      "DROP:A:T1",
      "DROP:B:T2",
      "COLLECT:A:T1",
      "COLLECT:B:T2",
      "RETURN:null:T1+T2",
    ]);
    expect(plan.finishSec).toBe(32400);
    expect(plan.driveSeconds).toBe(2400);
    expect(plan.waitSeconds).toBe(0);
  });

  it("drops the stop that keeps the bakkie on site last, and holds the bakkie there", () => {
    // base-A 600, base-B 600, A-B 300. A keeps the bakkie. B is dropped first (27600).
    // A is dropped 27900 and the bakkie cannot leave before 31500. T1 collected 31500.
    // T2 (ready 31200) is collected 31800 (waited 600). Home 31800 + 600 = 32400.
    const drive = edges([
      ["base", "A", 600],
      ["base", "B", 600],
      ["A", "B", 300],
    ]);
    const plan = simulateDay(world([stop("A", { bakkieStays: true }), stop("B")], drive), [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["B"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:B",
      "DROP:A",
      "COLLECT:A",
      "COLLECT:B",
      "RETURN:null",
    ]);
    expect(plan.legs[2]!.departSec).toBe(31500);
    expect(plan.waitSeconds).toBe(600);
    expect(plan.finishSec).toBe(32400);
    expect(plan.driveSeconds).toBe(1800);
  });

  it("runs a joint stop once every team is there, nothing else moving meanwhile", () => {
    const drive = edges([["base", "J", 600]]);
    const plan = simulateDay(world([stop("J", { joint: true })], drive), [
      { teamId: "T1", stopIds: ["J"] },
      { teamId: "T2", stopIds: ["J"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}:${l.teamIds.join("+")}`)).toEqual([
      "DROP:J:T1+T2",
      "COLLECT:J:T1+T2",
      "RETURN:null:T1+T2",
    ]);
    expect(plan.visits).toEqual([
      { stopId: "J", teamIds: ["T1", "T2"], arriveSec: 27600, startSec: 27600, endSec: 31200 },
    ]);
    expect(plan.finishSec).toBe(31800);
    expect(plan.driveSeconds).toBe(1200);
    expect(plan.waitSeconds).toBe(0);
  });

  it("makes the team that arrives first wait at a joint stop", () => {
    // T1 [J], T2 [B, J]. base-J 600, base-B 300, B-J 400. B takes 30 minutes.
    // T2 works B 27300 to 29100. T1 dropped at J 27700 and waits. T2 collected 29100, at J 29500.
    // The joint stop runs 29500 to 33100. T1 waited 1800 s. Home 33100 + 600 = 33700. Driving 2100.
    const drive = edges([
      ["base", "J", 600],
      ["base", "B", 300],
      ["B", "J", 400],
    ]);
    const plan = simulateDay(
      world([stop("J", { joint: true }), stop("B", { onSiteMinutes: 30 })], drive),
      [
        { teamId: "T1", stopIds: ["J"] },
        { teamId: "T2", stopIds: ["B", "J"] },
      ],
    );
    expect(plan.visits.find((v) => v.stopId === "J")).toMatchObject({
      arriveSec: 29500,
      startSec: 29500,
      endSec: 33100,
    });
    expect(plan.waitSeconds).toBe(1800);
    expect(plan.finishSec).toBe(33700);
    expect(plan.driveSeconds).toBe(2100);
  });

  it("is deterministic", () => {
    const drive = edges([
      ["base", "A", 600],
      ["base", "B", 900],
      ["A", "B", 300],
    ]);
    const orders = [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["B"] },
    ];
    const input = world([stop("A"), stop("B")], drive);
    expect(simulateDay(input, orders)).toEqual(simulateDay(input, orders));
  });

  it("flags a working day that runs longer than the day length", () => {
    const input = {
      ...world([stop("A", { onSiteMinutes: 600 })], edges([["base", "A", 600]])),
      dayLengthMinutes: 480,
    };
    expect(simulateDay(input, [{ teamId: "T1", stopIds: ["A"] }]).overDay).toBe(true);
  });
});
