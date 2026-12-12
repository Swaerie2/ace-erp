// The map service: positions for addresses and travel times between places. Server only.
// The Google key is read from the server's environment and never appears in a message or a log.

import { createHash } from "node:crypto";
import { DomainError } from "../customers/access";
import { haversineMeters, type Coord } from "./geo";

export type MapsMode = "DRIVE" | "WALK";
/** One answer of a matrix request: `from` and `to` are positions in the lists that were sent. */
export type MatrixCell = { from: number; to: number; seconds: number; meters: number };

export interface MapsProvider {
  /** The position of an address, or null when it cannot be found with confidence. */
  geocode(address: string): Promise<Coord | null>;
  /** Travel times for every origin and destination pair (at most 25 of each per call). */
  matrix(
    origins: readonly Coord[],
    destinations: readonly Coord[],
    mode: MapsMode,
  ): Promise<MatrixCell[]>;
}

export const MAPS_MESSAGES = {
  notConfigured: "Map lookups are not set up yet. Ask the owner to add the Google Maps key.",
  failed: "The map service could not be reached. Try again later.",
  cap: "This month's map lookup limit has been reached. The owner can raise it in Route settings.",
  coordinates:
    "Enter the latitude and longitude, like -26.2041, 28.0473, or paste a full Google Maps link (not a short link).",
} as const;

export type MapsErrorCode = "NOT_CONFIGURED" | "FAILED" | "CAP";

/** A map lookup that could not be done. The message is safe to show. */
export class MapsError extends DomainError {
  constructor(
    readonly code: MapsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MapsError";
  }
}

/** Google's limit is 625 pairs a request; 25 by 25 stays inside it. */
export const MAX_MATRIX_SIDE = 25;

// --- the fake, for development and tests: made-up positions and times, no network ---------------

export function fakeMapsProvider(): MapsProvider {
  return {
    async geocode(address) {
      if (/not\s?found/i.test(address)) return null;
      const hash = createHash("sha256").update(address.trim().toLowerCase()).digest();
      return {
        lat: -26.3 + (hash.readUInt16BE(0) / 65535) * 0.2,
        lng: 28.1 + (hash.readUInt16BE(2) / 65535) * 0.2,
      };
    },
    async matrix(origins, destinations, mode) {
      const cells: MatrixCell[] = [];
      origins.forEach((origin, from) => {
        destinations.forEach((destination, to) => {
          const straight = haversineMeters(origin, destination);
          const meters = Math.round(straight * (mode === "DRIVE" ? 1.3 : 1.2));
          const metersPerSecond = mode === "DRIVE" ? 40_000 / 3600 : 5000 / 3600;
          cells.push({ from, to, meters, seconds: Math.round(meters / metersPerSecond) });
        });
      });
      return cells;
    },
  };
}

// --- Google ---------------------------------------------------------------------------------------

const GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json";
const MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
const TIMEOUT_MS = 15_000;

type GeocodeBody = {
  status?: string;
  results?: {
    partial_match?: boolean;
    geometry?: { location?: { lat?: number; lng?: number }; location_type?: string };
  }[];
};

type MatrixElement = {
  originIndex?: number;
  destinationIndex?: number;
  duration?: string;
  distanceMeters?: number;
  condition?: string;
};

export function googleMapsProvider(apiKey: string, fetchImpl: typeof fetch = fetch): MapsProvider {
  const failed = () => new MapsError("FAILED", MAPS_MESSAGES.failed);

  /** One call. Whatever goes wrong becomes the same plain error: nothing from the request or answer leaks. */
  async function call(url: string, init?: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw failed();
    }
    if (!response.ok) throw failed();
    try {
      return await response.json();
    } catch {
      throw failed();
    }
  }

  return {
    async geocode(address) {
      const query = new URLSearchParams({
        address,
        components: "country:ZA",
        region: "za",
        key: apiKey,
      });
      const body = (await call(`${GEOCODE_URL}?${query.toString()}`)) as GeocodeBody;
      if (body.status === "ZERO_RESULTS") return null;
      const first = body.results?.[0];
      if (body.status !== "OK" || !first) throw failed();
      // A partial or approximate match is a street or suburb guess, not the property: staff place it by hand.
      if (first.partial_match === true || first.geometry?.location_type === "APPROXIMATE") {
        return null;
      }
      const lat = first.geometry?.location?.lat;
      const lng = first.geometry?.location?.lng;
      if (typeof lat !== "number" || typeof lng !== "number") throw failed();
      return { lat, lng };
    },

    async matrix(origins, destinations, mode) {
      if (origins.length === 0 || destinations.length === 0) return [];
      if (origins.length > MAX_MATRIX_SIDE || destinations.length > MAX_MATRIX_SIDE) {
        throw new Error(`A map request takes at most ${MAX_MATRIX_SIDE} places on each side.`);
      }
      const waypoint = (c: Coord) => ({
        waypoint: { location: { latLng: { latitude: c.lat, longitude: c.lng } } },
      });
      const body = await call(MATRIX_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "originIndex,destinationIndex,duration,distanceMeters,condition",
        },
        body: JSON.stringify({
          origins: origins.map(waypoint),
          destinations: destinations.map(waypoint),
          travelMode: mode,
          ...(mode === "DRIVE" ? { routingPreference: "TRAFFIC_UNAWARE" } : {}),
        }),
      });
      if (!Array.isArray(body)) throw failed();
      const cells: MatrixCell[] = [];
      for (const element of body as MatrixElement[]) {
        if (element.condition !== "ROUTE_EXISTS") continue;
        const seconds = /^(\d+(?:\.\d+)?)s$/.exec(element.duration ?? "");
        if (!seconds) continue;
        // Google leaves out numbers that are zero, so a missing index means 0.
        cells.push({
          from: element.originIndex ?? 0,
          to: element.destinationIndex ?? 0,
          seconds: Math.round(Number(seconds[1])),
          meters: Math.round(element.distanceMeters ?? 0),
        });
      }
      return cells;
    },
  };
}

/**
 * The service to use. `MAPS_PROVIDER=fake` picks the fake outside production only. Otherwise the Google key
 * must be set; a missing key gives a plain "not set up" error that names no value.
 */
export function getMapsProvider(env: NodeJS.ProcessEnv = process.env): MapsProvider {
  if (env.MAPS_PROVIDER === "fake" && env.NODE_ENV !== "production") return fakeMapsProvider();
  const key = env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new MapsError("NOT_CONFIGURED", MAPS_MESSAGES.notConfigured);
  return googleMapsProvider(key);
}
