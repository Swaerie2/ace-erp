// Which properties have a map position, finding positions with the map service, and placing by hand.

import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { JOB_MESSAGES, logJobEvent } from "../jobs/store";
import { parseCoordinates } from "./geo";
import { describeRestrictions, type LocationStatusValue } from "./labels";
import { MAPS_MESSAGES, type MapsProvider } from "./maps";
import { readRouteSettings } from "./settings";
import { readClock, reserveLookups, type Clock } from "./usage";

/** Properties that take part in routes: not archived, and the customer is neither archived nor anonymised. */
export const ACTIVE_PLACE = {
  archivedAt: null,
  customer: { anonymisedAt: null, status: { not: "ARCHIVED" } },
} as const;

const ADDRESS_SELECT = {
  addressLine1: true,
  addressLine2: true,
  suburb: true,
  city: true,
  postalCode: true,
} as const;

type AddressParts = {
  addressLine1: string;
  addressLine2: string | null;
  suburb: string | null;
  city: string | null;
  postalCode: string | null;
};

/** The address on one line, leaving out the parts that are empty. */
export function displayAddress(p: AddressParts): string {
  return [p.addressLine1, p.addressLine2, p.suburb, p.city, p.postalCode]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(", ");
}

/** What is sent to the map service: the address with the country added. */
export function addressForLookup(p: AddressParts): string {
  return `${displayAddress(p)}, South Africa`;
}

export type PlaceRow = {
  id: string;
  label: string;
  customerName: string;
  address: string;
  locationStatus: LocationStatusValue;
  latitude: number | null;
  longitude: number | null;
  locatedAt: Date | null;
  restrictions: string | null;
};

export type PlacesOverview = { places: PlaceRow[]; counts: Record<LocationStatusValue, number> };

/** Owner or manager: every active property with where it stands, and a count for each status. */
export async function listPlaces(
  store: Pick<Db, "property">,
  actor: Actor,
): Promise<PlacesOverview> {
  assertRole(actor, MANAGEMENT);
  const rows = await store.property.findMany({
    where: ACTIVE_PLACE,
    orderBy: [{ customer: { displayName: "asc" } }, { label: "asc" }],
    select: {
      id: true,
      label: true,
      ...ADDRESS_SELECT,
      locationStatus: true,
      latitude: true,
      longitude: true,
      locatedAt: true,
      allowedWeekdays: true,
      windowStartMinute: true,
      windowEndMinute: true,
      customer: { select: { displayName: true } },
    },
  });
  const counts: Record<LocationStatusValue, number> = {
    NONE: 0,
    FOUND: 0,
    NOT_FOUND: 0,
    MANUAL: 0,
  };
  const places = rows.map((row) => {
    counts[row.locationStatus] += 1;
    return {
      id: row.id,
      label: row.label,
      customerName: row.customer.displayName,
      address: displayAddress(row),
      locationStatus: row.locationStatus,
      latitude: row.latitude,
      longitude: row.longitude,
      locatedAt: row.locatedAt,
      restrictions: describeRestrictions(
        row.allowedWeekdays,
        row.windowStartMinute,
        row.windowEndMinute,
      ),
    };
  });
  return { places, counts };
}

/** At most this many addresses are looked up in one press, so a press stays short. */
export const LOCATIONS_PER_PRESS = 25;

export type FindLocationsResult = {
  found: number;
  notFound: number;
  remaining: number;
  capReached: boolean;
};

/** Two positions closer than this (in degrees) are the same position. */
const SAME_POSITION_DEGREES = 1e-9;

const LOOKUP_STATUSES: LocationStatusValue[] = ["NONE", "NOT_FOUND"];

/**
 * Owner or manager: looks up the position of properties that have none yet (or, with `retryNotFound`, the ones
 * not found before), up to `limit` (never more than 25) per call, or of just `propertyId`. Each lookup is counted
 * against the monthly cap first. A result is saved only if the address did not change meanwhile, and a search
 * that finds nothing never wipes a position that is already there.
 *
 * Call it with the plain database client, NOT inside one rolling-back transaction, so every lookup that was
 * paid for is kept even if a later one fails. The failure of the map service is thrown after the audit line.
 */
