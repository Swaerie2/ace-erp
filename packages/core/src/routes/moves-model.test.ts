import { describe, expect, it } from "vitest";
import {
  baselineOf,
  buildModel,
  evaluateMove,
  findMoves,
  MAX_SIMULATIONS,
  positionIn,
  type ModelInput,
  type ModelRound,
} from "./moves-model";
import { allowedTargets, cycleWeek, scoreOf, targetKey, WEEKLY_WEIGHT } from "./moves-score";
import { simulateDay, type PlanInput, type PlanStop, type TeamOrder } from "./plan";

const MON = "2099-01-05";
const TUE = "2099-01-06";
const WED = "2099-01-07";
const THU = "2099-01-08";

/** A world on a line: the base at 0, property `p<N>` at position N, one minute of driving per step. */
const pos = (node: string): number | null => {
  if (node === "base") return 0;
  const match = /^p(\d+)$/.exec(node);
  return match ? Number(match[1]) : null;
};
const driveSeconds = (a: string, b: string): number | null => {
  const pa = pos(a);
  const pb = pos(b);
  return pa === null || pb === null ? null : Math.abs(pa - pb) * 60;
};
const plan: ModelInput["plan"] = {
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  driveSeconds,
  walkSeconds: () => null,
};

const r = (
  id: string,
  teamId: string,
  startDate: string,
  dayPosition: number,
  over: Partial<ModelRound> = {},
): ModelRound => ({
  id,
  propertyId: `p${id.replace(/\D/g, "")}`,
  teamId,
  frequency: "WEEKLY",
  startDate,
  dayPosition,
  allTeams: false,
  bakkieStays: false,
  createdAt: "2099-01-01T00:00:00Z",
  onSiteMinutes: 30,
  windowStartMinute: null,
  windowEndMinute: null,
  allowedWeekdays: [],
  ...over,
});

const worldA = (r10: Partial<ModelRound> = {}): ModelRound[] => [
  r("r10", "a", MON, 1, r10),
  r("r11", "a", TUE, 1),
  r("r12", "a", TUE, 2),
  r("r50", "b", WED, 1),
];

const modelOf = (rounds: ModelRound[]) => buildModel({ rounds, teamIds: ["a", "b"], plan });

/** Simulates one day directly, for expected values. */
const simulate = (rounds: ModelRound[], orders: TeamOrder[]) => {
  const stops = new Map<string, PlanStop>(
    rounds.map((x) => [
      x.id,
      {
        id: x.id,
        propertyId: x.propertyId,
        onSiteMinutes: x.onSiteMinutes,
        windowStartMinute: x.windowStartMinute,
        windowEndMinute: x.windowEndMinute,
        joint: x.allTeams,
        bakkieStays: x.bakkieStays,
      },
    ]),
  );
  const input: PlanInput = { ...plan, stops };
  return simulateDay(input, orders);
};

describe("baselineOf", () => {
  it("is the sum of simulateDay over the model days", () => {
    const rounds = worldA();
    const mon = simulate(rounds, [
      { teamId: "a", stopIds: ["r10"] },
      { teamId: "b", stopIds: [] },
    ]);
    const tue = simulate(rounds, [
      { teamId: "a", stopIds: ["r11", "r12"] },
      { teamId: "b", stopIds: [] },
    ]);
    const wed = simulate(rounds, [
      { teamId: "a", stopIds: [] },
      { teamId: "b", stopIds: ["r50"] },
    ]);
    // Weekly rounds are in both weeks of the cycle, each week counted at 0.5.
    const expected = (2 * 0.5 * (mon.driveSeconds + tue.driveSeconds + wed.driveSeconds)) / 60;
    const base = baselineOf(modelOf(rounds));
    expect(base.drivingMinutes).toBeCloseTo(expected, 6);
    const a = base.loads.find((l) => l.teamId === "a")!;
    const b = base.loads.find((l) => l.teamId === "b")!;
    expect(a.minutes).toBeCloseTo(90, 6);
    expect(a.gardens).toBeCloseTo(3, 6);
    expect(b.minutes).toBeCloseTo(30, 6);
    expect(b.gardens).toBeCloseTo(1, 6);
    expect(base.score).toBeCloseTo(scoreOf(base.drivingMinutes, base.loads), 6);
  });
});

