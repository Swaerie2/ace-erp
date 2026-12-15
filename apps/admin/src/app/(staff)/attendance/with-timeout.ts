/**
 * The promise's own answer, or `fallback` once `ms` milliseconds have passed, whichever comes first. The
 * timer is cleared as soon as the promise settles. Used so a location prompt nobody answers never holds up
 * a check in: the browser's own timeout does not start until the prompt is answered.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}