export async function findLocations(
  store: Pick<Db, "property" | "routeSettings" | "auditLog" | "$queryRaw">,
  actor: Actor,
  deps: { provider: MapsProvider; now?: Clock },
  opts: { propertyId?: string; retryNotFound?: boolean; limit?: number } = {},
): Promise<FindLocationsResult> {
  assertRole(actor, MANAGEMENT);
  const startedAt = readClock(deps.now);
  const settings = await readRouteSettings(store);
  const limit = Math.min(
    Math.max(Math.trunc(opts.limit ?? LOCATIONS_PER_PRESS), 1),
    LOCATIONS_PER_PRESS,
  );
  const select = {
    id: true,
    locationStatus: true,
    latitude: true,
    longitude: true,
    ...ADDRESS_SELECT,
  } as const;

  let batch;
  if (opts.propertyId) {
    batch = await store.property.findMany({
      where: { ...ACTIVE_PLACE, id: opts.propertyId },
      take: 1,
      select,
    });
    if (batch.length === 0) throw new DomainError(JOB_MESSAGES.propertyNotFound);
  } else {
    // Properties with no position yet come first. A retry then takes the not-found ones that were tried
    // longest ago (never tried first), so repeated presses do not pay again for the same few addresses.
    batch = await store.property.findMany({
      where: { ...ACTIVE_PLACE, locationStatus: "NONE" },
      orderBy: { createdAt: "asc" },
      take: limit,
      select,
    });
    if (opts.retryNotFound && batch.length < limit) {
      const retries = await store.property.findMany({
        where: { ...ACTIVE_PLACE, locationStatus: "NOT_FOUND" },
        orderBy: [{ locatedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
        take: limit - batch.length,
        select,
      });
      batch = [...batch, ...retries];
    }
  }

  let found = 0;
  let notFound = 0;
  let capReached = false;
  let failure: unknown = null;
  for (const property of batch) {
    if (!(await reserveLookups(store, "GEOCODE", 1, settings.geocodeCapPerMonth, startedAt))) {
      capReached = true;
      break;
    }
    let position;
    try {
      position = await deps.provider.geocode(addressForLookup(property));
    } catch (error) {
      failure = error;
      break;
    }
    const unchanged = {
      id: property.id,
      addressLine1: property.addressLine1,
      addressLine2: property.addressLine2,
      suburb: property.suburb,
      city: property.city,
      postalCode: property.postalCode,
    };
    if (position) {
      // Only if the status is still what it was when the lookup began, so a pin placed by hand meanwhile stays.
      // The position time is read now, at the write. It is left alone when the service gives back the position
      // the property already has: a new time would make every saved travel time of this property stale, and
      // paid for again, although nothing moved.
      // The database hands a position back with about 15 significant digits, so "the same" allows for that
      // rounding (1e-9 of a degree is about a tenth of a millimetre).
      const samePlace =
        property.latitude !== null &&
        property.longitude !== null &&
        Math.abs(property.latitude - position.lat) < SAME_POSITION_DEGREES &&
        Math.abs(property.longitude - position.lng) < SAME_POSITION_DEGREES;
      const { count } = await store.property.updateMany({
        where: { ...unchanged, locationStatus: property.locationStatus },
        data: samePlace
          ? { locationStatus: "FOUND" }
          : {
              latitude: position.lat,
              longitude: position.lng,
              locationStatus: "FOUND",
              locatedAt: readClock(deps.now),
            },
      });
      found += count;
    } else if (LOOKUP_STATUSES.includes(property.locationStatus)) {
      const { count } = await store.property.updateMany({
        where: { ...unchanged, locationStatus: property.locationStatus },
        data: {
          latitude: null,
          longitude: null,
          locationStatus: "NOT_FOUND",
          locatedAt: readClock(deps.now),
        },
      });
      notFound += count;
    } else {
      // Asked for one property that already has a position: it is kept, but the person is told the service
      // could not confirm the address.
      notFound += 1;
    }
  }

  // Only properties with no position yet. Retrying not-found places is a separate press that rotates through
  // them, oldest attempt first; it has no "left to do" count, so a sweep can finish.
  const remaining = await store.property.count({
    where: { ...ACTIVE_PLACE, locationStatus: "NONE" },
  });
  if (found + notFound > 0) {
    await logJobEvent(store, actor, "route.locations_found", "property", opts.propertyId ?? "all", {
      found,
      notFound,
      capReached,
    });
  }
  if (failure) throw failure;
  return { found, notFound, remaining, capReached };
}

/** Owner or manager: a position typed as "latitude, longitude" or taken from a full Google Maps link. */
export async function setManualLocation(
  store: Pick<Db, "property" | "auditLog">,
  actor: Actor,
  propertyId: string,
  text: string,
  now?: Clock,
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const position = parseCoordinates(text);
  if (!position) throw new DomainError(MAPS_MESSAGES.coordinates);
  const { count } = await store.property.updateMany({
    where: { ...ACTIVE_PLACE, id: propertyId },
    data: {
      latitude: position.lat,
      longitude: position.lng,
      locationStatus: "MANUAL",
      locatedAt: readClock(now),
    },
  });
  if (count === 0) throw new DomainError(JOB_MESSAGES.propertyNotFound);
  await logJobEvent(store, actor, "route.location_set", "property", propertyId, { how: "by hand" });
}
