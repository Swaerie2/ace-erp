// Reading the portal's request for a report photo: the shared secret from `Authorization: Bearer <secret>`
// and the size from `?size=`. Pure, so it can be tested on its own. Nothing here is ever logged.

import type { PhotoSize } from "@ace/core";

/** Longer than any secret the portal sends; anything longer is not looked at. */
const MAX_SECRET_LENGTH = 1024;
/** "Bearer", one or more spaces, then the secret: visible ASCII with no spaces. */
const BEARER = /^Bearer +([\x21-\x7e]+)$/i;

/**
 * The secret from an Authorization header, or "" when the header is missing, is not `Bearer <value>`, or is
 * too long. Core matches "" against nothing, so a missing secret is refused exactly like a wrong one.
 */
export function bearerSecret(header: string | null): string {
  // A header far longer than "Bearer " plus the longest secret is not even matched.
  if (header === null || header.length > 2 * MAX_SECRET_LENGTH) return "";
  const value = BEARER.exec(header.trim())?.[1] ?? "";
  return value.length > MAX_SECRET_LENGTH ? "" : value;
}

/**
 * The size asked for: exactly "small" or "full". Anything else (missing, empty, another word or a different
 * case) is null, and the route answers 400: the portal always names the size.
 */
export function mediaSize(param: string | null): PhotoSize | null {
  return param === "small" || param === "full" ? param : null;
}
