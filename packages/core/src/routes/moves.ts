// Route moves (stage 7c): finding the changes of weekday or team that improve the standing week, and the list
// staff work through. See the 7c plan for the rules.
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { WEEKDAYS } from "../customers/schemas";
import { lockCustomer } from "../customers/store";
import type { Db } from "../db";
import type { RoundFrequencyValue } from "../jobs/labels";
import { updateRound } from "../jobs/rounds";
import { mondayOf } from "../jobs/schedule";
import { DAY_POSITION_MAX, type RoundInput } from "../jobs/schemas";
import { lockProperties, lockTeams, logJobEvent, type JobStore } from "../jobs/store";
import {
  addDays,
  fromDateString,
  isValidDateString,
  toDateString,
  todaySA,
} from "../quotes/reference";
import { ROUTE_MESSAGES, type RouteMoveStatusValue } from "./labels";
import { buildModel, findMoves, positionIn } from "./moves-model";
import { readMoveModel } from "./moves-load";
import {
  isLongCycle,
  newStartDate,
  targetKey,
  weekdayName,
  type Target,
  type TeamLoad,
} from "./moves-score";

/** What `readMoveModel`, the audit trail and the move writes need. Callers inside `inTx` pass the transaction. */
export type MoveWriteStore = Pick<
  Db,
  | "team"
  | "round"
  | "quote"
  | "travelTime"
  | "walkOverride"
  | "routeSettings"
  | "routeMove"
  | "auditLog"
  | "$queryRaw"
>;

export type TeamLoadNamed = TeamLoad & { teamName: string };

export type MoveRow = {
  id: string;
  /** A stale open move is shown as OUT_OF_DATE even before a run writes it. */
  status: RouteMoveStatusValue;
  roundId: string;
  propertyId: string;
  propertyLabel: string;
  customerId: string;
  customerName: string;
  from: Target;
  to: Target;
  fromTeamName: string;
  toTeamName: string;
  savedMinutes: number;
  scoreGain: number;
  teamsBefore: TeamLoadNamed[];
  teamsAfter: TeamLoadNamed[];
  note: string | null;
  /** "YYYY-MM-DD". */
  effectiveDate: string | null;
  stale: boolean;
  createdAt: Date;
  discussedAt: Date | null;
  agreedAt: Date | null;
  appliedAt: Date | null;
  declinedAt: Date | null;
};

export type FindResult =
  { found: number; leftOut: number; capped: boolean } | { problem: "no-base" | "no-teams" };

/** The statuses a move can still change from: these go out of date when their round changes. */
export const OPEN_STATUSES = ["SUGGESTED", "TO_DISCUSS", "AGREED"] as const;

/** The parts of a round that say whether a move made for it still holds. */
export type MoveRound = {
  endedAt: Date | null;
  updatedAt: Date;
  teamId: string;
  startDate: Date;
  frequency: RoundFrequencyValue;
  team: { archivedAt: Date | null };
  property: { customer: { anonymisedAt: Date | null } };
};

/** The parts of a move the stale check needs: its step, where it moves the round from and to, and when. */
export type MoveForStale = {
  status: RouteMoveStatusValue;
  fromTeamId: string;
  fromWeekday: string;
  toWeekday: string;
  roundUpdatedAt: Date;
  toTeam: { archivedAt: Date | null };
};

/**
 * Whether an open move no longer holds. Always: the round ended or lost its team, the customer was anonymised,
 * or the team the move would go to was archived. A suggestion (cheap to find again) also goes out of date on any
 * change to its round. Once the client is involved (to discuss or agreed) only the facts the move is about
 * count: the round is no longer on the team or weekday the move starts from, or it now runs monthly or less
 * often and the move changes its weekday (which such a round cannot do). Plan a day renumbering the rounds of a
 * day, or an edit of the work, leaves the conversation with the client standing.
 */
