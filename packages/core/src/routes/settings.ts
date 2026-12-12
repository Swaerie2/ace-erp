// The route settings (owner): the base, the day, the default time on site, the walking limit and the
// monthly lookup caps. One row (id "singleton"); no row yet means the defaults.

import { assertRole, DomainError, MANAGEMENT, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { checked, logJobEvent } from "../jobs/store";
import { parseCoordinates } from "./geo";
import { ROUTE_DEFAULTS, ROUTE_MESSAGES } from "./labels";
import { MAPS_MESSAGES, MapsError, type MapsProvider } from "./maps";
import { routeSettingsInputSchema, type RouteSettingsInput } from "./schemas";
import { getUsage, readClock, reserveLookups, type Clock } from "./usage";

export const ROUTE_SETTINGS_ID = "singleton";

export type RouteSettingsValues = RouteSettingsInput & {
  baseLatitude: number | null;
  baseLongitude: number | null;
  baseLocatedAt: Date | null;
};

const SELECT = {
  baseAddress: true,
  baseLatitude: true,
  baseLongitude: true,
  baseLocatedAt: true,
  dayStartMinute: true,
  dayLengthMinutes: true,
  defaultOnSiteMinutes: true,
  walkLimitMeters: true,
  maxMoveSuggestions: true,
  geocodeCapPerMonth: true,
  pairCapPerMonth: true,
} as const;

/** The settings, or the defaults when there is no row. No role check: not in the barrel. */
export async function readRouteSettings(
  store: Pick<Db, "routeSettings">,
): Promise<RouteSettingsValues> {
  const row = await store.routeSettings.findUnique({
    where: { id: ROUTE_SETTINGS_ID },
    select: SELECT,
  });
  return (
    row ?? {
      baseAddress: null,
      baseLatitude: null,
      baseLongitude: null,
      baseLocatedAt: null,
      ...ROUTE_DEFAULTS,
    }
  );
}

/** Owner or manager: the settings page and the Routes page read it. */
export async function getRouteSettings(
  store: Pick<Db, "routeSettings">,
  actor: Actor,
): Promise<RouteSettingsValues> {
  assertRole(actor, MANAGEMENT);
  return readRouteSettings(store);
}

/** Owner or manager: this month's Google lookups with the caps they count against. */
export async function getRouteUsage(
  store: Pick<Db, "routeSettings" | "mapsUsage">,
  actor: Actor,
  now: Date = new Date(),
): Promise<{
  geocode: number;
  routePairs: number;
  caps: { geocode: number; routePairs: number };
}> {
  assertRole(actor, MANAGEMENT);
  const settings = await readRouteSettings(store);
  const used = await getUsage(store, now);
  return {
    ...used,
    caps: { geocode: settings.geocodeCapPerMonth, routePairs: settings.pairCapPerMonth },
  };
}

const FIELDS = [
  "baseAddress",
  "dayStartMinute",
  "dayLengthMinutes",
  "defaultOnSiteMinutes",
  "walkLimitMeters",
  "maxMoveSuggestions",
  "geocodeCapPerMonth",
  "pairCapPerMonth",
] as const;

/**
 * Owner only. A save that changes nothing writes nothing. A different base address forgets the base position
 * (the owner looks it up again). The audit line lists the names of what changed, never the address.
 */
export async function saveRouteSettings(
  store: Pick<Db, "routeSettings" | "auditLog">,
  actor: Actor,
  input: RouteSettingsInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const data = checked(routeSettingsInputSchema, input);
  const before = await readRouteSettings(store);
  const changed = FIELDS.filter((field) => before[field] !== data[field]);
  if (changed.length === 0) return;
  await store.routeSettings.createMany({ data: [{ id: ROUTE_SETTINGS_ID }], skipDuplicates: true });
  await store.routeSettings.update({
    where: { id: ROUTE_SETTINGS_ID },
    data: {
      ...data,
      ...(changed.includes("baseAddress")
        ? { baseLatitude: null, baseLongitude: null, baseLocatedAt: null }
        : {}),
      updatedById: actor.id,
    },
    select: { id: true },
  });
  await logJobEvent(store, actor, "route_settings.updated", "route_settings", ROUTE_SETTINGS_ID, {
    changed,
  });
}

/**
 * Owner only: looks the base address up with the map service (one counted lookup). "not-found" when the
 * service cannot find it with confidence: the owner then places it by hand.
 */
export async function findBase(
  store: Pick<Db, "routeSettings" | "auditLog" | "$queryRaw">,
  actor: Actor,
  deps: { provider: MapsProvider; now?: Clock },
): Promise<"found" | "not-found"> {
  assertRole(actor, OWNER_ONLY);
  const startedAt = readClock(deps.now);
  const settings = await readRouteSettings(store);
  if (!settings.baseAddress) throw new DomainError(ROUTE_MESSAGES.noBaseAddress);
  if (!(await reserveLookups(store, "GEOCODE", 1, settings.geocodeCapPerMonth, startedAt))) {
    throw new MapsError("CAP", MAPS_MESSAGES.cap);
  }
  const position = await deps.provider.geocode(`${settings.baseAddress}, South Africa`);
  if (!position) return "not-found";
  // Only if the address was not changed while the service was answering.
  const { count } = await store.routeSettings.updateMany({
    where: { id: ROUTE_SETTINGS_ID, baseAddress: settings.baseAddress },
    data: {
      baseLatitude: position.lat,
      baseLongitude: position.lng,
      baseLocatedAt: readClock(deps.now),
    },
  });
  if (count === 0) return "not-found";
  await logJobEvent(
    store,
    actor,
    "route_settings.base_located",
    "route_settings",
    ROUTE_SETTINGS_ID,
    { how: "map service" },
  );
  return "found";
}

/** Owner only: the base position typed as "latitude, longitude" or taken from a full Google Maps link. */
export async function setBaseByHand(
  store: Pick<Db, "routeSettings" | "auditLog">,
  actor: Actor,
  text: string,
  now?: Clock,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const position = parseCoordinates(text);
  if (!position) throw new DomainError(MAPS_MESSAGES.coordinates);
  const settings = await readRouteSettings(store);
  if (!settings.baseAddress) throw new DomainError(ROUTE_MESSAGES.noBaseAddress);
  await store.routeSettings.update({
    where: { id: ROUTE_SETTINGS_ID },
    data: {
      baseLatitude: position.lat,
      baseLongitude: position.lng,
      baseLocatedAt: readClock(now),
    },
    select: { id: true },
  });
  await logJobEvent(
    store,
    actor,
    "route_settings.base_located",
    "route_settings",
    ROUTE_SETTINGS_ID,
    { how: "by hand" },
  );
}
