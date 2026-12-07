// Private job report links: a random token in the emailed link opens one job report without signing in. Only
// the token's SHA-256 is stored. `mintReportLink` is for sibling modules only (it has no access check) and
// is deliberately not exported from a barrel.

import { createHash } from "node:crypto";
import type { Db } from "../db";
import { generateLinkToken } from "../quotes/token";
import { logJobEvent, type JobAuditActor } from "./store";

/** How long a private report link works. */
export const REPORT_LINK_DAYS = 90;
/** The most links that can be live at once for one visit. */
export const MAX_ACTIVE_REPORT_LINKS = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The stored form of a report link token: SHA-256 as hex. */
function hashReportLinkToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The staff member behind a link, or null when it was made from a handed-over phone. */
function staffIdOf(who: JobAuditActor): string | null {
  if (!("kind" in who)) return who.id;
  return who.kind === "staff" ? who.actor.id : null;
}

/**
 * Makes a new private link for a visit and returns its token ONCE: the caller puts it in the link it sends
 * and nowhere else (never in the audit trail, a log or an error). It works for REPORT_LINK_DAYS days. Earlier
 * links keep working, but at most MAX_ACTIVE_REPORT_LINKS are active at once: the oldest active ones are
 * revoked so that, with the new one, no more than that remain (one audit line with the count).
 *
 * No access check: the caller has done it. Call it where nothing else makes a link for the same visit at
 * the same moment (the report send claim, or under the visit lock). `now` is also the link's created time.
 */
export async function mintReportLink(
  store: Pick<Db, "reportLink" | "auditLog">,
  who: JobAuditActor,
  visitId: string,
  now: Date = new Date(),
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const active = await store.reportLink.findMany({
    where: { visitId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const excess = active.length - (MAX_ACTIVE_REPORT_LINKS - 1);
  if (excess > 0) {
    const { count } = await store.reportLink.updateMany({
      where: { id: { in: active.slice(0, excess).map((l) => l.id) }, revokedAt: null },
      data: { revokedAt: now },
    });
    if (count > 0) {
      await logJobEvent(store, who, "visit.report_links_revoked", "visit", visitId, { count });
    }
  }

  const token = generateLinkToken();
  const expiresAt = new Date(now.getTime() + REPORT_LINK_DAYS * DAY_MS);
  const created = await store.reportLink.create({
    data: {
      visitId,
      tokenHash: hashReportLinkToken(token),
      expiresAt,
      createdById: staffIdOf(who),
      createdAt: now,
    },
    select: { id: true },
  });
  return { id: created.id, token, expiresAt };
}
