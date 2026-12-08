// One upload queue per job, kept for as long as the day screens stay open (the day layout holds this), so
// photos on their way survive moving between the day list and the jobs. No React here; tested on its own.

import { UploadQueue, type QueueDeps } from "./upload-queue";

export class QueueRegistry {
  private readonly queues = new Map<string, UploadQueue>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly depsFor: (visitId: string) => QueueDeps) {}

  /** The job's queue, made the first time it is asked for and the same one every time after. */
  queueFor(visitId: string): UploadQueue {
    const known = this.queues.get(visitId);
    if (known) return known;
    const queue = new UploadQueue(this.depsFor(visitId));
    queue.subscribe(() => this.emit());
    this.queues.set(visitId, queue);
    return queue;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Photos still holding up any job (not stored and not removed). */
  waitingTotal = (): number => {
    let total = 0;
    for (const queue of this.queues.values()) total += queue.waitingCount();
    return total;
  };

  /** Photos still holding up one job. */
  waitingFor(visitId: string): number {
    return this.queues.get(visitId)?.waitingCount() ?? 0;
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