describe("evaluateMove", () => {
  it("moves a round next to its neighbours and saves driving", () => {
    const model = modelOf(worldA());
    const move = evaluateMove(model, "r10", { teamId: "a", weekday: "Tuesday" });
    expect(move).not.toBeNull();
    expect(move!.drivingAfter).toBeLessThan(move!.drivingBefore);
    expect(move!.savedMinutes).toBeCloseTo(move!.drivingBefore - move!.drivingAfter, 6);
    expect(move!.scoreGain).toBeCloseTo(
      scoreOf(move!.drivingBefore, move!.loadsBefore) -
        scoreOf(move!.drivingAfter, move!.loadsAfter),
      6,
    );
    expect(Number.isInteger(move!.newPosition)).toBe(true);
    expect(move!.newPosition).toBeGreaterThanOrEqual(1);
    expect(move!.newPosition).toBeLessThanOrEqual(3);
    expect(positionIn(model, "r10", { teamId: "a", weekday: "Tuesday" })).toBe(move!.newPosition);
  });

  it("returns null when the new day cannot meet the window", () => {
    // Reachable at 450 + 10 minutes of driving at the soonest, so 455 is missed on any day.
    const model = modelOf(worldA({ windowStartMinute: 450, windowEndMinute: 455 }));
    expect(evaluateMove(model, "r10", { teamId: "a", weekday: "Tuesday" })).toBeNull();
  });

  it("gives no position for a move that would put the new day over its length", () => {
    // Alone on Monday the long round fits the day; with Tuesday's two it does not.
    const model = modelOf(worldA({ onSiteMinutes: 440 }));
    expect(evaluateMove(model, "r10", { teamId: "a", weekday: "Tuesday" })).toBeNull();
    expect(positionIn(model, "r10", { teamId: "a", weekday: "Tuesday" })).toBeNull();
  });

  it("is infeasible when the new day gets more infeasible stops than its baseline", () => {
    // Both must be done by 495 (8:15). Alone each is done by 491; one after the other on team a's Tuesday,
    // the second is always late.
    const model = modelOf([
      r("r10", "a", MON, 1, { windowStartMinute: 450, windowEndMinute: 495 }),
      r("r11", "a", TUE, 1, { windowStartMinute: 450, windowEndMinute: 495 }),
      r("r50", "b", WED, 1),
    ]);
    expect(model.days.get("0:Tuesday")!.plan.infeasible).toHaveLength(0);
    expect(evaluateMove(model, "r10", { teamId: "a", weekday: "Tuesday" })).toBeNull();
  });

  it("is infeasible when the move newly puts the team over the length of the day", () => {
    // Alone on Monday the long round fits the day (450 + 10 + 440 = 900, before 930); on Tuesday after
    // r11 and r12 the team would finish its last garden after 930.
    const model = modelOf(worldA({ onSiteMinutes: 440 }));
    expect(model.days.get("0:Monday")!.plan.overDay).toBe(false);
    expect(model.days.get("0:Tuesday")!.plan.overDay).toBe(false);
    expect(evaluateMove(model, "r10", { teamId: "a", weekday: "Tuesday" })).toBeNull();
  });

  it("judges the length of the day per team: another team already over does not let a move through", () => {
    // Tuesday: team a is already over the day with one long garden. Team b has a short one, and moving the
    // long Monday round of team b there would put team b over too.
    const model = modelOf([
      r("r10", "b", MON, 1, { onSiteMinutes: 440 }),
      r("r11", "a", TUE, 1, { onSiteMinutes: 500 }),
      r("r12", "b", TUE, 1),
    ]);
    expect(model.days.get("0:Tuesday")!.plan.overDay).toBe(true);
    expect(evaluateMove(model, "r10", { teamId: "b", weekday: "Tuesday" })).toBeNull();
  });

  it("lets a move through when it does not make an already-over team finish later", () => {
    // Team a is over on Tuesday already; a short round for team b fits within the day and leaves a alone.
    const model = modelOf([
      r("r10", "b", MON, 1),
      r("r11", "a", TUE, 1, { onSiteMinutes: 500 }),
      r("r12", "b", TUE, 1),
    ]);
    expect(model.days.get("0:Tuesday")!.plan.overDay).toBe(true);
    expect(evaluateMove(model, "r10", { teamId: "b", weekday: "Tuesday" })).not.toBeNull();
  });

  it("keeps a joint round in every team's list and never offers a team change", () => {
    const rounds = worldA({ allTeams: true });
    const model = modelOf(rounds);
    const move = evaluateMove(model, "r10", { teamId: "a", weekday: "Tuesday" });
    expect(move).not.toBeNull();
    const after = (teamId: string) => move!.loadsAfter.find((l) => l.teamId === teamId)!;
    // a: r10, r11, r12; b: r10 and r50.
    expect(after("a").gardens).toBeCloseTo(3, 6);
    expect(after("b").gardens).toBeCloseTo(2, 6);
    const targets = allowedTargets(rounds[0]!, {
      teamIds: ["a", "b"],
      workingDays: ["Monday", "Tuesday", "Wednesday"],
      allowedWeekdays: [],
    });
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.every((t) => t.teamId === "a")).toBe(true);
  });

  it("moves a long-cycle round's load between teams without changing driving", () => {
    const model = modelOf([...worldA(), r("r30", "a", MON, 2, { frequency: "QUARTERLY" })]);
    const move = evaluateMove(model, "r30", { teamId: "b", weekday: "Monday" });
    expect(move).not.toBeNull();
    expect(move!.drivingAfter).toBe(move!.drivingBefore);
    expect(move!.newPosition).toBeNull();
    const delta = (teamId: string) =>
      move!.loadsAfter.find((l) => l.teamId === teamId)!.minutes -
      move!.loadsBefore.find((l) => l.teamId === teamId)!.minutes;
    expect(delta("a")).toBeCloseTo(-WEEKLY_WEIGHT.QUARTERLY * 30, 6);
    expect(delta("b")).toBeCloseTo(WEEKLY_WEIGHT.QUARTERLY * 30, 6);
    expect(WEEKLY_WEIGHT.QUARTERLY).toBe(4 / 52);
  });
});

