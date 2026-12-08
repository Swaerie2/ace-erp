import { z } from "zod";
import type { Prisma } from "../generated/prisma/client";
import { hashReportLinkToken } from "../jobs/links";
import {
  buildJobReport,
  reportPhotoSizes,
  type JobReportDocument,
  type JobReportRows,
} from "../jobs/report";
import { toDateString } from "../quotes/reference";
import { isLinkTokenShape } from "../quotes/token";
import { JOB_REPORT_PDF_NAME } from "./email/templates";
import type { PortalStore } from "./store";

/**
 * The private job report link, portal side. These functions take NO scope: the unguessable token is the
 * authority, and it opens exactly one completed job. Every way a token can fail (wrong shape, unknown,
 * revoked, expired, a job that is not completed, an archived or anonymised customer) gives the same null (or
 * false), so the page can only ever say "not found". Rate limiting is the app's job (checkRateLimit with the
 * hashed visitor address; kind "media" for photos).
 *
 * The portal database login may read every report link and every unit, so each read below is narrowed by the
 * checked link: its visit, and that visit's property. Nothing is ever looked up by an id the caller supplies
 * alone. Every column is named (the login has column rights only).
 */

/** The visit a live link may show: completed, and its customer neither archived nor anonymised. */
const showableVisit = (visitId: string) =>
  ({
    id: visitId,
    status: "COMPLETED",
    property: { customer: { archivedAt: null, anonymisedAt: null } },
  }) satisfies Prisma.VisitWhereInput;

const isUuid = (value: string) => z.uuid().safeParse(value).success;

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

/**
 * The report rows of the link's visit, read with granted columns only. Units: only the ones this job used
 * (its photos and unit notes), of the visit's own property. The portal login cannot see which units are
 * archived, so the unit count is left out of the portal report (see getReportViaLink).
 */
async function readPortalReportRows(
  store: PortalStore,
  visitId: string,
): Promise<JobReportRows | null> {
  const visit = await store.visit.findFirst({
    where: showableVisit(visitId),
    select: {
      propertyId: true,
      date: true,
      arrivedAt: true,
      completedAt: true,
      note: true,
      siteNoSignReason: true,
      mediaRemovedAt: true,
      property: {
        select: {
          label: true,
          addressLine1: true,
          addressLine2: true,
          suburb: true,
          city: true,
          postalCode: true,
          isComplex: true,
        },
      },
      items: { select: { sortOrder: true, description: true, done: true, undoneReason: true } },
      photos: {
        select: {
          id: true,
          unitId: true,
          phase: true,
          state: true,
          createdAt: true,
          thumbSize: true,
        },
      },
      unitNotes: { select: { unitId: true, reason: true } },
      signOffs: { select: { kind: true, name: true, strokes: true } },
      corrections: { select: { text: true, createdAt: true } },
    },
  });
  if (!visit) return null;
  const used = [
    ...visit.photos.flatMap((p) => (p.unitId === null ? [] : [p.unitId])),
    ...visit.unitNotes.map((n) => n.unitId),
  ];
  const units =
    used.length === 0
      ? []
      : await store.propertyUnit.findMany({
          where: { propertyId: visit.propertyId, id: { in: [...new Set(used)] } },
          select: { id: true, label: true },
        });
  return { ...visit, units };
}

export type ReportLinkView = {
  /** The same document as the emailed report, built by the same builder, except `unitCount` (null). */
  doc: JobReportDocument;
  pdfName: string;
  /** The small file's size of each photo in the report. */
  photoSizes: Map<string, number>;
};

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
  const rows = await readPortalReportRows(store, link.visitId);
  if (!rows) return null;
  const doc: JobReportDocument = { ...buildJobReport(rows), unitCount: null };
  return {
    doc,
    pdfName: JOB_REPORT_PDF_NAME(toDateString(rows.date)),
    photoSizes: reportPhotoSizes(rows, doc),
  };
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
  const photo = await store.visitPhoto.findFirst({
    where: {
      id: photoId.toLowerCase(),
      visitId: link.visitId,
      state: "STORED",
      phase: { in: ["BEFORE", "AFTER"] },
      visit: { ...showableVisit(link.visitId), mediaRemovedAt: null },
    },
    select: { id: true },
  });
  return photo !== null;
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