export function isStale(move: MoveForStale, round: MoveRound): boolean {
  if (
    round.endedAt !== null ||
    round.team.archivedAt !== null ||
    move.toTeam.archivedAt !== null ||
    round.property.customer.anonymisedAt !== null
  ) {
    return true;
  }
  if (move.status === "SUGGESTED") {
    return round.updatedAt.getTime() !== move.roundUpdatedAt.getTime();
  }
  return (
    round.teamId !== move.fromTeamId ||
    weekdayName(toDateString(round.startDate)) !== move.fromWeekday ||
    (move.toWeekday !== move.fromWeekday && isLongCycle(round.frequency))
  );
}

/** What `needsAttention` reads of a listed move. */
export type MoveForAttention = Pick<
  MoveRow,
  "status" | "discussedAt" | "agreedAt" | "appliedAt" | "declinedAt"
>;

/**
 * An out-of-date move that staff had already taken to the client (talked about or agreed) and that was neither
 * applied nor declined: the client must be told the plan has changed.
 */
export const needsAttention = (move: MoveForAttention): boolean =>
  move.status === "OUT_OF_DATE" &&
  (move.discussedAt !== null || move.agreedAt !== null) &&
  move.appliedAt === null &&
  move.declinedAt === null;

const STALE_ROUND_SELECT = {
  endedAt: true,
  updatedAt: true,
  teamId: true,
  startDate: true,
  frequency: true,
  team: { select: { archivedAt: true } },
  property: { select: { customer: { select: { anonymisedAt: true } } } },
} as const;

/**
 * Looks for moves that improve the standing week and writes them as SUGGESTED rows, replacing the earlier
 * SUGGESTED ones. Open moves whose round changed are written as OUT_OF_DATE. Run it in a transaction.
 */
export async function findImprovements(store: MoveWriteStore, actor: Actor): Promise<FindResult> {
  assertRole(actor, MANAGEMENT);
  // One run at a time, so two managers cannot both replace the suggestions and leave duplicates. Taken before
  // the model is read. Task 6 transitions do not take this lock (they use per-row locks), so no lock order
  // can invert. count(...) because the function returns void, which a query cannot read back.
  await store.$queryRaw`select count(pg_advisory_xact_lock(hashtextextended('ace-route-moves', 8)))`;
  const load = await readMoveModel(store);
  if ("problem" in load) return load;

  const open = await store.routeMove.findMany({
    where: { status: { in: [...OPEN_STATUSES] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      status: true,
      roundId: true,
      fromTeamId: true,
      fromWeekday: true,
      toWeekday: true,
      roundUpdatedAt: true,
      toTeam: { select: { archivedAt: true } },
      round: { select: STALE_ROUND_SELECT },
    },
  });
  const stale = open.filter((move) => isStale(move, move.round));
  for (const move of stale) {
    // Only if it still has the status it was read with: a step may have changed it since (steps do not take the
    // Find improvements lock).
    const { count } = await store.routeMove.updateMany({
      where: { id: move.id, status: move.status },
      data: { status: "OUT_OF_DATE" },
    });
    if (count === 0) continue;
    await logJobEvent(store, actor, "route.move.out_of_date", "route_move", move.id, {
      roundId: move.roundId,
      was: move.status,
    });
  }

  const replaced = await store.routeMove.deleteMany({ where: { status: "SUGGESTED" } });
  if (replaced.count > 0) {
    await logJobEvent(store, actor, "route.move.refreshed", "route_move", "suggestions", {
      count: replaced.count,
    });
  }

  const memory = await store.routeMove.findMany({
    where: { status: { in: ["TO_DISCUSS", "AGREED", "DECLINED"] } },
    select: { status: true, roundId: true, toTeamId: true, toWeekday: true },
  });
  const openRoundIds = new Set(memory.filter((m) => m.status !== "DECLINED").map((m) => m.roundId));
  const declined = new Set(
    memory
      .filter((m) => m.status === "DECLINED")
      .map((m) => targetKey(m.roundId, { teamId: m.toTeamId, weekday: m.toWeekday })),
  );

  const model = buildModel(load.input);
  const { moves, capped } = findMoves(model, {
    openRoundIds,
    declined,
    max: load.settings.maxMoveSuggestions,
  });
  for (const move of moves) {
    const created = await store.routeMove.create({
      data: {
        roundId: move.roundId,
        status: "SUGGESTED",
        fromTeamId: move.from.teamId,
        fromWeekday: move.from.weekday,
        toTeamId: move.to.teamId,
        toWeekday: move.to.weekday,
        savedMinutes: move.savedMinutes,
        scoreGain: move.scoreGain,
        teamsBefore: move.loadsBefore.map(plainLoad),
        teamsAfter: move.loadsAfter.map(plainLoad),
        newPosition: move.newPosition,
        roundUpdatedAt: load.roundMeta.get(move.roundId)!.updatedAt,
        createdById: actor.id,
      },
      select: { id: true },
    });
    await logJobEvent(store, actor, "route.move.suggested", "route_move", created.id, {
      roundId: move.roundId,
      toTeamId: move.to.teamId,
      toWeekday: move.to.weekday,
    });
  }
  return { found: moves.length, leftOut: load.leftOut, capped };
}

const plainLoad = (load: TeamLoad) => ({
  teamId: load.teamId,
  minutes: load.minutes,
  gardens: load.gardens,
});

/** The stored team loads (ids and numbers) as `TeamLoad`s, skipping anything that is not that shape. */
function loadsOf(value: unknown): TeamLoad[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): TeamLoad[] => {
    if (typeof item !== "object" || item === null) return [];
    const { teamId, minutes, gardens } = item as Record<string, unknown>;
    return typeof teamId === "string" && typeof minutes === "number" && typeof gardens === "number"
      ? [{ teamId, minutes, gardens }]
      : [];
  });
}

