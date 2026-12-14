// The notices the day page can show after an action, looked up by the code in the address bar.

const DAY_NOTICES: ReadonlyMap<string, string> = new Map([
  ["completed", "Job completed."],
  ["not-done", "Recorded as Not done."],
]);

/** The words for a notice code, or null for anything else. A map, so "constructor" and "__proto__" are unknown. */
export function dayNotice(code: string | undefined): string | null {
  return (code !== undefined ? DAY_NOTICES.get(code) : undefined) ?? null;
}
