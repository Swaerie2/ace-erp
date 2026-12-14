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

  it("reports a drive with no route that the bakkie has to take, once", () => {
    // base-A 600, base-B 900, no A-B route. T1 [A, B]. Drop A 27600, job to 31200, collect A 31200.
    // Drop B from A has no route: 86400 s, so arrives 117600, job to 121200, collect, home 121200 + 900 = 122100.
    // Driving 600 + 86400 + 900 = 87900. Only B is reported, and only once.
    const drive = edges([
      ["base", "A", 600],
      ["base", "B", 900],
    ]);
    const plan = simulateDay(world([stop("A"), stop("B")], drive), [
      { teamId: "T1", stopIds: ["A", "B"] },
    ]);
    expect(plan.infeasible).toEqual([{ stopId: "B", reason: "no-route" }]);
    expect(plan.finishSec).toBe(122100);
    expect(plan.driveSeconds).toBe(87900);
    expect(plan.overDay).toBe(true);
  });

  it("does not report a missing route for a drive the bakkie never takes", () => {
    // T1 [A] (2 h), T2 [B] (30 min), T3 [C] (1 h). base to A, B, C 600 each, A-C 300, B-C 300. No A-B route.
    // Drop A 27600 (T1 works to 34800). From A, dropping B has no route, so C is dropped: 27900 (T3 to 31500).
    // From C, B: 28200 (T2 to 30000). From B: collect B 30000, then C 31500 (B-C 300 so 30300, T3 ready 31500),
    // then A 34800 (C-A 300 so 31800, T1 ready 34800). Home from A 34800 + 600 = 35400.
    // Driving 600 + 300 + 300 + 0 + 300 + 300 + 600 = 2400. Nobody waits. The A-B pair is only ever looked at, never driven.
    const drive = edges([
      ["base", "A", 600],
      ["base", "B", 600],
      ["base", "C", 600],
      ["A", "C", 300],
      ["B", "C", 300],
    ]);
    const plan = simulateDay(
      world(
        [stop("A", { onSiteMinutes: 120 }), stop("B", { onSiteMinutes: 30 }), stop("C")],
        drive,
      ),
      [
        { teamId: "T1", stopIds: ["A"] },
        { teamId: "T2", stopIds: ["B"] },
        { teamId: "T3", stopIds: ["C"] },
      ],
    );
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:A",
      "DROP:C",
      "DROP:B",
      "COLLECT:B",
      "COLLECT:C",
      "COLLECT:A",
      "RETURN:null",
    ]);
    expect(plan.infeasible).toEqual([]);
    expect(plan.finishSec).toBe(35400);
    expect(plan.driveSeconds).toBe(2400);
    expect(plan.waitSeconds).toBe(0);
  });

  it("walks a chain of stops with no bakkie in between", () => {
    // base-A 600, A-C 700, base-C 800. Walk A-B 300, B-C 420. T1 [A, B, C].
    // Drop A 27600, job to 31200. Walk to B 31200 to 31500, job to 35100. Walk to C 35100 to 35520, job to 39120.
    // The bakkie drives A to C (700) and waits, collects 39120, home 39120 + 800 = 39920. Driving 600 + 700 + 800 = 2100.
    const drive = edges([
      ["base", "A", 600],
      ["A", "C", 700],
      ["base", "C", 800],
    ]);
    const walk = (a: string, b: string): number | null => {
      const pair = [a, b].sort().join(">");
      if (pair === "A>B") return 300;
      if (pair === "B>C") return 420;
      return null;
    };
    const plan = simulateDay(world([stop("A"), stop("B"), stop("C")], drive, walk), [
      { teamId: "T1", stopIds: ["A", "B", "C"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:A",
      "WALK:B",
      "WALK:C",
      "COLLECT:C",
      "RETURN:null",
    ]);
    expect(plan.legs[1]).toMatchObject({ departSec: 31200, arriveSec: 31500, driveSeconds: 0 });
    expect(plan.legs[2]).toMatchObject({ departSec: 35100, arriveSec: 35520, driveSeconds: 0 });
    expect(plan.visits.map((v) => [v.stopId, v.startSec, v.endSec])).toEqual([
      ["A", 27600, 31200],
      ["B", 31500, 35100],
      ["C", 35520, 39120],
    ]);
    expect(plan.finishSec).toBe(39920);
    expect(plan.driveSeconds).toBe(2100);
    expect(plan.waitSeconds).toBe(0);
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
    // Two separate calls with equal but distinct inputs give the same complete plan.
    const build = () => ({
      input: world(
        [stop("A"), stop("B"), stop("J", { joint: true })],
        edges([
          ["base", "A", 600],
          ["base", "B", 900],
          ["base", "J", 700],
          ["A", "B", 300],
          ["A", "J", 400],
          ["B", "J", 500],
        ]),
      ),
      orders: [
        { teamId: "T1", stopIds: ["A", "J"] },
        { teamId: "T2", stopIds: ["B", "J"] },
      ],
    });
    const first = build();
    const second = build();
    expect(first.input).not.toBe(second.input);
    const planOne = simulateDay(first.input, first.orders);
    const planTwo = simulateDay(second.input, second.orders);
    expect(planOne.legs.length).toBeGreaterThan(3);
    expect(planTwo).toEqual(planOne);
  });

  it("drops the nearer stop first when the drops tie, by team order", () => {
    // base-A 600, base-B 600, A-B 300. T1 [B] is listed before T2 [A], so B is dropped first.
    // Drop B 27600 (T1 to 31200). Drop A 27900 (T2 to 31500). Collect B 31200 (A-B 300 so 28200, ready 31200).
    // Collect A 31500 (B-A 300 so 31500, ready 31500). Home 31500 + 600 = 32100. Driving 600 + 300 + 300 + 300 + 600 = 2100.
    const drive = edges([
      ["base", "A", 600],
      ["base", "B", 600],
      ["A", "B", 300],
    ]);
    const plan = simulateDay(world([stop("A"), stop("B")], drive), [
      { teamId: "T1", stopIds: ["B"] },
      { teamId: "T2", stopIds: ["A"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}:${l.teamIds.join("+")}`)).toEqual([
      "DROP:B:T1",
      "DROP:A:T2",
      "COLLECT:B:T1",
      "COLLECT:A:T2",
      "RETURN:null:T1+T2",
    ]);
    expect(plan.finishSec).toBe(32100);
    expect(plan.driveSeconds).toBe(2100);
    expect(plan.waitSeconds).toBe(0);
  });

  it("does a drop before a collect when both happen at the same moment", () => {
    // base-A 600, base-B 600, A-B 3600. T1 [A], T2 [B]. Drop A 27600 (T1 to 31200).
    // From A: drop B arrives 27600 + 3600 = 31200, and collecting A is also 31200. The drop goes first (T2 to 34800).
    // At B: collect A is 31200 + 3600 = 34800 and collect B is 34800 too. Two collects tie, so the lower team index (T1) first.
    // T1 waited 34800 - 31200 = 3600. Then B: 34800 + 3600 = 38400, T2 waited 38400 - 34800 = 3600. Home 38400 + 600 = 39000.
    // Driving 600 + 3600 + 3600 + 3600 + 600 = 12000.
    const drive = edges([
      ["base", "A", 600],
      ["base", "B", 600],
      ["A", "B", 3600],
    ]);
    const plan = simulateDay(world([stop("A"), stop("B")], drive), [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["B"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:A",
      "DROP:B",
      "COLLECT:A",
      "COLLECT:B",
      "RETURN:null",
    ]);
    expect(plan.finishSec).toBe(39000);
    expect(plan.driveSeconds).toBe(12000);
    expect(plan.waitSeconds).toBe(7200);
  });

  it("holds a joint stop's window start for every team and counts each team's waiting", () => {
    // base-J 600. Both teams dropped 27600. The window opens 09:00 = 32400, so each waits 4800 (9600 together).
    // Works 32400 to 36000. Collected 36000, home 36600. Driving 1200.
    const plan = simulateDay(
      world([stop("J", { joint: true, windowStartMinute: 540 })], edges([["base", "J", 600]])),
      [
        { teamId: "T1", stopIds: ["J"] },
        { teamId: "T2", stopIds: ["J"] },
      ],
    );
    expect(plan.visits).toEqual([
      { stopId: "J", teamIds: ["T1", "T2"], arriveSec: 27600, startSec: 32400, endSec: 36000 },
    ]);
    expect(plan.waitSeconds).toBe(9600);
    expect(plan.finishSec).toBe(36600);
    expect(plan.driveSeconds).toBe(1200);
    expect(plan.infeasible).toEqual([]);
  });

  it("reports a stuck day when two joint stops wait on each other, and stops", () => {
    // T1 [J1, J2], T2 [J2, J1]. base-J1 600, base-J2 600, J1-J2 300.
    // T1 is dropped at J1 (27600) and waits for T2, which is dropped at J2 (27900) and waits for T1. Nothing can move.
    const drive = edges([
      ["base", "J1", 600],
      ["base", "J2", 600],
      ["J1", "J2", 300],
    ]);
    const plan = simulateDay(
      world([stop("J1", { joint: true }), stop("J2", { joint: true })], drive),
      [
        { teamId: "T1", stopIds: ["J1", "J2"] },
        { teamId: "T2", stopIds: ["J2", "J1"] },
      ],
    );
    expect(plan.infeasible).toEqual([{ stopId: "J1", reason: "stuck" }]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual(["DROP:J1", "DROP:J2"]);
    expect(plan.visits).toEqual([]);
  });

  it("flags a working day that runs longer than the day length", () => {
    const input = {
      ...world([stop("A", { onSiteMinutes: 600 })], edges([["base", "A", 600]])),
      dayLengthMinutes: 480,
    };
    expect(simulateDay(input, [{ teamId: "T1", stopIds: ["A"] }]).overDay).toBe(true);
  });
});
