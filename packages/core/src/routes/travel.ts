// Saved drive and walking times between the base and the properties, fetched from the map service on a
// button press (never on a page view). A saved row is "stale" when either end's position was set after it.

import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { logJobEvent } from "../jobs/store";
import { haversineMeters, needsWalkLookup, type Coord } from "./geo";
import { BASE_NODE, ROUTE_MESSAGES } from "./labels";
import { ACTIVE_PLACE } from "./locations";
import { MAX_MATRIX_SIDE, type MapsMode, type MapsProvider } from "./maps";
import { readRouteSettings, type RouteSettingsValues } from "./settings";
import { getUsage, reserveLookups } from "./usage";
import { readWalkOverrides } from "./walk";

/** Saved in place of a time when the service found no route: later stages must treat it as unusable. */
export const UNREACHABLE_SECONDS = 86_400;
export const UNREACHABLE_METERS = 1_000_000;
/** The most map elements one press may use, so a press stays short. Press again for the rest. */
export const MAX_ELEMENTS_PER_RUN = 2500;
/** The most map requests one press may make, so a press finishes well inside the page's time limit. */
export const MAX_REQUESTS_PER_RUN = 60;
/** A rectangle is fetched whole when at least one cell in this many is needed. */
const DENSE_ENOUGH = 4;

export type TravelNode = { key: string; coord: Coord; locatedAt: Date };
export type TravelRequest = {
  mode: MapsMode;
  origins: TravelNode[];
  destinations: TravelNode[];
  wanted: [string, string][];
};

const pairKey = (from: string, to: string) => `${from}|${to}`;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Groups needed cells by one side. Each group is a rectangle of which every cell is needed, so nothing is wasted. */
function groupBySide(
  needed: readonly [TravelNode, TravelNode][],
  mode: MapsMode,
  side: "origin" | "destination",
): TravelRequest[] {
  const [own, other] = side === "origin" ? ([0, 1] as const) : ([1, 0] as const);
  const lists = new Map<string, { node: TravelNode; others: TravelNode[] }>();
  for (const cell of needed) {
    const entry = lists.get(cell[own].key) ?? { node: cell[own], others: [] };
    entry.others.push(cell[other]);
    lists.set(cell[own].key, entry);
  }
  // Places that need exactly the same set on the other side travel in one request.
  const groups = new Map<string, { nodes: TravelNode[]; others: TravelNode[] }>();
  for (const { node, others } of lists.values()) {
    const signature = others
      .map((n) => n.key)
      .sort()
      .join("|");
    const group = groups.get(signature) ?? { nodes: [], others };
    group.nodes.push(node);
    groups.set(signature, group);
  }
  return [...groups.values()].map(({ nodes, others }) => {
    const origins = side === "origin" ? nodes : others;
    const destinations = side === "origin" ? others : nodes;
    return {
      mode,
      origins,
      destinations,
      wanted: needed
        .filter(([from, to]) => origins.includes(from) && destinations.includes(to))
        .map(([from, to]): [string, string] => [from.key, to.key]),
    };
  });
}

/**
 * Turns the pairs still needed (`"from|to"` keys) into map requests of at most 25 by 25. Per block of 25 by 25
 * places: if at least a quarter of the cells of the whole block are needed, it is one request; otherwise if at
 * least a quarter of the cells of the origins and destinations that need anything are needed, that smaller
 * rectangle is one request; otherwise places that need exactly the same set on the other side share a request,
 * grouped by origin or by destination, whichever gives fewer requests. So the cost of a request is never more
 * than four times what is wanted from it. Pure.
 */
export function planRequests(
  nodes: readonly TravelNode[],
  pending: ReadonlySet<string>,
  mode: MapsMode,
): TravelRequest[] {
  const requests: TravelRequest[] = [];
  const blocks = chunk(nodes, MAX_MATRIX_SIDE);
  for (const origins of blocks) {
    for (const destinations of blocks) {
      const needed: [TravelNode, TravelNode][] = [];
      for (const from of origins) {
        for (const to of destinations) {
          if (from.key !== to.key && pending.has(pairKey(from.key, to.key)))
            needed.push([from, to]);
        }
      }
      if (needed.length === 0) continue;
      if (needed.length * DENSE_ENOUGH >= origins.length * destinations.length) {
        requests.push({
          mode,
          origins,
          destinations,
          wanted: needed.map(([from, to]) => [from.key, to.key]),
        });
        continue;
      }
      const usedOrigins = origins.filter((o) => needed.some(([from]) => from === o));
      const usedDestinations = destinations.filter((d) => needed.some(([, to]) => to === d));
      if (needed.length * DENSE_ENOUGH >= usedOrigins.length * usedDestinations.length) {
        requests.push({
          mode,
          origins: usedOrigins,
          destinations: usedDestinations,
          wanted: needed.map(([from, to]) => [from.key, to.key]),
        });
        continue;
      }
      const byOrigin = groupBySide(needed, mode, "origin");
      const byDestination = groupBySide(needed, mode, "destination");
      requests.push(...(byDestination.length < byOrigin.length ? byDestination : byOrigin));
    }
  }
  return requests;
}

