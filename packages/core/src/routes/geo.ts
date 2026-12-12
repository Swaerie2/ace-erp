// Distance, coordinate reading and the walkable rule. Pure.

export type Coord = { lat: number; lng: number };

const EARTH_RADIUS_METERS = 6_371_000;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Straight-line distance over the ground, in metres. */
export function haversineMeters(a: Coord, b: Coord): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

const inRange = (lat: number, lng: number): Coord | null =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng }
    : null;

const NUMBER = "(-?\\d{1,3}(?:\\.\\d+)?)";
/** In the order to try: the place pin, then the view centre, then a query. */
const LINK_PATTERNS = [
  new RegExp(`!3d${NUMBER}!4d${NUMBER}`),
  new RegExp(`@${NUMBER},${NUMBER}`),
  new RegExp(`[?&](?:q|ll|query|destination)=${NUMBER}(?:,|%2C)${NUMBER}`, "i"),
];
const PLAIN_PAIR = new RegExp(`^${NUMBER}\\s*(?:,|;|\\s)\\s*${NUMBER}$`);

/**
 * Reads "-26.2041, 28.0473" or a full Google Maps link that holds the position. A short link
 * (maps.app.goo.gl, goo.gl/maps) cannot be read without asking Google, so it gives null, as does
 * anything that is not a position in range.
 */
export function parseCoordinates(input: string): Coord | null {
  const text = input.trim();
  if (text === "" || text.length > 600) return null;
  if (/^https?:\/\//i.test(text)) {
    for (const pattern of LINK_PATTERNS) {
      const match = pattern.exec(text);
      if (match) return inRange(Number(match[1]), Number(match[2]));
    }
    return null;
  }
  const match = PLAIN_PAIR.exec(text);
  return match ? inRange(Number(match[1]), Number(match[2])) : null;
}

/** A walk is only worth looking up for pairs this many times the limit apart in a straight line. */
export const WALK_PREFILTER_FACTOR = 1.5;

export function needsWalkLookup(straightMeters: number, limitMeters: number): boolean {
  return limitMeters > 0 && straightMeters <= limitMeters * WALK_PREFILTER_FACTOR;
}

/** Staff's override wins; otherwise walkable when the walking distance is within the limit. */
export function isWalkable(input: {
  walkMeters: number | null;
  limitMeters: number;
  override: boolean | null;
}): boolean {
  if (input.override !== null) return input.override;
  return (
    input.walkMeters !== null && input.limitMeters > 0 && input.walkMeters <= input.limitMeters
  );
}

/** A walk along the streets is about 20% longer than the straight line, at 5 km an hour. */
export function walkSecondsEstimate(straightMeters: number): number {
  return Math.round((straightMeters * 1.2) / (5000 / 3600));
}
