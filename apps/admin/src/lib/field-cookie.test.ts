import { describe, expect, it } from "vitest";
import {
  clearedFieldCookieOptions,
  FIELD_COOKIE_DEVELOPMENT,
  FIELD_COOKIE_PRODUCTION,
  fieldCookieName,
  fieldCookieOptions,
} from "./field-cookie";

const MIDNIGHT = new Date("2026-12-07T22:00:00Z");

describe("field cookie", () => {
  it("uses the __Host- name in production and the plain name otherwise", () => {
    expect(fieldCookieName(true)).toBe("__Host-ace-field");
    expect(fieldCookieName(false)).toBe("ace-field");
    expect(FIELD_COOKIE_PRODUCTION).toBe("__Host-ace-field");
    expect(FIELD_COOKIE_DEVELOPMENT).toBe("ace-field");
  });

  it("is http-only, lax, for the whole app, secure in production and ends with the hand-over", () => {
    expect(fieldCookieOptions(MIDNIGHT, true)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      expires: MIDNIGHT,
    });
    expect(fieldCookieOptions(MIDNIGHT, false)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      expires: MIDNIGHT,
    });
  });

  it("never sets a domain, so the __Host- rules hold", () => {
    expect(fieldCookieOptions(MIDNIGHT, true)).not.toHaveProperty("domain");
  });

  it("clears with the same flags and a date in the past", () => {
    const cleared = clearedFieldCookieOptions(true);
    expect(cleared.expires.getTime()).toBe(0);
    expect(cleared).toMatchObject({ httpOnly: true, sameSite: "lax", secure: true, path: "/" });
  });
});
