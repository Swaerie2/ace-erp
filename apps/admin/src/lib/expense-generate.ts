import "server-only";
import { generateDueMonthlyExpenses, inTx, type Actor } from "@ace/core";
import { isBusyError } from "@/lib/route-notice";

/**
 * Adds the monthly expenses that are due (owner only; it takes a lock, so it runs in a transaction). Gives
 * true when the database was busy: the page then still shows what it has, with the fixed "busy" notice.
 * Any other failure is thrown again.
 */
export async function addDueMonthlyOrBusy(actor: Actor): Promise<boolean> {
  try {
    await inTx((tx) => generateDueMonthlyExpenses(tx, actor));
    return false;
  } catch (error) {
    if (isBusyError(error)) return true;
    throw error;
  }
}