/** Every move, newest first. A stale open move is shown as OUT_OF_DATE (nothing is written). */
export async function listMoves(
  store: Pick<Db, "routeMove" | "team">,
  actor: Actor,
): Promise<MoveRow[]> {
  assertRole(actor, MANAGEMENT);
  const rows = await store.routeMove.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    include: {
      round: {
        select: {
          ...STALE_ROUND_SELECT,
          propertyId: true,
          property: {
            select: {
              label: true,
              customerId: true,
              customer: { select: { displayName: true, anonymisedAt: true } },
            },
          },
        },
      },
      fromTeam: { select: { name: true } },
      toTeam: { select: { name: true, archivedAt: true } },
    },
  });

  const loads = rows.map((row) => ({
    before: loadsOf(row.teamsBefore),
    after: loadsOf(row.teamsAfter),
  }));
  const teamIds = [
    ...new Set(loads.flatMap((l) => [...l.before, ...l.after].map((load) => load.teamId))),
  ];
  const teams =
    teamIds.length === 0
      ? []
      : await store.team.findMany({
          where: { id: { in: teamIds } },
          select: { id: true, name: true },
        });
  const teamName = new Map(teams.map((team) => [team.id, team.name]));
  const named = (list: TeamLoad[]): TeamLoadNamed[] =>
    list.map((load) => ({ ...load, teamName: teamName.get(load.teamId) ?? "" }));

  return rows.map((row, index): MoveRow => {
    const open = (OPEN_STATUSES as readonly string[]).includes(row.status);
    const stale = open && isStale(row, row.round);
    return {
      id: row.id,
      status: stale ? "OUT_OF_DATE" : row.status,
      roundId: row.roundId,
      propertyId: row.round.propertyId,
      propertyLabel: row.round.property.label,
      customerId: row.round.property.customerId,
      customerName: row.round.property.customer.displayName,
      from: { teamId: row.fromTeamId, weekday: row.fromWeekday },
      to: { teamId: row.toTeamId, weekday: row.toWeekday },
      fromTeamName: row.fromTeam.name,
      toTeamName: row.toTeam.name,
      savedMinutes: row.savedMinutes,
      scoreGain: row.scoreGain,
      teamsBefore: named(loads[index]!.before),
      teamsAfter: named(loads[index]!.after),
      note: row.note,
      effectiveDate: row.effectiveDate ? toDateString(row.effectiveDate) : null,
      stale,
      createdAt: row.createdAt,
      discussedAt: row.discussedAt,
      agreedAt: row.agreedAt,
      appliedAt: row.appliedAt,
      declinedAt: row.declinedAt,
    };
  });
}

