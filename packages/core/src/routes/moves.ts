// Route moves (stage 7c): finding the changes of weekday or team that improve the standing week, and the list
// staff work through. See the 7c plan for the rules.
import { assertRole, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { logJobEvent } from "../jobs/store";
import { toDateString } from "../quotes/reference";
import type { RouteMoveStatusValue } from "./labels";
import { buildModel, findMoves } from "./moves-model";
import { readMoveModel } from "./moves-load";
import { targetKey, type Target, type TeamLoad } from "./moves-score";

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
  team: { archivedAt: Date | null };
  property: { customer: { anonymisedAt: Date | null } };
};

/** The parts of a move the stale check needs: when its round last changed, and the team it would go to. */
export type MoveForStale = { roundUpdatedAt: Date; toTeam: { archivedAt: Date | null } };

/**
 * The round ended, changed since the suggestion, lost its team, or its customer was anonymised, or the team
 * the move would go to was archived.
 */
export function isStale(move: MoveForStale, round: MoveRound): boolean {
  return (
    round.endedAt !== null ||
    round.updatedAt.getTime() !== move.roundUpdatedAt.getTime() ||
    round.team.archivedAt !== null ||
    move.toTeam.archivedAt !== null ||
    round.property.customer.anonymisedAt !== null
  );
}

const STALE_ROUND_SELECT = {
  endedAt: true,
  updatedAt: true,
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
      roundUpdatedAt: true,
      toTeam: { select: { archivedAt: true } },
      round: { select: STALE_ROUND_SELECT },
    },
  });
  const stale = open.filter((move) => isStale(move, move.round));
  for (const move of stale) {
    await store.routeMove.update({
      where: { id: move.id },
      data: { status: "OUT_OF_DATE" },
      select: { id: true },
    });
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