/**
 * How many property pairs count as walkable: within the limit on a saved walk in either direction, then staff
 * overrides (key "smaller:larger") add or remove pairs. A "no route" row never counts. Pure.
 */
export function countWalkablePairs(
  rows: readonly { fromNode: string; toNode: string; meters: number }[],
  overrides: ReadonlyMap<string, boolean>,
  limitMeters: number,
): number {
  const walkable = new Set<string>();
  const key = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  if (limitMeters > 0) {
    for (const row of rows) {
      if (row.meters < UNREACHABLE_METERS && row.meters <= limitMeters) {
        walkable.add(key(row.fromNode, row.toNode));
      }
    }
  }
  for (const [pair, value] of overrides) {
    if (value) walkable.add(pair);
    else walkable.delete(pair);
  }
  return walkable.size;
}

type TravelState = {
  settings: RouteSettingsValues;
  nodes: TravelNode[];
  propertyNodes: TravelNode[];
  pendingDrive: Set<string>;
  pendingWalk: Set<string>;
  walkRows: { fromNode: string; toNode: string; meters: number }[];
  lastFetchedAt: Date | null;
};

/** What exists and what is missing or stale. No role check: callers have checked it. */
async function loadState(
  store: Pick<Db, "property" | "routeSettings" | "travelTime">,
): Promise<TravelState> {
  const settings = await readRouteSettings(store);
  const properties = await store.property.findMany({
    where: { ...ACTIVE_PLACE, locationStatus: { in: ["FOUND", "MANUAL"] } },
    orderBy: { id: "asc" },
    select: { id: true, latitude: true, longitude: true, locatedAt: true },
  });
  const propertyNodes: TravelNode[] = [];
  for (const p of properties) {
    if (p.latitude !== null && p.longitude !== null && p.locatedAt !== null) {
      propertyNodes.push({
        key: p.id,
        coord: { lat: p.latitude, lng: p.longitude },
        locatedAt: p.locatedAt,
      });
    }
  }
  const nodes: TravelNode[] = [...propertyNodes];
  if (
    settings.baseLatitude !== null &&
    settings.baseLongitude !== null &&
    settings.baseLocatedAt !== null
  ) {
    nodes.unshift({
      key: BASE_NODE,
      coord: { lat: settings.baseLatitude, lng: settings.baseLongitude },
      locatedAt: settings.baseLocatedAt,
    });
  }

  const saved = await store.travelTime.findMany({
    select: { fromNode: true, toNode: true, mode: true, meters: true, fetchedAt: true },
  });
  const have = new Map(
    saved.map((r) => [`${r.mode}|${pairKey(r.fromNode, r.toNode)}`, r.fetchedAt.getTime()]),
  );
  const fresh = (mode: MapsMode, from: TravelNode, to: TravelNode) =>
    (have.get(`${mode}|${pairKey(from.key, to.key)}`) ?? -1) >=
    Math.max(from.locatedAt.getTime(), to.locatedAt.getTime());

  const pendingDrive = new Set<string>();
  for (const from of nodes) {
    for (const to of nodes) {
      if (from.key !== to.key && !fresh("DRIVE", from, to))
        pendingDrive.add(pairKey(from.key, to.key));
    }
  }
  const pendingWalk = new Set<string>();
  for (const from of propertyNodes) {
    for (const to of propertyNodes) {
      if (from.key === to.key) continue;
      if (!needsWalkLookup(haversineMeters(from.coord, to.coord), settings.walkLimitMeters))
        continue;
      if (!fresh("WALK", from, to)) pendingWalk.add(pairKey(from.key, to.key));
    }
  }
  const propertyKeys = new Set(propertyNodes.map((n) => n.key));
  return {
    settings,
    nodes,
    propertyNodes,
    pendingDrive,
    pendingWalk,
    walkRows: saved.filter(
      (r) => r.mode === "WALK" && propertyKeys.has(r.fromNode) && propertyKeys.has(r.toNode),
    ),
    lastFetchedAt: saved.reduce<Date | null>(
      (latest, r) => (latest === null || r.fetchedAt > latest ? r.fetchedAt : latest),
      null,
    ),
  };
}

export type RefreshResult = { fetched: number; remaining: number; capReached: boolean };

/** Writes the answers of one request: a "no route" row for every wanted pair the service left out. */
async function saveAnswers(
  store: Pick<Db, "$executeRaw">,
  request: TravelRequest,
  cells: readonly { from: number; to: number; seconds: number; meters: number }[],
  at: Date,
): Promise<void> {
  const answers = new Map(cells.map((c) => [`${c.from}|${c.to}`, c]));
  const originIndex = new Map(request.origins.map((n, i) => [n.key, i]));
  const destinationIndex = new Map(request.destinations.map((n, i) => [n.key, i]));
  const froms: string[] = [];
  const tos: string[] = [];
  const seconds: number[] = [];
  const meters: number[] = [];
  for (const [from, to] of request.wanted) {
    const cell = answers.get(`${originIndex.get(from)}|${destinationIndex.get(to)}`);
    froms.push(from);
    tos.push(to);
    seconds.push(cell?.seconds ?? UNREACHABLE_SECONDS);
    meters.push(cell?.meters ?? UNREACHABLE_METERS);
  }
  const stamp = at.toISOString();
  await store.$executeRaw`
    INSERT INTO "travel_times" ("fromNode", "toNode", "mode", "seconds", "meters", "fetchedAt")
    SELECT u."f", u."t", ${request.mode}::"TravelMode", u."s", u."m",
           (${stamp}::timestamptz AT TIME ZONE 'UTC')
    FROM unnest(${froms}::text[], ${tos}::text[], ${seconds}::int[], ${meters}::int[]) AS u("f", "t", "s", "m")
    ON CONFLICT ("fromNode", "toNode", "mode")
    DO UPDATE SET "seconds" = EXCLUDED."seconds", "meters" = EXCLUDED."meters", "fetchedAt" = EXCLUDED."fetchedAt"`;
}

