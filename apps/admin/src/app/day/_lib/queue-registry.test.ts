import { describe, expect, it } from "vitest";
import { QueueRegistry } from "./queue-registry";
import type { QueueDeps, SendResult } from "./upload-queue";

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/** Sends that stay open until released, so photos can be caught on their way. */
function registry() {
  const pending: ((r: SendResult) => void)[] = [];
  const made: string[] = [];
  let n = 0;
  const reg = new QueueRegistry((visitId): QueueDeps => {
    made.push(visitId);
    return {
      newId: () => `${visitId}-photo-${(n += 1)}`,
      shrink: async (file) => ({ full: file, thumb: file }),
      send: () => new Promise<SendResult>((resolve) => pending.push(resolve)),
      removeRemote: async () => undefined,
      makeUrl: () => "blob:preview",
      revokeUrl: () => undefined,
      setTimer: () => 0,
      clearTimer: () => undefined,
    };
  });
  return { reg, pending, made };
}

const file = () => new Blob([new Uint8Array([1])]);

describe("QueueRegistry", () => {
  it("keeps one queue per job, so a job opened again finds its photos still on their way", async () => {
    const { reg, made } = registry();
    const first = reg.queueFor("visit-a");
    first.add(file(), { phase: "BEFORE", unitId: null });
    await flush();
    const again = reg.queueFor("visit-a");
    expect(again).toBe(first);
    expect(again.getSnapshot()).toHaveLength(1);
    expect(reg.queueFor("visit-b")).not.toBe(first);
    expect(made).toEqual(["visit-a", "visit-b"]);
  });

  it("counts waiting photos per job and in total, and tells listeners", async () => {
    const { reg, pending } = registry();
    let told = 0;
    reg.subscribe(() => {
      told += 1;
    });
    reg.queueFor("visit-a").add(file(), { phase: "BEFORE", unitId: null });
    reg.queueFor("visit-b").add(file(), { phase: "AFTER", unitId: null });
    await flush();
    expect(reg.waitingFor("visit-a")).toBe(1);
    expect(reg.waitingFor("visit-c")).toBe(0);
    expect(reg.waitingTotal()).toBe(2);
    expect(told).toBeGreaterThan(0);
    for (const release of pending.splice(0)) release({ kind: "stored" });
    await flush();
    expect(reg.waitingTotal()).toBe(0);
  });
});
