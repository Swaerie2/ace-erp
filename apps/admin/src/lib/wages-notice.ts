import "server-only";
import { ATTENDANCE_MESSAGES, DomainError, ForbiddenError, WAGES_MESSAGES } from "@ace/core";
import { redirect } from "next/navigation";
import type { NoticeText } from "@/components/notice";
import { isBusyError } from "@/lib/route-notice";

/**
 * The fixed notice code for an error caught around a wages action: the name of the matching sentence in
 * `WAGES_MESSAGES` ("sheetPaid") or, failing that, in `ATTENDANCE_MESSAGES` ("periodLocked"); "busy" when the
 * database gave up or clashed; "cannot" for any other refusal. A refused role goes to /forbidden; anything
 * unexpected is thrown again.
 */
export function wagesNoticeCode(error: unknown): string {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (isBusyError(error)) return "busy";
  if (error instanceof DomainError) {
    for (const table of [WAGES_MESSAGES, ATTENDANCE_MESSAGES] as Record<string, string>[]) {
      const match = Object.entries(table).find(([, message]) => message === error.message);
      if (match) return match[0];
    }
    return "cannot";
  }
  throw error;
}

const asErrors = (table: Record<string, string>): Record<string, NoticeText> =>
  Object.fromEntries(Object.entries(table).map(([code, text]) => [code, { text, ok: false }]));

/** Every refusal the wages pages can show, by code. The wages sentence wins when both tables share a name. */
export const WAGES_ERROR_NOTICES: Record<string, NoticeText> = {
  ...asErrors(ATTENDANCE_MESSAGES),
  ...asErrors(WAGES_MESSAGES),
  busy: {
    text: "That took too long or clashed with another change. Try again in a moment.",
    ok: false,
  },
  cannot: { text: "That could not be done. Refresh the page and try again.", ok: false },
};