/**
 * Owner or manager: fetches the drive times between the base and every located property, and the walking
 * times between properties close enough to be walkable, for the pairs that are missing or stale. Each request
 * is counted against the monthly cap first. At most `maxElements` (default 2500) map elements and 60 map requests per call; press again for
 * the rest. The base must have been found.
 *
 * Call it with the plain database client, NOT inside one rolling-back transaction, so the answers that were
 * paid for are kept even if a later request fails. A failure of the map service is thrown after the audit line.
 */
export async function refreshTravelTimes(
  store: Pick<
    Db,
    "property" | "routeSettings" | "travelTime" | "auditLog" | "$queryRaw" | "$executeRaw"
  >,
  actor: Actor,
  deps: { provider: MapsProvider; now?: Date },
  opts: { maxElements?: number; maxRequests?: number } = {},
): Promise<RefreshResult> {
  assertRole(actor, MANAGEMENT);
  const startedAt = deps.now ?? new Date();
  const state = await loadState(store);
  if (!state.nodes.some((n) => n.key === BASE_NODE)) throw new DomainError(ROUTE_MESSAGES.noBase);

  const requests = [
    ...planRequests(state.nodes, state.pendingDrive, "DRIVE"),
    ...planRequests(state.propertyNodes, state.pendingWalk, "WALK"),
  ];
  const total = requests.reduce((sum, r) => sum + r.wanted.length, 0);
  const budget = Math.max(Math.trunc(opts.maxElements ?? MAX_ELEMENTS_PER_RUN), 1);
  const maxRequests = Math.max(Math.trunc(opts.maxRequests ?? MAX_REQUESTS_PER_RUN), 1);

  let spent = 0;
  let made = 0;
  let fetched = 0;
  let capReached = false;
  let failure: unknown = null;
  for (const request of requests) {
    const cost = request.origins.length * request.destinations.length;
    if (made >= maxRequests) break;
    if (spent > 0 && spent + cost > budget) break;
    if (
      !(await reserveLookups(store, "ROUTE_PAIRS", cost, state.settings.pairCapPerMonth, startedAt))
    ) {
      capReached = true;
      break;
    }
    spent += cost;
    made += 1;
    let cells;
    try {
      cells = await deps.provider.matrix(
        request.origins.map((n) => n.coord),
        request.destinations.map((n) => n.coord),
        request.mode,
      );
    } catch (error) {
      failure = error;
      break;
    }
    await saveAnswers(store, request, cells, startedAt);
    fetched += request.wanted.length;
  }

  if (fetched > 0) {
    await logJobEvent(store, actor, "route.travel_times_updated", "route_travel_times", "all", {
      pairs: fetched,
      capReached,
    });
  }
  if (failure) throw failure;
  return { fetched, remaining: total - fetched, capReached };
}

export type TravelStatus = {
  baseReady: boolean;
  locatedCount: number;
  drivePending: number;
  walkPending: number;
  walkablePairs: number;
  lastFetchedAt: Date | null;
  usage: { geocode: number; routePairs: number };
  caps: { geocode: number; routePairs: number };
};

/** Owner or manager: what is saved, what is waiting for a fetch, and this month's use against the caps. */
export async function getTravelStatus(
  store: Pick<Db, "property" | "routeSettings" | "travelTime" | "walkOverride" | "mapsUsage">,
  actor: Actor,
  now: Date = new Date(),
): Promise<TravelStatus> {
  assertRole(actor, MANAGEMENT);
  const state = await loadState(store);
  const known = new Set(state.propertyNodes.map((n) => n.key));
  const overrides = new Map(
    [...(await readWalkOverrides(store))].filter(([pair]) =>
      pair.split(":").every((id) => known.has(id)),
    ),
  );
  return {
    baseReady: state.nodes.some((n) => n.key === BASE_NODE),
    locatedCount: state.propertyNodes.length,
    drivePending: state.pendingDrive.size,
    walkPending: state.pendingWalk.size,
    walkablePairs: countWalkablePairs(state.walkRows, overrides, state.settings.walkLimitMeters),
    lastFetchedAt: state.lastFetchedAt,
    usage: await getUsage(store, now),
    caps: {
      geocode: state.settings.geocodeCapPerMonth,
      routePairs: state.settings.pairCapPerMonth,
    },
  };
}
