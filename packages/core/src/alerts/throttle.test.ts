import { describe, expect, it } from "vitest";
import { ALERT_WINDOW_MS, MAX_ALERTS_PER_WINDOW, createThrottle } from "./throttle";

const HOUR = ALERT_WINDOW_MS;

describe("createThrottle", () => {
  it("allows the first alert for a key and refuses the same key within the hour", () => {
    const t = createThrottle();
    expect(t.allow("a", 0)).toBe(true);
    expect(t.allow("a", 1)).toBe(false);
    expect(t.allow("a", HOUR - 1)).toBe(false);
  });

  it("allows the same key again once the hour has passed", () => {
    const t = createThrottle();
    expect(t.allow("a", 0)).toBe(true);
    expect(t.allow("a", HOUR)).toBe(true);
  });

  it("allows at most 5 different alerts an hour, then frees a slot as each one ages out", () => {
    expect(MAX_ALERTS_PER_WINDOW).toBe(5);
    const t = createThrottle();
    for (let i = 0; i < 5; i++) expect(t.allow(`k${i}`, i * 1000)).toBe(true);
    expect(t.allow("k5", 10_000)).toBe(false);
    expect(t.allow("k6", HOUR - 1)).toBe(false);
    // The first one (sent at 0) is now an hour old: one slot is free.
    expect(t.allow("k7", HOUR)).toBe(true);
    expect(t.allow("k8", HOUR)).toBe(false);
  });

  it("does not use up a slot for a refused alert", () => {
    const t = createThrottle({ max: 2 });
    expect(t.allow("a", 0)).toBe(true);
    expect(t.allow("a", 1)).toBe(false);
    expect(t.allow("a", 2)).toBe(false);
    expect(t.allow("b", 3)).toBe(true);
  });
});