// --- the steps staff take: talk to the client, record the answer, apply -----------------------------------

/** What the steps need: the move tables and audit, and everything `updateRound` needs. */
export type MoveStepStore = MoveWriteStore & JobStore;

/** A step's answer. A move found out of date is written OUT_OF_DATE and reported, not thrown, so the write stays. */
export type MoveStepResult = { ok: true } | { ok: false; reason: "out-of-date" };

/** How many days ahead an agreed date may be. */
export const MOVE_AGREE_DAYS = 28;
const MOVE_NOTE_MAX = 1000;

const STEP_MOVE_SELECT = {
  id: true,
  status: true,
  roundId: true,
  fromTeamId: true,
  fromWeekday: true,
  toTeamId: true,
  toWeekday: true,
  roundUpdatedAt: true,
  effectiveDate: true,
  toTeam: { select: { archivedAt: true } },
  round: {
    select: {
      ...STALE_ROUND_SELECT,
      propertyId: true,
      teamId: true,
      property: { select: { customerId: true, customer: { select: { anonymisedAt: true } } } },
    },
  },
} as const;

async function readStepMove(store: MoveStepStore, moveId: string) {
  const move = await store.routeMove.findUnique({
    where: { id: moveId },
    select: STEP_MOVE_SELECT,
  });
  if (!move) throw new DomainError(ROUTE_MESSAGES.moveNotFound);
  return move;
}

/**
 * Reads a move and takes the locks for changing it and its round, in the order used everywhere: the customer,
 * the property, then the teams (the move's two, and those of the property's open rounds, as `updateRound`
 * takes them). The move is read again under the locks, and that second read is the one acted on. The global
 * Find improvements lock is not taken here (it would come after these and invert the order); every status
 * write is conditional on the status read instead.
 */
async function lockedMove(store: MoveStepStore, moveId: string) {
  const first = await readStepMove(store, moveId);
  const { round } = first;
  // An anonymised customer cannot be locked (or changed); the stale check below then marks the move.
  if (round.property.customer.anonymisedAt === null) {
    await lockCustomer(store, round.property.customerId);
  }
  await lockProperties(store, [round.propertyId]);
  const open = await store.round.findMany({
    where: { propertyId: round.propertyId, endedAt: null },
    select: { teamId: true },
  });
  await lockTeams(store, [
    first.fromTeamId,
    first.toTeamId,
    round.teamId,
    ...open.map((r) => r.teamId),
  ]);
  return readStepMove(store, moveId);
}

type StepMove = Awaited<ReturnType<typeof readStepMove>>;

/** Writes a status change only if the move still has the status it was read with. */
async function writeStatus(
  store: MoveStepStore,
  move: StepMove,
  data: Parameters<MoveStepStore["routeMove"]["updateMany"]>[0]["data"],
): Promise<void> {
  const { count } = await store.routeMove.updateMany({
    where: { id: move.id, status: move.status },
    data,
  });
  if (count !== 1) throw new DomainError(ROUTE_MESSAGES.moveWrongStep);
}

/**
 * Checks the status is one the step starts from, then whether the move still holds. A move that no longer
 * holds is written OUT_OF_DATE (with its audit line) and the step's answer is returned.
 */
async function checkStep(
  store: MoveStepStore,
  actor: Actor,
  move: StepMove,
  allowed: readonly RouteMoveStatusValue[],
): Promise<MoveStepResult> {
  if (!allowed.includes(move.status)) throw new DomainError(ROUTE_MESSAGES.moveWrongStep);
  if (!isStale(move, move.round)) return { ok: true };
  await writeStatus(store, move, { status: "OUT_OF_DATE" });
  await logJobEvent(store, actor, "route.move.out_of_date", "route_move", move.id, {
    roundId: move.roundId,
    was: move.status,
  });
  return { ok: false, reason: "out-of-date" };
}

