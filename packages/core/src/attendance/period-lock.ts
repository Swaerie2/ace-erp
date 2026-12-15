import { DomainError } from "../customers/access";
import type { Db } from "../db";
import { fromDateString } from "../quotes/reference";
import { periodFor } from "../wages/periods";
import { ATTENDANCE_MESSAGES } from "./labels";

/**
 * A pay period's work takes turns (advisory lock, ends with the transaction; salt 10). Approve, mark paid,
 * reopen and every pay line change take it, and so do the attendance writes below, so a day can never
 * change while its period is being approved. Always take `lockMember` (salt 9) first, then this.
 */
export async function lockPeriod(
  store: Pick<Db, "$executeRaw">,
  periodStart: string,
): Promise<void> {
  await store.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${periodStart}, 10))`;
}

/**
 * Takes the period lock for the half-month that holds `date` ("YYYY-MM-DD"), then refuses when that period's
 * pay sheet is approved or paid. A period with no sheet is open.
 */
export async function assertPeriodOpen(
  store: Pick<Db, "$executeRaw" | "paySheet">,
  date: string,
): Promise<void> {
  const { start } = periodFor(date);
  await lockPeriod(store, start);
  const sheet = await store.paySheet.findUnique({
    where: { periodStart: fromDateString(start) },
    select: { status: true },
  });
  if (sheet && sheet.status !== "DRAFT") throw new DomainError(ATTENDANCE_MESSAGES.periodLocked);
}