describe("buildModel", () => {
  it("puts a fortnightly round in its own week only, counted at 0.5", () => {
    const fortnightly = r("r20", "a", THU, 1, { frequency: "FORTNIGHTLY" });
    const week = cycleWeek(THU);
    const model = modelOf([...worldA(), fortnightly]);
    expect(model.days.has(`${week}:Thursday`)).toBe(true);
    expect(model.days.has(`${1 - week}:Thursday`)).toBe(false);
    const thu = simulate(
      [fortnightly],
      [
        { teamId: "a", stopIds: ["r20"] },
        { teamId: "b", stopIds: [] },
      ],
    );
    const without = baselineOf(modelOf(worldA())).drivingMinutes;
    expect(baselineOf(model).drivingMinutes).toBeCloseTo(
      without + (0.5 * thu.driveSeconds) / 60,
      6,
    );
  });
});

describe("findMoves", () => {
  const none = new Set<string>();

  it("ranks the best move first and keeps one move per round, none below 10 minutes", () => {
    const { moves, capped } = findMoves(modelOf(worldA()), {
      openRoundIds: none,
      declined: none,
      max: 10,
    });
    expect(capped).toBe(false);
    expect(moves.length).toBeGreaterThan(0);
    expect(moves[0]!.roundId).toBe("r10");
    for (let i = 1; i < moves.length; i += 1)
      expect(moves[i]!.scoreGain).toBeLessThanOrEqual(moves[i - 1]!.scoreGain);
    expect(moves.every((m) => m.scoreGain >= 10)).toBe(true);
    expect(new Set(moves.map((m) => m.roundId)).size).toBe(moves.length);
  });

  it("returns at most max moves", () => {
    const { moves } = findMoves(modelOf(worldA()), { openRoundIds: none, declined: none, max: 1 });
    expect(moves).toHaveLength(1);
  });

  it("skips open rounds and declined targets", () => {
    const open = findMoves(modelOf(worldA()), {
      openRoundIds: new Set(["r10"]),
      declined: none,
      max: 10,
    });
    expect(open.moves.some((m) => m.roundId === "r10")).toBe(false);

    const first = findMoves(modelOf(worldA()), { openRoundIds: none, declined: none, max: 10 })
      .moves[0]!;
    const declinedKey = targetKey(first.roundId, first.to);
    const again = findMoves(modelOf(worldA()), {
      openRoundIds: none,
      declined: new Set([declinedKey]),
      max: 10,
    });
    expect(again.moves.some((m) => targetKey(m.roundId, m.to) === declinedKey)).toBe(false);
  });

  it("stops and reports capped when the simulation limit is reached", () => {
    expect(MAX_SIMULATIONS).toBe(60_000);
    const model = modelOf(worldA());
    const result = findMoves(model, {
      openRoundIds: none,
      declined: none,
      max: 10,
      maxSimulations: model.simulations + 2,
    });
    expect(result.capped).toBe(true);
    const full = findMoves(modelOf(worldA()), { openRoundIds: none, declined: none, max: 10 });
    expect(full.capped).toBe(false);
  });
});
