// The cookie a handed-over phone keeps its field session in. Pure (no Next.js imports), so it can be tested
// on its own; lib/job-actor.ts reads and writes it. The value is the hand-over token: it is never logged,
// shown or put in an address.

/** `__Host-` makes the browser insist on Secure, path "/" and no Domain, so no other site can set it. */
export const FIELD_COOKIE_PRODUCTION = "__Host-ace-field";
/** Plain http on localhost cannot hold a `__Host-` cookie. */
export const FIELD_COOKIE_DEVELOPMENT = "ace-field";

const isProduction = () => process.env.NODE_ENV === "production";

export function fieldCookieName(production: boolean = isProduction()): string {
  return production ? FIELD_COOKIE_PRODUCTION : FIELD_COOKIE_DEVELOPMENT;
}

export type FieldCookieOptions = {
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  path: "/";
  expires: Date;
};

/**
 * Not readable by the page's scripts, sent on top-level visits from elsewhere (lax) but not on other sites'
 * requests, https only in production, for the whole app, and gone when the hand-over expires (midnight).
 */
export function fieldCookieOptions(
  expiresAt: Date,
  production: boolean = isProduction(),
): FieldCookieOptions {
  return { httpOnly: true, sameSite: "lax", secure: production, path: "/", expires: expiresAt };
}

/** Options that remove the cookie: the same name, path and flags, already expired. */
export function clearedFieldCookieOptions(
  production: boolean = isProduction(),
): FieldCookieOptions {
  return fieldCookieOptions(new Date(0), production);
}
