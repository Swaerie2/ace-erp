"use client";

import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { isWaiting, type QueueItem, type UploadQueue } from "../_lib/upload-queue";
import { useDayQueues } from "../day-queues";

type PhotoQueueValue = { queue: UploadQueue; items: readonly QueueItem[]; waiting: number };

const PhotoQueueContext = createContext<PhotoQueueValue | null>(null);

const EMPTY: readonly QueueItem[] = [];

/**
 * The job's upload queue, shared by the photo section, the not-done form and the completion form (which
 * stays disabled while any photo is still waiting). The queue itself belongs to the day layout, so a job
 * opened again shows the photos still on their way, failed ones with Retry, and keeps Complete disabled.
 */
export function PhotoQueueProvider({
  visitId,
  storedIds,
  children,
}: {
  visitId: string;
  /** The photos the job lists now, so stored ones can leave the queue. */
  storedIds: readonly string[];
  children: ReactNode;
}) {
  const queue = useDayQueues().queueFor(visitId);
  const items = useSyncExternalStore(queue.subscribe, queue.getSnapshot, () => EMPTY);
  const waiting = items.filter(isWaiting).length;

  const storedKey = storedIds.join(",");
  useEffect(() => {
    queue.settle(new Set(storedKey.split(",")));
  }, [queue, storedKey]);

  return (
    <PhotoQueueContext.Provider value={{ queue, items, waiting }}>
      {children}
    </PhotoQueueContext.Provider>
  );
}

export function usePhotoQueue(): PhotoQueueValue {
  const value = useContext(PhotoQueueContext);
  if (!value) throw new Error("The photo queue is missing.");
  return value;
}
