// The drive and walk times between located properties, as the planner reads them. Shared by the day planner
// (plan-load.ts) and the route-moves model (moves-load.ts). No role check: not in the barrel.

import type { Db } from "../db";
import { haversineMeters, isWalkable, walkSecondsEstimate } from "./geo";
import { BASE_NODE } from "./labels";
import type { PlanInput } from "./plan";
import type { RouteSettingsValues } from "./settings";
import { UNREACHABLE_METERS, UNREACHABLE_SECONDS } from "./travel";
import { readWalkOverrides, walkKey } from "./walk";

export type TravelInput = {
  driveSeconds: PlanInput["driveSeconds"];
  walkSeconds: PlanInput["walkSeconds"];
  /** Property ids with a fresh drive time to and from the base. Only these have usable times. */
  reachable: ReadonlySet<string>;
};

/**
 * The travel times between the base and the given located properties. A stored time is stale (ignored) when
 * either end's position is newer than it; the base counts as an end. A walk is used only when the pair is
 * walkable (the distance rule, or a staff override), else the pair is a drive only.
 */
export async function readTravelInput(
  store: Pick<Db, "travelTime" | "walkOverride">,
  settings: RouteSettingsValues,
  properties: readonly {
    id: string;
    latitude: number;
    longitude: number;
    locatedAt: Date | null;
  }[],
): Promise<TravelInput> {
  const baseReady = settings.baseLatitude !== null && settings.baseLongitude !== null;
  const stamp = new Map<string, number>([[BASE_NODE, settings.baseLocatedAt?.getTime() ?? 0]]);
  for (const property of properties) stamp.set(property.id, property.locatedAt?.getTime() ?? 0);
  const nodes = [...stamp.keys()];
  const driveRows = new Map<string, number>();
  const walkRows = new Map<string, { seconds: number; meters: number }>();
  if (baseReady && nodes.length > 1) {
    const travel = await store.travelTime.findMany({
      where: { fromNode: { in: nodes }, toNode: { in: nodes } },
      select: {
        fromNode: true,
        toNode: true,
        mode: true,
        seconds: true,
        meters: true,
        fetchedAt: true,
      },
    });
    for (const row of travel) {
      const newest = Math.max(stamp.get(row.fromNode) ?? 0, stamp.get(row.toNode) ?? 0);
      if (row.fetchedAt.getTime() < newest) continue;
      const key = `${row.fromNode}>${row.toNode}`;
      if (row.mode === "DRIVE") {
        if (row.seconds < UNREACHABLE_SECONDS) driveRows.set(key, row.seconds);
      } else {
        walkRows.set(key, { seconds: row.seconds, meters: row.meters });
      }
    }
  }

  const reachable = new Set(
    properties
      .filter(
        (property) =>
          baseReady &&
          driveRows.has(`${BASE_NODE}>${property.id}`) &&
          driveRows.has(`${property.id}>${BASE_NODE}`),
      )
      .map((property) => property.id),
  );

  const overrides = await readWalkOverrides(store);
  const coordinates = new Map(
    properties
      .filter((property) => reachable.has(property.id))
      .map((property) => [property.id, { lat: property.latitude, lng: property.longitude }]),
  );

  return {
    driveSeconds: (from, to) => (from === to ? 0 : (driveRows.get(`${from}>${to}`) ?? null)),
    walkSeconds: (from, to) => {
      if (from === to) return 0;
      const a = coordinates.get(from);
      const b = coordinates.get(to);
      if (!a || !b) return null;
      const found = walkRows.get(`${from}>${to}`) ?? walkRows.get(`${to}>${from}`);
      const walkMeters = found && found.meters < UNREACHABLE_METERS ? found.meters : null;
      const override = overrides.get(walkKey(from, to)) ?? null;
      if (!isWalkable({ walkMeters, limitMeters: settings.walkLimitMeters, override })) return null;
      return found && found.seconds < UNREACHABLE_SECONDS
        ? found.seconds
        : walkSecondsEstimate(haversineMeters(a, b));
    },
    reachable,
  };
}
