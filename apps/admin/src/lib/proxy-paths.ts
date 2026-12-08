// Which addresses the proxy lets through without a staff sign-in. Pure, so it can be tested on its own.
//
// These pages and routes check who is asking themselves, on every request: the day screens and their photo
// routes (a handed-over phone has no staff sign-in, only its field cookie) and the report media route (the
// portal's shared secret). Letting them through only skips the redirect to /login; it never grants access.

/** One plain path segment: letters, digits, hyphen and underscore. No dots, no encoded characters. */
const PLAIN_SEGMENT = /^[A-Za-z0-9_-]+$/;

/** Longer than any real address in these areas (the longest is /api/day/visits/<uuid>/photos). */
const MAX_PATH_LENGTH = 200;

/**
 * True for `/day`, `/day/...`, `/api/day/...` and `/api/report-media/...`, written plainly. Anything with an
 * empty, dotted or encoded segment, a backslash or a look-alike prefix (`/dayx`, `/api/dayz`) is false, so
 * it gets the normal sign-in redirect.
 */
export function isSelfCheckedPath(pathname: string): boolean {
  if (pathname.length === 0 || pathname.length > MAX_PATH_LENGTH) return false;
  if (!pathname.startsWith("/")) return false;
  const segments = pathname.slice(1).split("/");
  if (!segments.every((segment) => PLAIN_SEGMENT.test(segment))) return false;
  const [top, second] = segments;
  if (top === "day") return true;
  return top === "api" && (second === "day" || second === "report-media") && segments.length >= 3;
}
