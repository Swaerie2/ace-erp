// The phone's photo upload queue: each photo is shrunk, then sent one at a time, retried a few times on its
// own when the signal drops, and kept with a Retry button after that. It keeps going when the screen moves
// to another page of the app, so a photo on its way is not lost. No React here: the screen reads it
// through useSyncExternalStore (photo-queue.tsx), and the tests drive it with fake senders and timers.
//
// Rules from the server (core's photo words):
// - A photo keeps its id across every retry, so a retried upload finds its own row on the server.
// - "That photo has been removed." is final: the photo is never sent again or put back.
// - "That photo could not be saved. Take it again." means the id cannot be used: no Retry; taking the photo
//   again makes a new photo with a new id.

import type { PhotoPhaseValue } from "@ace/core/jobs-client";

export type QueueStatus =
  "preparing" | "waiting" | "uploading" | "retrying" | "failed" | "stored" | "removed";

export type QueueItem = {
  id: string;
  phase: PhotoPhaseValue;
  unitId: string | null;
  /** A local address of the small picture, for the thumbnail; null until it is ready. */
  previewUrl: string | null;
  status: QueueStatus;
  /** Failed sends of this photo since it was added or last retried by hand. */
  attempts: number;
  error: string | null;
  /** False when only taking the photo again can help. */
  canRetry: boolean;
  /** The hand-over ended (or the sign-in ran out) while it was being sent: only a manager sign-in helps. */
  ended: boolean;
};

export type SendResult =
  | { kind: "stored" }
  /** Final: the photo was removed on the server meanwhile. */
  | { kind: "removed"; error: string }
  /** Final for this id: the photo must be taken again. */
  | { kind: "retake"; error: string }
  /** Nobody is signed in any more (the hand-over ended): no Retry; a manager must sign in. */
  | { kind: "ended"; error: string }
  /** Refused (no access, a limit, a closed job): shown, and only a Retry by hand sends it again. */
  | { kind: "refused"; error: string }
  /** No answer or a server problem: tried again on its own a few times. */
  | { kind: "transient"; error: string }
  /** Stopped because the photo was taken off the queue. */
  | { kind: "aborted" };

export type Shrunk = { full: Blob; thumb: Blob };

export type QueueDeps = {
  newId: () => string;
  shrink: (file: Blob) => Promise<Shrunk>;
  send: (
    photo: { id: string; phase: PhotoPhaseValue; unitId: string | null } & Shrunk,
    signal: AbortSignal,
  ) => Promise<SendResult>;
  /** Removes the photo on the server, in case a send reached it before it was taken off the queue. */
  removeRemote: (photoId: string) => Promise<void>;
  makeUrl: (blob: Blob) => string;
  revokeUrl: (url: string) => void;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  /** Called after a photo is stored, so the screen can read the job again. */
  onStored?: () => void;
};

/** Automatic tries after the first failed send, and the wait before each. */
export const AUTO_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 10_000];

const WAITING: readonly QueueStatus[] = ["preparing", "waiting", "uploading", "retrying", "failed"];

/** True while the photo still holds up completing the job (it is not stored, and not removed). */
export const isWaiting = (item: QueueItem): boolean => WAITING.includes(item.status);

export const QUEUE_WORDS = {
  unreadable: "That photo could not be read. Take it again.",
} as const;

