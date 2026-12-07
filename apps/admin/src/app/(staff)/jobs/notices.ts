import "server-only";
import { DomainError, ForbiddenError, JOB_MESSAGES } from "@ace/core";
import { redirect } from "next/navigation";
import type { NoticeText } from "@/components/notice";

type JobMessageKey = keyof typeof JOB_MESSAGES;

const CANNOT: NoticeText = {
  text: "That could not be done. Refresh the page and try again.",
  ok: false,
};

/**
 * For buttons that cannot show an error themselves: a refused role goes to /forbidden, a refusal the user can
 * fix becomes a fixed code for the address bar (the name of the core sentence, or "cannot"), anything
 * unexpected is thrown again. Call it from a catch block.
 */
export function jobNoticeCode(error: unknown): string {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (!(error instanceof DomainError)) throw error;
  const keys = Object.keys(JOB_MESSAGES) as JobMessageKey[];
  return keys.find((key) => JOB_MESSAGES[key] === error.message) ?? "cannot";
}

/**
 * The words for a code from the address bar: one of the page's own `done` codes, a core sentence by name, or
 * "cannot". Anything else shows nothing, so nothing typed into the address bar is ever shown.
 */
export function jobNotice(
  code: string | undefined,
  done: Record<string, NoticeText>,
): NoticeText | null {
  if (!code) return null;
  if (Object.hasOwn(done, code)) return done[code] ?? null;
  if (Object.hasOwn(JOB_MESSAGES, code)) {
    return { text: JOB_MESSAGES[code as JobMessageKey], ok: false };
  }
  return code === "cannot" ? CANNOT : null;
}
