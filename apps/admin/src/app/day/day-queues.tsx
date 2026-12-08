"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from "react";
import { removePhotoRemote, sendPhoto } from "./_lib/photo-api";
import { shrinkPhoto } from "./_lib/photo-shrink";
import { QueueRegistry } from "./_lib/queue-registry";

const DayQueuesContext = createContext<QueueRegistry | null>(null);

/**
 * Held by the day layout: the photo upload queues of every job opened on this phone, so photos on their way
 * survive moving between the day list and the jobs (only leaving the day screens, or closing the page,
 * drops them). Warns before the page is closed or reloaded while any photo is still waiting.
 */
export function DayQueuesProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [registry] = useState(
    () =>
      new QueueRegistry((visitId) => ({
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
        // The router object stays the same while the day screens are open.
        onStored: () => router.refresh(),
      })),
  );
  const waiting = useSyncExternalStore(registry.subscribe, registry.waitingTotal, () => 0);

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

  return <DayQueuesContext.Provider value={registry}>{children}</DayQueuesContext.Provider>;
}

export function useDayQueues(): QueueRegistry {
  const registry = useContext(DayQueuesContext);
  if (!registry) throw new Error("The day's photo queues are missing.");
  return registry;
}

const STAY_WORDS = {
  leaveDay:
    "Photos are still on their way. If you leave the day screens now, they will be lost. Leave anyway?",
  backToDay:
    "Photos of this job are still on their way. They keep uploading while the day list is open, but the job cannot be completed until they arrive. Go back to the day?",
} as const;

/**
 * A link that asks first while photos are still on their way. `leavesDay` links (sign in, the staff area)
 * would drop every waiting photo; the others (back to the day) keep them uploading.
 */
export function GuardedLink({
  href,
  className,
  leavesDay = false,
  visitId,
  children,
}: {
  href: string;
  className: string;
  leavesDay?: boolean;
  /** For a link away from one job: asks only while that job's photos are waiting. */
  visitId?: string;
  children: ReactNode;
}) {
  const registry = useContext(DayQueuesContext);
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!registry) return;
    const waiting = leavesDay
      ? registry.waitingTotal()
      : visitId
        ? registry.waitingFor(visitId)
        : 0;
    if (waiting === 0) return;
    if (!window.confirm(leavesDay ? STAY_WORDS.leaveDay : STAY_WORDS.backToDay)) {
      event.preventDefault();
    }
  };
  return (
    <Link href={href} className={className} onClick={onClick}>
      {children}
    </Link>
  );
}
