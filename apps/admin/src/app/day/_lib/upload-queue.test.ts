import { describe, expect, it } from "vitest";
import {
  AUTO_RETRY_DELAYS_MS,
  UploadQueue,
  type QueueDeps,
  type SendResult,
  type Shrunk,
} from "./upload-queue";

// Fake phone: ids in order, instant shrinking, timers run by hand, sends answered from a script.

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

function harness(answers: SendResult[]) {
  let n = 0;
  const sends: { id: string; phase: string; unitId: string | null }[] = [];
  const removed: string[] = [];
  const timers: { run: () => void; ms: number; cleared: boolean }[] = [];
  const revoked: string[] = [];
  let stored = 0;
  const deps: QueueDeps = {
    newId: () => `photo-${(n += 1)}`,
    shrink: async (file): Promise<Shrunk> => ({ full: file, thumb: file }),
    send: async (photo) => {
      sends.push({ id: photo.id, phase: photo.phase, unitId: photo.unitId });
      return answers.shift() ?? { kind: "stored" };
    },
    removeRemote: async (id) => {
      removed.push(id);
    },
    makeUrl: () => "blob:preview",
    revokeUrl: (url) => revoked.push(url),
    setTimer: (run, ms) => {
      const timer = { run, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => {
      (timer as { cleared: boolean }).cleared = true;
    },
    onStored: () => {
      stored += 1;
    },
  };
  const queue = new UploadQueue(deps);
  const runTimers = async () => {
    const due = timers.splice(0).filter((t) => !t.cleared);
    for (const t of due) t.run();
    await flush();
  };
  return { deps, queue, sends, removed, timers, revoked, runTimers, stored: () => stored };
}

const file = () => new Blob([new Uint8Array([1, 2, 3])]);
const transient: SendResult = {
  kind: "transient",
  error: "The photo could not be saved. Try again.",
};

describe("UploadQueue", () => {
  it("shrinks and sends a photo with its tag, then marks it stored", async () => {
    const h = harness([{ kind: "stored" }]);
    const id = h.queue.add(file(), { phase: "BEFORE", unitId: "unit-1" });
    await flush();
    expect(h.sends).toEqual([{ id, phase: "BEFORE", unitId: "unit-1" }]);
    expect(h.queue.getSnapshot()[0]?.status).toBe("stored");
    expect(h.queue.waitingCount()).toBe(0);
    expect(h.stored()).toBe(1);
  });

  it("keeps the same photo id across automatic retries, then waits for Retry", async () => {
    const h = harness([transient, transient, transient, transient, { kind: "stored" }]);
    const id = h.queue.add(file(), { phase: "AFTER", unitId: null });
    await flush();
    for (let i = 0; i < AUTO_RETRY_DELAYS_MS.length; i += 1) {
      expect(h.queue.getSnapshot()[0]?.status).toBe("retrying");
      expect(h.timers[0]?.ms).toBe(AUTO_RETRY_DELAYS_MS[i]);
      await h.runTimers();
    }
    expect(h.sends).toHaveLength(4);
    expect(new Set(h.sends.map((s) => s.id))).toEqual(new Set([id]));
    const failed = h.queue.getSnapshot()[0];
    expect(failed?.status).toBe("failed");
    expect(failed?.canRetry).toBe(true);
    expect(h.queue.waitingCount()).toBe(1);

    h.queue.retry(id);
    await flush();
    expect(h.sends).toHaveLength(5);
    expect(h.sends[4]?.id).toBe(id);
    expect(h.queue.getSnapshot()[0]?.status).toBe("stored");
  });

  it("never sends a removed photo again, and it no longer holds up completion", async () => {
    const h = harness([{ kind: "removed", error: "That photo has been removed." }]);
    const id = h.queue.add(file(), { phase: "BEFORE", unitId: null });
    await flush();
    const item = h.queue.getSnapshot()[0];
    expect(item?.status).toBe("removed");
    expect(item?.canRetry).toBe(false);
    h.queue.retry(id);
    await h.runTimers();
    expect(h.sends).toHaveLength(1);
    expect(h.queue.waitingCount()).toBe(0);
    await h.queue.discard(id);
    expect(h.removed).toEqual([]);
    expect(h.queue.getSnapshot()).toEqual([]);
  });

  it("offers no Retry when the photo must be taken again; a new photo gets a new id", async () => {
    const h = harness([
      { kind: "retake", error: "That photo could not be saved. Take it again." },
      { kind: "stored" },
    ]);
    const first = h.queue.add(file(), { phase: "BEFORE", unitId: null });
    await flush();
    expect(h.queue.getSnapshot()[0]).toMatchObject({ status: "failed", canRetry: false });
    h.queue.retry(first);
    await flush();
    expect(h.sends).toHaveLength(1);
    const second = h.queue.add(file(), { phase: "BEFORE", unitId: null });
    await flush();
    expect(second).not.toBe(first);
    expect(h.sends[1]?.id).toBe(second);
  });

  it("stops with the sign-in words, no Retry, when the hand-over has ended", async () => {
    const h = harness([
      { kind: "ended", error: "The hand-over has ended. A manager needs to sign in." },
    ]);
    const id = h.queue.add(file(), { phase: "BEFORE", unitId: null });
    await flush();
    expect(h.queue.getSnapshot()[0]).toMatchObject({
      status: "failed",
      canRetry: false,
      ended: true,
      error: "The hand-over has ended. A manager needs to sign in.",
    });
    h.queue.retry(id);
    await h.runTimers();
    expect(h.sends).toHaveLength(1);
    expect(h.queue.waitingCount()).toBe(1);
  });

  it("does not retry a refusal on its own, but allows Retry", async () => {
    const h = harness([{ kind: "refused", error: "A unit can have at most 4 photos." }]);
    h.queue.add(file(), { phase: "BEFORE", unitId: "unit-1" });
    await flush();
    await h.runTimers();
    expect(h.sends).toHaveLength(1);
    expect(h.queue.getSnapshot()[0]).toMatchObject({
      status: "failed",
      canRetry: true,
      error: "A unit can have at most 4 photos.",
    });
  });

  it("sends one photo at a time, in order", async () => {
    let release: (r: SendResult) => void = () => undefined;
    const h = harness([]);
    const order: string[] = [];
    const queue = new UploadQueue({
      ...h.deps,
      send: (photo) => {
        order.push(photo.id);
        return new Promise<SendResult>((resolve) => {
          release = resolve;
        });
      },
    });
    const a = queue.add(file(), { phase: "BEFORE", unitId: null });
    const b = queue.add(file(), { phase: "AFTER", unitId: null });
    await flush();
    expect(order).toEqual([a]);
    release({ kind: "stored" });
    await flush();
    expect(order).toEqual([a, b]);
  });

  it("removes a discarded photo on the server when a send had started", async () => {
    const h = harness([transient]);
    const id = h.queue.add(file(), { phase: "BEFORE", unitId: null });
    await flush();
    await h.queue.discard(id);
    expect(h.removed).toEqual([id]);
    expect(h.timers.every((t) => t.cleared)).toBe(true);
    expect(h.queue.getSnapshot()).toEqual([]);
    expect(h.revoked).toEqual(["blob:preview"]);
  });

  it("shows a photo that cannot be read, without Retry", async () => {
    const h = harness([]);
    const queue = new UploadQueue({
      ...h.deps,
      shrink: async () => {
        throw new Error("That photo is too large.");
      },
    });
    queue.add(file(), { phase: "BEFORE", unitId: null });
    await flush();
    expect(queue.getSnapshot()[0]).toMatchObject({
      status: "failed",
      canRetry: false,
      error: "That photo is too large.",
    });
    expect(queue.waitingCount()).toBe(1);
  });

  it("drops stored photos once the job lists them", async () => {
    const h = harness([{ kind: "stored" }]);
    const id = h.queue.add(file(), { phase: "BEFORE", unitId: null });
    await flush();
    h.queue.settle(new Set(["someone-else"]));
    expect(h.queue.getSnapshot()).toHaveLength(1);
    h.queue.settle(new Set([id]));
    expect(h.queue.getSnapshot()).toHaveLength(0);
  });
});
