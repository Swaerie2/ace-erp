import "server-only";
import {
  DomainError,
  ForbiddenError,
  JOB_MESSAGES,
  MAPS_MESSAGES,
  MapsError,
  ROUTE_MESSAGES,
} from "@ace/core";
import { redirect } from "next/navigation";
import type { NoticeText } from "@/components/notice";

/** Fixed words for the refusals both route pages can show. Only the code travels in the address bar. */
export const ROUTE_ERROR_NOTICES: Record<string, NoticeText> = {
  cap: { text: MAPS_MESSAGES.cap, ok: false },
  "not-set-up": { text: MAPS_MESSAGES.notConfigured, ok: false },
  "maps-failed": { text: MAPS_MESSAGES.failed, ok: false },
  "bad-coordinates": { text: MAPS_MESSAGES.coordinates, ok: false },
  "no-base-address": { text: ROUTE_MESSAGES.noBaseAddress, ok: false },
  "no-base": { text: ROUTE_MESSAGES.noBase, ok: false },
  "same-place": { text: ROUTE_MESSAGES.samePlace, ok: false },
  "property-not-found": { text: JOB_MESSAGES.propertyNotFound, ok: false },
  "plan-day-changed": { text: ROUTE_MESSAGES.planDayChanged, ok: false },
  "plan-closed": { text: ROUTE_MESSAGES.planClosed, ok: false },
  "plan-too-large": { text: ROUTE_MESSAGES.planTooLarge, ok: false },
  "plan-positions": { text: ROUTE_MESSAGES.planPositions, ok: false },
  "plan-bad-date": { text: ROUTE_MESSAGES.planBadDate, ok: false },
  "no-teams": { text: "Add a team first.", ok: false },
  "move-out-of-date": { text: ROUTE_MESSAGES.moveOutOfDate, ok: false },
  "move-not-found": { text: ROUTE_MESSAGES.moveNotFound, ok: false },
  "move-wrong-step": { text: ROUTE_MESSAGES.moveWrongStep, ok: false },
  "move-bad-date": { text: ROUTE_MESSAGES.moveBadDate, ok: false },
  "move-note-needed": { text: ROUTE_MESSAGES.moveNoteNeeded, ok: false },
  "move-limit-none": { text: ROUTE_MESSAGES.moveLimitNone, ok: false },
  cannot: { text: "That could not be done. Refresh the page and try again.", ok: false },
};

/** Prisma's codes for a transaction that ran out of time (P2028) and for a deadlock or write conflict (P2034). */
const BUSY_CODES = new Set(["P2028", "P2034", "40P01"]);

/**
 * Whether an error is the database giving up because the work took too long or clashed with another change at
 * the same time: worth trying again, not a fault. Read by its `code`, so no Prisma type is needed here.
 */
export function isBusyError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) return false;
  const { code } = error as { code: unknown };
  return typeof code === "string" && BUSY_CODES.has(code);
}

/**
 * For buttons that cannot show an error themselves: a refused role goes to /forbidden, a refusal the user can
 * fix becomes a fixed code, anything unexpected is thrown again. Call it from a catch block.
 */
export function routeNoticeCode(error: unknown): string {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (error instanceof MapsError) {
    return error.code === "CAP"
      ? "cap"
      : error.code === "NOT_CONFIGURED"
        ? "not-set-up"
        : "maps-failed";
  }
  if (!(error instanceof DomainError)) throw error;
  switch (error.message) {
    case MAPS_MESSAGES.coordinates:
      return "bad-coordinates";
    case ROUTE_MESSAGES.noBaseAddress:
      return "no-base-address";
    case ROUTE_MESSAGES.noBase:
      return "no-base";
    case ROUTE_MESSAGES.samePlace:
      return "same-place";
    case JOB_MESSAGES.propertyNotFound:
      return "property-not-found";
    case ROUTE_MESSAGES.planDayChanged:
      return "plan-day-changed";
    case ROUTE_MESSAGES.planClosed:
      return "plan-closed";
    case ROUTE_MESSAGES.planTooLarge:
      return "plan-too-large";
    case ROUTE_MESSAGES.planPositions:
      return "plan-positions";
    case ROUTE_MESSAGES.planBadDate:
      return "plan-bad-date";
    case ROUTE_MESSAGES.moveOutOfDate:
      return "move-out-of-date";
    case ROUTE_MESSAGES.moveNotFound:
      return "move-not-found";
    case ROUTE_MESSAGES.moveWrongStep:
      return "move-wrong-step";
    case ROUTE_MESSAGES.moveBadDate:
      return "move-bad-date";
    case ROUTE_MESSAGES.moveNoteNeeded:
      return "move-note-needed";
    case ROUTE_MESSAGES.moveLimitNone:
      return "move-limit-none";
    default:
      return "cannot";
  }
}