export class UploadQueue {
  private items: readonly QueueItem[] = [];
  private readonly files = new Map<string, Shrunk>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly timers = new Map<string, unknown>();
  /** Photos that may have reached the server (a send was started). */
  private readonly sent = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: QueueDeps) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The items as they are now; a new array after every change. */
  getSnapshot = (): readonly QueueItem[] => this.items;

  /** How many photos still hold up completing the job. */
  waitingCount(): number {
    return this.items.filter(isWaiting).length;
  }

  /** Adds a photo from the camera: shrinks it, then sends it. Returns the new photo's id. */
  add(file: Blob, tag: { phase: PhotoPhaseValue; unitId: string | null }): string {
    const id = this.deps.newId();
    this.update(id, null, {
      id,
      phase: tag.phase,
      unitId: tag.unitId,
      previewUrl: null,
      status: "preparing",
      attempts: 0,
      error: null,
      canRetry: false,
      ended: false,
    });
    void this.prepare(id, file);
    return id;
  }

  /** Sends a failed photo again, with the same id, and allows the automatic tries again. */
  retry(id: string): void {
    const item = this.find(id);
    if (!item || item.status !== "failed" || !item.canRetry || !this.files.has(id)) return;
    this.patch(id, { status: "waiting", attempts: 0, error: null });
    this.pump();
  }

  /**
   * Takes a photo off the queue (and off the phone). If a send had started, the photo is also removed on
   * the server, so it cannot turn up later.
   */
  async discard(id: string): Promise<void> {
    const item = this.find(id);
    if (!item) return;
    this.controllers.get(id)?.abort();
    this.controllers.delete(id);
    const timer = this.timers.get(id);
    if (timer !== undefined) this.deps.clearTimer(timer);
    this.timers.delete(id);
    this.drop(id);
    const reachedServer = this.sent.has(id) && item.status !== "removed";
    this.sent.delete(id);
    this.pump();
    if (reachedServer) {
      try {
        await this.deps.removeRemote(id);
      } catch {
        // The photo then shows on the job, where it can be removed like any other.
      }
    }
  }

  /** Drops stored photos the job now shows itself (the server list has them). */
  settle(serverIds: ReadonlySet<string>): void {
    const done = this.items.filter((i) => i.status === "stored" && serverIds.has(i.id));
    for (const item of done) this.drop(item.id);
  }

  // --- inside ---------------------------------------------------------------------------------------

  private find(id: string): QueueItem | undefined {
    return this.items.find((i) => i.id === id);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private update(id: string, current: QueueItem | null, next: QueueItem): void {
    this.items = current ? this.items.map((i) => (i.id === id ? next : i)) : [...this.items, next];
    this.emit();
  }

  private patch(id: string, change: Partial<QueueItem>): void {
    const current = this.find(id);
    if (!current) return;
    this.update(id, current, { ...current, ...change });
  }

  private drop(id: string): void {
    const item = this.find(id);
    if (!item) return;
    if (item.previewUrl) this.deps.revokeUrl(item.previewUrl);
    this.files.delete(id);
    this.items = this.items.filter((i) => i.id !== id);
    this.emit();
  }

  private async prepare(id: string, file: Blob): Promise<void> {
    let shrunk: Shrunk;
    try {
      shrunk = await this.deps.shrink(file);
    } catch (error) {
      const words =
        error instanceof Error && error.message ? error.message : QUEUE_WORDS.unreadable;
      this.patch(id, { status: "failed", error: words, canRetry: false });
      return;
    }
    if (!this.find(id)) return;
    this.files.set(id, shrunk);
    this.patch(id, { status: "waiting", previewUrl: this.deps.makeUrl(shrunk.thumb) });
    this.pump();
  }

  /** Starts the next waiting photo, one at a time. */
  private pump(): void {
    if (this.items.some((i) => i.status === "uploading")) return;
    const next = this.items.find((i) => i.status === "waiting");
    if (next) void this.upload(next);
  }

  private async upload(item: QueueItem): Promise<void> {
    const files = this.files.get(item.id);
    if (!files) {
      this.patch(item.id, { status: "failed", error: QUEUE_WORDS.unreadable, canRetry: false });
      return;
    }
    const controller = new AbortController();
    this.controllers.set(item.id, controller);
    this.sent.add(item.id);
    this.patch(item.id, { status: "uploading", error: null });
    let result: SendResult;
    try {
      result = await this.deps.send(
        { id: item.id, phase: item.phase, unitId: item.unitId, ...files },
        controller.signal,
      );
    } catch {
      result = controller.signal.aborted
        ? { kind: "aborted" }
        : { kind: "transient", error: "The photo could not be sent. Check the signal." };
    }
    this.controllers.delete(item.id);
    if (result.kind === "aborted" || !this.find(item.id)) return;
    this.settleSend(item.id, result);
    this.pump();
  }

  private settleSend(id: string, result: Exclude<SendResult, { kind: "aborted" }>): void {
    const current = this.find(id);
    if (!current) return;
    switch (result.kind) {
      case "stored":
        this.files.delete(id);
        this.patch(id, { status: "stored", error: null });
        this.deps.onStored?.();
        return;
      case "removed":
        // Final: never sent again.
        this.files.delete(id);
        this.sent.delete(id);
        this.patch(id, { status: "removed", error: result.error, canRetry: false });
        return;
      case "retake":
        this.files.delete(id);
        this.patch(id, { status: "failed", error: result.error, canRetry: false });
        return;
      case "ended":
        this.patch(id, { status: "failed", error: result.error, canRetry: false, ended: true });
        return;
      case "refused":
        this.patch(id, { status: "failed", error: result.error, canRetry: true });
        return;
      case "transient": {
        const attempts = current.attempts + 1;
        const delay = AUTO_RETRY_DELAYS_MS[attempts - 1];
        if (delay === undefined) {
          this.patch(id, { status: "failed", attempts, error: result.error, canRetry: true });
          return;
        }
        this.patch(id, { status: "retrying", attempts, error: result.error });
        const timer = this.deps.setTimer(() => {
          this.timers.delete(id);
          if (this.find(id)?.status !== "retrying") return;
          this.patch(id, { status: "waiting" });
          this.pump();
        }, delay);
        this.timers.set(id, timer);
        return;
      }
    }
  }
}
