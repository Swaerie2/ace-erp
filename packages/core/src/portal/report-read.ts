import { z } from "zod";
import type { Prisma } from "../generated/prisma/client";
import {
  buildJobReport,
  readBusinessContact,
  reportPhotoSizes,
  type JobReportDocument,
  type JobReportRows,
} from "../jobs/report";
import { toDateString } from "../quotes/reference";
import { JOB_REPORT_PDF_NAME } from "./email/templates";
import type { PortalStore } from "./store";

/**
 * The job report as the portal shows it, shared by the private link page (report-link.ts, the token is the
 * authority) and the signed-in proof pages (proof.ts, the scope is the authority). These helpers check
 * NOTHING themselves: the caller passes a visit filter that already holds its check. Never exported from a
 * barrel for that reason. Every column is named (the portal login has column rights only).
 */

export const isUuid = (value: string) => z.uuid().safeParse(value).success;

export type PortalReportView = {
  /** The same document as the emailed report, built by the same builder, except `unitCount` (null). */
  doc: JobReportDocument;
  pdfName: string;
  /** The small file's size of each photo in the report. */
  photoSizes: Map<string, number>;
};

/**
 * The report rows of the one visit matching `visit`, read with granted columns only. Units: only the ones
 * this job used (its photos and unit notes), of the visit's own property. The portal login cannot see which
 * units are archived, so the unit count is left out of the portal report (see buildPortalReportView).
 */
export async function readPortalReportRows(
  store: PortalStore,
  visit: Prisma.VisitWhereInput,
): Promise<JobReportRows | null> {
  const row = await store.visit.findFirst({
    where: visit,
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
  if (!row) return null;
  const used = [
    ...row.photos.flatMap((p) => (p.unitId === null ? [] : [p.unitId])),
    ...row.unitNotes.map((n) => n.unitId),
  ];
  const units =
    used.length === 0
      ? []
      : await store.propertyUnit.findMany({
          where: { propertyId: row.propertyId, id: { in: [...new Set(used)] } },
          select: { id: true, label: true },
        });
  return { ...row, units, contact: await readBusinessContact(store) };
}

/** The report document as the portal shows it: `unitCount` is null (the page leaves the count out). */
export function buildPortalReportView(rows: JobReportRows): PortalReportView {
  const doc: JobReportDocument = { ...buildJobReport(rows), unitCount: null };
  return {
    doc,
    pdfName: JOB_REPORT_PDF_NAME(toDateString(rows.date)),
    photoSizes: reportPhotoSizes(rows, doc),
  };
}

/**
 * Whether the photo may be served for the visit matching `visit`: true only for a stored before or after
 * photo of that visit whose photos have not been removed. Anything else (a malformed id included) is false.
 */
export async function portalPhotoAllowed(
  store: PortalStore,
  visit: Prisma.VisitWhereInput & { id: string },
  photoId: string,
): Promise<boolean> {
  if (!isUuid(photoId)) return false;
  const photo = await store.visitPhoto.findFirst({
    where: {
      id: photoId.toLowerCase(),
      visitId: visit.id,
      state: "STORED",
      phase: { in: ["BEFORE", "AFTER"] },
      visit: { ...visit, mediaRemovedAt: null },
    },
    select: { id: true },
  });
  return photo !== null;
}
