import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { PIN_LOCK_MINUTES } from "./config";

const KEY_BYTES = 32;

export type PinState = {
  pinHash: string | null;
  pinSalt: string | null;
  pinFailures: number;
  pinLockedUntil: Date | null;
};

export type PinGate = "no-pin" | "locked" | "open";

/** A salted scrypt hash of the PIN, both as hex. The PIN itself is never kept. */
export function hashPin(pin: string): { hash: string; salt: string } {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, KEY_BYTES);
  return { hash: hash.toString("hex"), salt: salt.toString("hex") };
}

/** True when the PIN matches. A stored value that is not valid hex of the right length is simply false. */
export function verifyPin(pin: string, hashHex: string, saltHex: string): boolean {
  const hexOnly = /^[0-9a-f]+$/;
  if (!hexOnly.test(hashHex) || !hexOnly.test(saltHex) || hashHex.length !== KEY_BYTES * 2)
    return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), KEY_BYTES);
  return timingSafeEqual(expected, actual);
}

/** Whether a PIN may be tried now: no PIN set, locked (until the lock time has passed), or open. */
export function pinGate(state: PinState, now: Date): PinGate {
  if (state.pinHash === null || state.pinSalt === null) return "no-pin";
  if (state.pinLockedUntil !== null && state.pinLockedUntil.getTime() > now.getTime())
    return "locked";
  return "open";
}

export function lockUntil(now: Date): Date {
  return new Date(now.getTime() + PIN_LOCK_MINUTES * 60_000);
}
