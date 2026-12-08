import type { Prisma } from "../generated/prisma/client";
import { toDateString, todaySA } from "./reference";

/** A monthly agreement means a priced monthly line, or an optional monthly line the client chose. */
export const MONTHLY_AGREEMENT: Prisma.QuoteLineWhereInput = {
  billing: "MONTHLY",
  OR: [{ lineKind: "PRICED" }, { lineKind: "OPTIONAL", chosen: true }],
};

/** Accepted once-off work: a priced once-off line, or an optional once-off line the client chose. */
export const ONCE_OFF_AGREEMENT: Prisma.QuoteLineWhereInput = {
  billing: "ONCE_OFF",
  OR: [{ lineKind: "PRICED" }, { lineKind: "OPTIONAL", chosen: true }],
};

/**
 * The day an accepted agreement starts: its accepted start date, else the South African date it was
 * accepted. Null means it never started (only possible on hand-edited data).
 */
export function agreementStartDate(q: {
  acceptedStartDate: Date | null;
  acceptedAt: Date | null;
}): string | null {
  if (q.acceptedStartDate) return toDateString(q.acceptedStartDate);
  return q.acceptedAt ? todaySA(q.acceptedAt) : null;
}
