// Turns the running rounds into the move model's input (stage 7c). No role check here: the move suggestion
// functions check the role. Not in the barrel.

import type { Db } from "../db";
import { currentAgreements, dormantReason, ROUND_PROPERTY_SELECT } from "../jobs/sync";
import type { RoundFrequencyValue } from "../jobs/labels";
import { toDateString } from "../quotes/reference";
import type { ModelInput, ModelRound } from "./moves-model";
import { readLearnedOnSite } from "./on-site";
import { readRouteSettings, type RouteSettingsValues } from "./settings";
import { readTravelInput } from "./travel-input";

export type MoveStore = Pick<
  Db,
  "team" | "round" | "quote" | "travelTime" | "walkOverride" | "routeSettings" | "$queryRaw"
>;

export type MoveRoundMeta = {
  propertyId: string;
  customerId: string;
  updatedAt: Date;
  frequency: RoundFrequencyValue;
  startDate: string;
  teamId: string;
};

export type MoveLoad =
  | {
      input: ModelInput;
      /** Running rounds that could not be modelled: no position, or no fresh travel times. */
      leftOut: number;
      settings: RouteSettingsValues;
      /** By round id, what a later write needs to check the round has not changed. */
      roundMeta: Map<string, MoveRoundMeta>;
    }
  | { problem: "no-base" | "no-teams" };

/**
 * The running rounds (not ended, on an active team, with a customer and property that let them run) with the
 * travel times between their properties and the base. No role check. `_now` is reserved: the model is a
 * standing week and has no date of its own.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept so callers can pass a clock
export async function readMoveModel(store: MoveStore, _now?: Date): Promise<MoveLoad> {
  const settings = await readRouteSettings(store);
  if (settings.baseLatitude === null || settings.baseLongitude === null) {
    return { problem: "no-base" };
  }

  const teams = await store.team.findMany({
    where: { archivedAt: null },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (teams.length === 0) return { problem: "no-teams" };

  const rows = await store.round.findMany({
    where: { endedAt: null, team: { archivedAt: null } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      propertyId: true,
      teamId: true,
      frequency: true,
      startDate: true,
      dayPosition: true,
      allTeams: true,
      bakkieStays: true,
      createdAt: true,
      updatedAt: true,
      property: {
        select: {
          ...ROUND_PROPERTY_SELECT,
          latitude: true,
          longitude: true,
          locationStatus: true,
          locatedAt: true,
          windowStartMinute: true,
          windowEndMinute: true,
          allowedWeekdays: true,
        },
      },
    },
  });

  // The same test the rounds list uses for "running": the customer and property let it run and an agreement is in force.
  const agreements = await currentAgreements(
    store,
    rows.map((row) => row.propertyId),
  );
  const running = rows.filter(
    (row) => dormantReason(row.property, agreements.get(row.propertyId)) === null,
  );

  const located: ((typeof running)[number] & {
    property: { latitude: number; longitude: number };
  })[] = [];
  let leftOut = 0;
  for (const row of running) {
    const p = row.property;
    const ok =
      (p.locationStatus === "FOUND" || p.locationStatus === "MANUAL") &&
      p.latitude !== null &&
      p.longitude !== null;
    if (ok) {
      located.push(row as (typeof located)[number]);
    } else {
      leftOut += 1;
    }
  }

  const properties = [
    ...new Map(
      located.map((row) => [
        row.propertyId,
        {
          id: row.propertyId,
          latitude: row.property.latitude,
          longitude: row.property.longitude,
          locatedAt: row.property.locatedAt,
        },
      ]),
    ).values(),
  ];
  const travel = await readTravelInput(store, settings, properties);
  const learned = await readLearnedOnSite(store);

  const rounds: ModelRound[] = [];
  const roundMeta = new Map<string, MoveRoundMeta>();
  for (const row of located) {
    if (!travel.reachable.has(row.propertyId)) {
      leftOut += 1;
      continue;
    }
    const startDate = toDateString(row.startDate);
    rounds.push({
      id: row.id,
      propertyId: row.propertyId,
      teamId: row.teamId,
      frequency: row.frequency,
      startDate,
      dayPosition: row.dayPosition,
      allTeams: row.allTeams,
      bakkieStays: row.bakkieStays,
      createdAt: row.createdAt.toISOString(),
      onSiteMinutes: learned.get(row.propertyId) ?? settings.defaultOnSiteMinutes,
      windowStartMinute: row.property.windowStartMinute,
      windowEndMinute: row.property.windowEndMinute,
      allowedWeekdays: row.property.allowedWeekdays,
    });
    roundMeta.set(row.id, {
      propertyId: row.propertyId,
      customerId: row.property.customerId,
      updatedAt: row.updatedAt,
      frequency: row.frequency,
      startDate,
      teamId: row.teamId,
    });
  }

  return {
    input: {
      rounds,
      teamIds: teams.map((team) => team.id),
      plan: {
        dayStartMinute: settings.dayStartMinute,
        dayLengthMinutes: settings.dayLengthMinutes,
        driveSeconds: travel.driveSeconds,
        walkSeconds: travel.walkSeconds,
      },
    },
    leftOut,
    settings,
    roundMeta,
  };
}