const noteOf = (text: string | undefined): string | null => {
  const note = (text ?? "").trim().slice(0, MOVE_NOTE_MAX).trim();
  return note === "" ? null : note;
};

/** SUGGESTED to TO_DISCUSS: staff will talk to the client. The note is optional. Run it in a transaction. */
export async function talkToClient(
  store: MoveStepStore,
  actor: Actor,
  moveId: string,
  note?: string,
): Promise<MoveStepResult> {
  assertRole(actor, MANAGEMENT);
  const move = await lockedMove(store, moveId);
  const check = await checkStep(store, actor, move, ["SUGGESTED"]);
  if (!check.ok) return check;
  await writeStatus(store, move, {
    status: "TO_DISCUSS",
    note: noteOf(note),
    discussedById: actor.id,
    discussedAt: new Date(),
  });
  await logJobEvent(store, actor, "route.move.to_discuss", "route_move", move.id, {
    roundId: move.roundId,
  });
  return { ok: true };
}

/**
 * TO_DISCUSS to AGREED: the client agreed, from `effectiveDate` ("YYYY-MM-DD", today up to 28 days ahead).
 * Run it in a transaction.
 */
export async function recordAgreed(
  store: MoveStepStore,
  actor: Actor,
  moveId: string,
  effectiveDate: string,
  now: Date = new Date(),
): Promise<MoveStepResult> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  if (
    !isValidDateString(effectiveDate) ||
    effectiveDate < today ||
    effectiveDate > addDays(today, MOVE_AGREE_DAYS)
  ) {
    throw new DomainError(ROUTE_MESSAGES.moveBadDate);
  }
  const move = await lockedMove(store, moveId);
  const check = await checkStep(store, actor, move, ["TO_DISCUSS"]);
  if (!check.ok) return check;
  await writeStatus(store, move, {
    status: "AGREED",
    effectiveDate: fromDateString(effectiveDate),
    agreedById: actor.id,
    agreedAt: now,
  });
  await logJobEvent(store, actor, "route.move.agreed", "route_move", move.id, {
    roundId: move.roundId,
    effectiveDate,
  });
  return { ok: true };
}

/**
 * SUGGESTED, TO_DISCUSS or AGREED to DECLINED, with the reason kept as the note. `addLimit` on a change of
 * weekday takes the declined weekday off the property's allowed weekdays (none set means every day); a limit
 * that would leave no weekday is refused. On a team-only move it does nothing. Run it in a transaction.
 */
export async function recordDeclined(
  store: MoveStepStore,
  actor: Actor,
  moveId: string,
  input: { reason: string; addLimit?: boolean },
): Promise<MoveStepResult> {
  assertRole(actor, MANAGEMENT);
  const reason = noteOf(input.reason);
  if (reason === null) throw new DomainError(ROUTE_MESSAGES.moveNoteNeeded);
  const move = await lockedMove(store, moveId);
  const check = await checkStep(store, actor, move, ["SUGGESTED", "TO_DISCUSS", "AGREED"]);
  if (!check.ok) return check;

  const limit = input.addLimit === true && move.toWeekday !== move.fromWeekday;
  if (limit) {
    const property = await store.property.findUniqueOrThrow({
      where: { id: move.round.propertyId },
      select: { allowedWeekdays: true },
    });
    const current = property.allowedWeekdays.length === 0 ? WEEKDAYS : property.allowedWeekdays;
    const left = WEEKDAYS.filter((day) => current.includes(day) && day !== move.toWeekday);
    if (left.length === 0) throw new DomainError(ROUTE_MESSAGES.moveLimitNone);
    await store.property.update({
      where: { id: move.round.propertyId },
      data: { allowedWeekdays: left },
      select: { id: true },
    });
  }
  await writeStatus(store, move, {
    status: "DECLINED",
    note: reason,
    declinedById: actor.id,
    declinedAt: new Date(),
  });
  await logJobEvent(store, actor, "route.move.declined", "route_move", move.id, {
    roundId: move.roundId,
    limitAdded: limit,
  });
  return { ok: true };
}

