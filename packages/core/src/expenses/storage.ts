// Where expense slips live: a private Supabase Storage bucket, reached only from the staff app with the
// service role key. Nothing here checks who is asking: every caller does. Keys are built only from checked
// uuids; no error from the storage is passed on, only fixed words. Slips are kept for 5 years (tax records)
// and nothing here removes one, except a file whose row could not be written.

import { z } from "zod";
import { DomainError } from "../customers/access";
import type { PhotoStorage } from "../jobs/storage";
import { EXPENSE_MESSAGES as E } from "./labels";

const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_PATTERN = new RegExp(`^slips/${UUID_PART}/${UUID_PART}\\.jpg$`);

/** True for a key `expenseSlipKey` could have built. */
export const isExpenseSlipKey = (key: string): boolean => KEY_PATTERN.test(key);

/** The key of one slip file: slips/<expenseId>/<slipId>.jpg, in lowercase as the database gives ids. */
export function expenseSlipKey(expenseId: string, slipId: string): string {
  for (const part of [expenseId, slipId]) {
    if (!z.uuid().safeParse(part).success) throw new DomainError(E.expenseNotFound);
  }
  return `slips/${expenseId.toLowerCase()}/${slipId.toLowerCase()}.jpg`;
}

/** Best effort: a file that cannot be removed now stays as an orphan, never a reason to fail the answer. */
export async function removeSlipQuietly(storage: PhotoStorage, key: string): Promise<void> {
  try {
    await storage.remove([key]);
  } catch {
    // Listed in the known limits.
  }
}
