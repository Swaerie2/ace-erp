import "server-only";
import { ATTENDANCE_MESSAGES, DomainError, ForbiddenError } from "@ace/core";
import { redirect } from "next/navigation";
import type { NoticeText } from "@/components/notice";
import { isBusyError } from "@/lib/route-notice";

/**
 * The fixed notice code for an error caught around an attendance action: the name of the matching sentence
 * in `ATTENDANCE_MESSAGES` ("alreadyOut"), "busy" when the database gave up or clashed, "cannot" for any
 * other refusal. A refused role goes to /forbidden; anything unexpected is thrown again.
 */
export function attendanceNoticeCode(error: unknown): string {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (isBusyError(error)) return "busy";
  if (error instanceof DomainError) {
    const match = Object.entries(ATTENDANCE_MESSAGES).find(
      ([, message]) => message === error.message,
    );
    return match ? match[0] : "cannot";
  }
  throw error;
}

/** Every refusal the attendance pages can show, by code. */
export const ATTENDANCE_ERROR_NOTICES: Record<string, NoticeText> = {
  ...Object.fromEntries(
    Object.entries(ATTENDANCE_MESSAGES).map(([code, text]) => [code, { text, ok: false }]),
  ),
  busy: {
    text: "That took too long or clashed with another change. Try again in a moment.",
    ok: false,
  },
  cannot: { text: "That could not be done. Refresh the page and try again.", ok: false },
};