/**
 * The round's position on its new day when the planner has none: one after the highest position of the target
 * team's open rounds on that weekday, at least 1 and at most `DAY_POSITION_MAX`.
 */
async function fallbackPosition(
  store: MoveStepStore,
  roundId: string,
  to: Target,
): Promise<number> {
  const rounds = await store.round.findMany({
    where: { teamId: to.teamId, endedAt: null, id: { not: roundId } },
    select: { startDate: true, dayPosition: true },
  });
  const onDay = rounds
    .filter((r) => weekdayName(toDateString(r.startDate)) === to.weekday)
    .map((r) => r.dayPosition);
  return Math.min(DAY_POSITION_MAX, Math.max(0, ...onDay) + 1);
}

/**
 * AGREED to APPLIED: the round gets its new team, weekday and position from the agreed date on (or from today
 * when that date has passed), through `updateRound`. Applied even when the move no longer looks best: the client
 * agreed to it. Run it in a transaction.
 *
 * Which visits stay: a team-only move rebuilds from the agreed date, so the visits before it keep the old team.
 * A change of weekday rebuilds from the Monday of the week in which the new weekday starts: the "earlier
 * visits" that stay are those before that Monday. That week then has exactly one visit, on the new weekday,
 * whichever day of the week the agreed date falls on: an old-weekday visit earlier in that week would double it,
 * and removing one after the agreed date in an earlier week would leave a week without one. (`updateRound`
 * still never rebuilds from before today.)
 */
export async function applyMove(
  store: MoveStepStore,
  actor: Actor,
  moveId: string,
  now: Date = new Date(),
): Promise<MoveStepResult> {
  assertRole(actor, MANAGEMENT);
  const move = await lockedMove(store, moveId);
  const check = await checkStep(store, actor, move, ["AGREED"]);
  if (!check.ok) return check;
  const today = todaySA(now);
  const agreed = move.effectiveDate ? toDateString(move.effectiveDate) : today;
  // An agreed date that has passed while the move waited is applied from today, not refused.
  const applyFrom = agreed > today ? agreed : today;

  const round = await store.round.findUniqueOrThrow({
    where: { id: move.roundId },
    select: {
      name: true,
      frequency: true,
      startDate: true,
      allTeams: true,
      bakkieStays: true,
      items: { orderBy: { sortOrder: "asc" }, select: { description: true } },
    },
  });
  const to: Target = { teamId: move.toTeamId, weekday: move.toWeekday };
  const storedStart = toDateString(round.startDate);
  const startDate = newStartDate(
    { startDate: storedStart, frequency: round.frequency },
    to,
    applyFrom,
  );
  const rebuildFrom = startDate === storedStart ? applyFrom : mondayOf(startDate);
  const load = await readMoveModel(store);
  const planned =
    !("problem" in load) && load.input.rounds.some((r) => r.id === move.roundId)
      ? positionIn(buildModel(load.input), move.roundId, to)
      : null;
  const position = planned ?? (await fallbackPosition(store, move.roundId, to));

  const input: RoundInput = {
    name: round.name,
    teamId: move.toTeamId,
    frequency: round.frequency,
    startDate,
    dayPosition: position,
    allTeams: round.allTeams,
    bakkieStays: round.bakkieStays,
    items: round.items.map((item) => item.description),
  };
  // The status first, so a second apply that read the old status stops before touching the round.
  await writeStatus(store, move, { status: "APPLIED", appliedAt: now, appliedById: actor.id });
  await updateRound(store, actor, move.roundId, input, now, { rebuildFrom });
  await logJobEvent(store, actor, "route.move.applied", "route_move", move.id, {
    roundId: move.roundId,
    toTeamId: move.toTeamId,
    toWeekday: move.toWeekday,
  });
  return { ok: true };
}
