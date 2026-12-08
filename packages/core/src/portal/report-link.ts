import type { Prisma } from "../generated/prisma/client";
import { hashReportLinkToken } from "../jobs/links";
import { isLinkTokenShape } from "../quotes/token";
import {
  buildPortalReportView,
  isUuid,
  portalPhotoAllowed,
  readPortalReportRows,
  type PortalReportView,
} from "./report-read";
import type { PortalStore } from "./store";

/**
 * The private job report link, portal side. These functions take NO scope: the unguessable token is the
 * authority, and it opens exactly one completed job. Every way a token can fail (wrong shape, unknown,
 * revoked, expired, a job that is not completed, an archived or anonymised customer) gives the same null (or
 * false), so the page can only ever say "not found". Rate limiting is the app's job (checkRateLimit with the
 * hashed visitor address; kind "media" for photos).
 *
 * The portal database login may read every report link and every unit, so each read (here and in
 * report-read.ts) is narrowed by the checked link through `showableVisit` and the link's own visit id: its
 * visit, and that visit's property. Nothing is ever looked up by an id the caller supplies
 * alone. Every column is named (the login has column rights only).
 */

/** The visit a live link may show: completed, and its customer neither archived nor anonymised. */
const showableVisit = (visitId: string) =>
  ({
    id: visitId,
    status: "COMPLETED",
    property: { customer: { archivedAt: null, anonymisedAt: null } },
  }) satisfies Prisma.VisitWhereInput;

async function findLiveLink(
  store: PortalStore,
  token: string,
  now: Date,
): Promise<{ id: string; visitId: string } | null> {
  if (!isLinkTokenShape(token)) return null;
  const link = await store.reportLink.findUnique({
    where: { tokenHash: hashReportLinkToken(token) },
    select: { id: true, visitId: true, expiresAt: true, revokedAt: true },
  });
  // Exactly at expiresAt the link has expired.
  if (!link || link.revokedAt !== null || link.expiresAt.getTime() <= now.getTime()) return null;
  const visit = await store.visit.findFirst({
    where: showableVisit(link.visitId),
    select: { id: true },
  });
  return visit ? { id: link.id, visitId: visit.id } : null;
}

export type ReportLinkView = PortalReportView;

/**
 * The job report behind a private link, built by `buildJobReport` like the email. The portal login cannot
 * read which units are archived, so `unitCount` is null (the page leaves the count out). When retention has
 * removed the photos, `mediaRemoved` is true (the page says so, without the number of months).
 */
export async function getReportViaLink(
  store: PortalStore,
  token: string,
  now: Date = new Date(),
): Promise<ReportLinkView | null> {
  const link = await findLiveLink(store, token, now);
  if (!link) return null;
  const rows = await readPortalReportRows(store, showableVisit(link.visitId));
  return rows ? buildPortalReportView(rows) : null;
}

/**
 * Whether the photo may be served through this link: true only for a stored before or after photo of the
 * link's own (live, completed) job whose photos have not been removed. Anything else is false.
 */
export async function checkReportPhotoViaLink(
  store: PortalStore,
  token: string,
  photoId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!isUuid(photoId)) return false;
  const link = await findLiveLink(store, token, now);
  if (!link) return false;
  return portalPhotoAllowed(store, showableVisit(link.visitId), photoId);
}

/**
 * Notes that a live link was opened: the first view once (only while it is still empty), the last view every
 * time (never moving it back to an older time). Conditional updates only, which return a count and no row
 * (the portal role may not read the other columns back). The app skips this for bots and link previews.
 */
export async function recordReportLinkView(
  store: PortalStore,
  token: string,
  now: Date = new Date(),
): Promise<void> {
  const link = await findLiveLink(store, token, now);
  if (!link) return;
  const live = { id: link.id, revokedAt: null, expiresAt: { gt: now } };
  await store.reportLink.updateMany({
    where: { ...live, firstViewedAt: null },
    data: { firstViewedAt: now },
  });
  await store.reportLink.updateMany({
    where: { ...live, OR: [{ lastViewedAt: null }, { lastViewedAt: { lt: now } }] },
    data: { lastViewedAt: now },
  });
}
