import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "./with-timeout";

describe("withTimeout", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("gives the promise's answer when it comes in time, and clears the timer", async () => {
    const answer = withTimeout(Promise.resolve("here"), 12_000, "late");
    await expect(answer).resolves.toBe("here");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives the fallback when the promise never settles", async () => {
    const answer = withTimeout(new Promise<string>(() => undefined), 12_000, "late");
    await vi.advanceTimersByTimeAsync(12_000);
    await expect(answer).resolves.toBe("late");
  });

  it("gives the fallback when the promise fails", async () => {
    await expect(withTimeout(Promise.reject(new Error("ZZ E2E no")), 12_000, "late")).resolves.toBe(
      "late",
    );
  });
});
