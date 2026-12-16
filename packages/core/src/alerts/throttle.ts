/**
 * Limits error alert emails, in this server's memory only (no database). At most one alert per error per
 * hour, and at most a few alerts an hour in total. Several servers may each send their own few.
 * Only alerts that were allowed are remembered, so memory stays small however many errors happen.
 */
export const ALERT_WINDOW_MS = 60 * 60 * 1000;
export const MAX_ALERTS_PER_WINDOW = 5;

export type Throttle = { allow(key: string, nowMs: number): boolean };

export function createThrottle(opts: { windowMs?: number; max?: number } = {}): Throttle {
  const windowMs = opts.windowMs ?? ALERT_WINDOW_MS;
  const max = opts.max ?? MAX_ALERTS_PER_WINDOW;
  const sentAt = new Map<string, number>();
  return {
    allow(key, nowMs) {
      for (const [k, at] of sentAt) {
        if (nowMs - at >= windowMs) sentAt.delete(k);
      }
      if (sentAt.has(key) || sentAt.size >= max) return false;
      sentAt.set(key, nowMs);
      return true;
    },
  };
}
