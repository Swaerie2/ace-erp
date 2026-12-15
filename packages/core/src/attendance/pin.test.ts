import { describe, expect, it } from "vitest";
import { MAX_PIN_FAILURES, PIN_LOCK_MINUTES } from "./config";
import { hashPin, lockUntil, pinGate, verifyPin } from "./pin";

const NOW = new Date("2099-03-02T05:00:00Z");
const open = { pinHash: "aa", pinSalt: "bb", pinFailures: 0, pinLockedUntil: null };

describe("hashPin and verifyPin", () => {
  it("accepts the right PIN and refuses another", () => {
    const { hash, salt } = hashPin("2468");
    expect(verifyPin("2468", hash, salt)).toBe(true);
    expect(verifyPin("2469", hash, salt)).toBe(false);
  });
  it("uses a new salt every time and never stores the PIN", () => {
    const a = hashPin("2468");
    const b = hashPin("2468");
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(a.hash).not.toContain("2468");
  });
  it("refuses a malformed stored hash instead of throwing", () => {
    expect(verifyPin("2468", "zz", "zz")).toBe(false);
  });
});

describe("pinGate", () => {
  it("says no-pin without a hash", () => {
    expect(pinGate({ ...open, pinHash: null, pinSalt: null }, NOW)).toBe("no-pin");
  });
  it("says locked while the lock lasts and open exactly when it ends", () => {
    const until = new Date(NOW.getTime() + 1000);
    expect(pinGate({ ...open, pinLockedUntil: until }, NOW)).toBe("locked");
    expect(pinGate({ ...open, pinLockedUntil: until }, until)).toBe("open");
  });
  it("is open for a worker with a PIN and no lock", () => {
    expect(pinGate(open, NOW)).toBe("open");
  });
});

describe("lockUntil", () => {
  it("locks for the set minutes", () => {
    expect(lockUntil(NOW).getTime() - NOW.getTime()).toBe(PIN_LOCK_MINUTES * 60_000);
    expect(MAX_PIN_FAILURES).toBe(5);
  });
});
