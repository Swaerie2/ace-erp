"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { removePhotoRemote, sendPhoto } from "../_lib/photo-api";
import { shrinkPhoto } from "../_lib/photo-shrink";
import { isWaiting, UploadQueue, type QueueItem } from "../_lib/upload-queue";

type PhotoQueueValue = { queue: UploadQueue; items: readonly QueueItem[]; waiting: number };

const PhotoQueueContext = createContext<PhotoQueueValue | null>(null);

const EMPTY: readonly QueueItem[] = [];

/**
 * One upload queue for the job screen, shared by the photo section, the not-done form and the completion
 * form (which stays disabled while any photo is still waiting). Warns before leaving the page while photos
 * are waiting, and reads the job again after each photo is stored.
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
  const router = useRouter();
  const [queue] = useState(
    () =>
      new UploadQueue({
        newId: () => crypto.randomUUID(),
        shrink: shrinkPhoto,
        send: (photo, signal) => sendPhoto(visitId, photo, signal),
        removeRemote: async (photoId) => {
          await removePhotoRemote(visitId, photoId);
        },
        makeUrl: (blob) => URL.createObjectURL(blob),
        revokeUrl: (url) => URL.revokeObjectURL(url),
        setTimer: (run, ms) => window.setTimeout(run, ms),
        clearTimer: (timer) => window.clearTimeout(timer as number),
        // The router object stays the same for the life of the page.
        onStored: () => router.refresh(),
      }),
  );
  const items = useSyncExternalStore(queue.subscribe, queue.getSnapshot, () => EMPTY);
  const waiting = items.filter(isWaiting).length;

  const storedKey = storedIds.join(",");
  useEffect(() => {
    queue.settle(new Set(storedKey.split(",")));
  }, [queue, storedKey]);

  useEffect(() => {
    if (waiting === 0) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older browsers show their own words only when this is set.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [waiting]);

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
