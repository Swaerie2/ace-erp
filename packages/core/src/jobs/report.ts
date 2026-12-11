// The job report: what the client gets when a job is completed (the PDF and the private page) and what the
// office sees. `buildJobReport` and `selectPdfPhotos` are pure; `readJobReportRows` reads a visit without an
// access check (sibling modules and the portal's link check only, never a barrel); `loadJobReport` is the
// staff entry point. Nothing here holds a price, an amount, a customer's contact or their other details; the
// only contact details are the business's own phone, email and website (`readBusinessContact`).

import { z } from "zod";
import { assertRole, MANAGEMENT, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { formatDateSA, fromDateString, toDateString } from "../quotes/reference";
import {
  SITE_NO_SIGN_REASON_LABELS,
  type PhotoPhaseValue,
  type PhotoStateValue,
  type SignOffKindValue,
  type SiteNoSignReasonValue,
} from "./labels";
import { signatureSchema, type SignatureStrokes } from "./signature";
import { photoKey, type PhotoStorage } from "./storage";
import type { JobStore } from "./store";

/** The business name on every job report. */
export const JOB_REPORT_BUSINESS_NAME = "ACE Garden Services";
/** How many bytes of (small) photos a report PDF may carry, so the email stays within its 15 MB limit. */
export const PDF_PHOTO_BUDGET = 11 * 1024 * 1024;

export type JobReportSigner = { name: string; strokes: SignatureStrokes | null };

/** The business phone, email and website, read live from the quote wording settings. */
export type BusinessContact = { phone: string; email: string; website: string };

const NO_CONTACT: BusinessContact = { phone: "", email: "", website: "" };

/**
 * One block of photos: a house's photos, a complex's common area, or one unit. `note` is why a unit has no
 * full set of photos, when the team gave one.
 */
export type JobReportPhotoGroup = {
  kind: "house" | "common" | "unit";
  title: string;
  note?: string;
  before: { photoId: string }[];
  after: { photoId: string }[];
};

/** Everything the report page and the PDF show, as plain data. No layout decisions live here. */
export type JobReportDocument = {
  businessName: string;
  propertyLabel: string;
  /** The full address on one line. */
  address: string;
  /** "15 Jun 2099". */
  dateLabel: string;
  /** South African times, "10:07"; null until it happened. */
  arrivedLabel: string | null;
  completedLabel: string | null;
  /** "1 h 25 min"; null unless both times are known. */
  timeOnSite: string | null;
  /** The lines of work ticked done, in work list order. */
  done: string[];
  /** The lines left undone, with the reason given on site. */
  notDone: { description: string; reason: string }[];
  note: string | null;
  /** Notes the office added after completion, oldest first. */
  corrections: { text: string; dateLabel: string }[];
  /** Null until the job is completed. Strokes are null when removed or unreadable. */
  teamSigner: JobReportSigner | null;
  /** The person on site, or why nobody signed; null until the job is completed. */
  siteSigner: JobReportSigner | { reason: string } | null;
  /** Common area first, then units in natural label order; a house has one group "Photos". */
  groups: JobReportPhotoGroup[];
  /** The complex's units (an archived one only when this job used it); null for a house. */
  unitCount: number | null;
  /** The photos in `groups`. */
  photoCount: number;
  /** The photos and signatures were removed (retention). */
  mediaRemoved: boolean;
  /** For the PDF footer. Empty strings when not set. */
  contact: BusinessContact;
};

/** What `buildJobReport` needs, as `readJobReportRows` reads it. Order does not matter. */
export type JobReportRows = {
  /** The visit's date column (midnight UTC). */
  date: Date;
  arrivedAt: Date | null;
  completedAt: Date | null;
  note: string | null;
  siteNoSignReason: SiteNoSignReasonValue | null;
  mediaRemovedAt: Date | null;
  property: {
    label: string;
    addressLine1: string;
    addressLine2: string | null;
    suburb: string | null;
    city: string | null;
    postalCode: string | null;
    isComplex: boolean;
  };
  items: {
    sortOrder: number;
    description: string;
    done: boolean | null;
    undoneReason: string | null;
  }[];
  photos: {
    id: string;
    unitId: string | null;
    phase: PhotoPhaseValue;
    state: PhotoStateValue;
    createdAt: Date;
    /** The small file's size in bytes. */
    thumbSize: number;
  }[];
  unitNotes: { unitId: string; reason: string }[];
  signOffs: { kind: SignOffKindValue; name: string; strokes: unknown }[];
  corrections: { text: string; createdAt: Date }[];
  /** The property's units that count: unarchived ones, plus archived ones this job used. */
  units: { id: string; label: string }[];
  /** The quote wording row's phone, email and website; null when there is no row. */
  contact: BusinessContact | null;
};

const timeFormat = new Intl.DateTimeFormat("en-ZA", {
  timeStyle: "short",
  timeZone: "Africa/Johannesburg",
});

const naturalOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const byTime = <T extends { createdAt: Date }>(a: T & { id?: string }, b: T & { id?: string }) =>
  a.createdAt.getTime() - b.createdAt.getTime() || (a.id ?? "").localeCompare(b.id ?? "");

/** "1 h 25 min", "25 min", "2 h" or "Under 1 min"; null for a negative time. Whole minutes, rounded. */
export function formatTimeOnSite(ms: number): string | null {
  if (!Number.isFinite(ms) || ms < 0) return null;
  const minutes = Math.round(ms / 60_000);
  if (minutes === 0) return "Under 1 min";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const joined = (parts: readonly (string | null)[]) =>
  parts
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(", ");

const strokesOf = (value: unknown): SignatureStrokes | null => {
  const parsed = signatureSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

/** The report's plain data from a visit's rows. Pure. */
export function buildJobReport(rows: JobReportRows): JobReportDocument {
  const { property } = rows;
  const items = [...rows.items].sort((a, b) => a.sortOrder - b.sortOrder);
  const photos = rows.photos
    .filter((p) => p.state === "STORED" && (p.phase === "BEFORE" || p.phase === "AFTER"))
    .sort(byTime);

  const split = (list: typeof photos) => ({
    before: list.filter((p) => p.phase === "BEFORE").map((p) => ({ photoId: p.id })),
    after: list.filter((p) => p.phase === "AFTER").map((p) => ({ photoId: p.id })),
  });

  const groups: JobReportPhotoGroup[] = [];
  if (!property.isComplex) {
    if (photos.length > 0) groups.push({ kind: "house", title: "Photos", ...split(photos) });
  } else {
    const common = photos.filter((p) => p.unitId === null);
    if (common.length > 0) groups.push({ kind: "common", title: "Common area", ...split(common) });
    const notes = new Map(rows.unitNotes.map((n) => [n.unitId, n.reason]));
    const labels = new Map(rows.units.map((u) => [u.id, u.label]));
    const unitIds = new Set([
      ...photos.flatMap((p) => (p.unitId === null ? [] : [p.unitId])),
      ...notes.keys(),
    ]);
    const units = [...unitIds]
      .map((id) => ({ id, label: labels.get(id) ?? "" }))
      .sort((a, b) => naturalOrder.compare(a.label, b.label) || a.id.localeCompare(b.id));
    for (const unit of units) {
      const note = notes.get(unit.id);
      groups.push({
        kind: "unit",
        title: unit.label === "" ? "Unit" : `Unit ${unit.label}`,
        ...(note ? { note } : {}),
        ...split(photos.filter((p) => p.unitId === unit.id)),
      });
    }
  }

  const team = rows.signOffs.find((s) => s.kind === "TEAM");
  const site = rows.signOffs.find((s) => s.kind === "SITE");
  const signer = (s: { name: string; strokes: unknown }): JobReportSigner => ({
    name: s.name,
    strokes: strokesOf(s.strokes),
  });

  return {
    businessName: JOB_REPORT_BUSINESS_NAME,
    propertyLabel: property.label,
    address: joined([
      property.addressLine1,
      property.addressLine2,
      property.suburb,
      property.city,
      property.postalCode,
    ]),
    dateLabel: formatDateSA(fromDateString(toDateString(rows.date))),
    arrivedLabel: rows.arrivedAt ? timeFormat.format(rows.arrivedAt) : null,
    completedLabel: rows.completedAt ? timeFormat.format(rows.completedAt) : null,
    timeOnSite:
      rows.arrivedAt && rows.completedAt
        ? formatTimeOnSite(rows.completedAt.getTime() - rows.arrivedAt.getTime())
        : null,
    done: items.filter((i) => i.done === true).map((i) => i.description),
    notDone: items
      .filter((i) => i.done === false)
      .map((i) => ({ description: i.description, reason: i.undoneReason ?? "" })),
    note: rows.note,
    corrections: [...rows.corrections]
      .sort(byTime)
      .map((c) => ({ text: c.text, dateLabel: formatDateSA(c.createdAt) })),
    teamSigner: team ? signer(team) : null,
    siteSigner: site
      ? signer(site)
      : rows.siteNoSignReason
        ? { reason: SITE_NO_SIGN_REASON_LABELS[rows.siteNoSignReason] }
        : null,
    groups,
    unitCount: property.isComplex ? rows.units.length : null,
    photoCount: groups.reduce((t, g) => t + g.before.length + g.after.length, 0),
    mediaRemoved: rows.mediaRemovedAt !== null,
    contact: rows.contact ?? NO_CONTACT,
  };
}

/**
 * Which photos go into the PDF (whose small files have the byte sizes in `sizes`). All of them when they fit
 * in `budget`. Otherwise: every house or common area photo that fits (before and after taken in pairs), then
 * the first before and the first after of each unit in order, until one does not fit. A photo with no known
 * size is never taken. `omitted` counts the photos left out.
 */
export function selectPdfPhotos(
  groups: readonly JobReportPhotoGroup[],
  sizes: ReadonlyMap<string, number>,
  budget: number = PDF_PHOTO_BUDGET,
): { include: Set<string>; omitted: number } {
  const all = groups.flatMap((g) => [...g.before, ...g.after].map((p) => p.photoId));
  const sizeOf = (id: string) => sizes.get(id) ?? Number.POSITIVE_INFINITY;
  const total = all.reduce((t, id) => t + sizeOf(id), 0);
  if (total <= budget) return { include: new Set(all), omitted: 0 };

  const include = new Set<string>();
  let used = 0;
  const take = (id: string): boolean => {
    const size = sizeOf(id);
    if (used + size > budget) return false;
    include.add(id);
    used += size;
    return true;
  };
  for (const group of groups) {
    if (group.kind === "unit") continue;
    const pairs = Math.max(group.before.length, group.after.length);
    for (let i = 0; i < pairs; i += 1) {
      for (const photo of [group.before[i], group.after[i]]) if (photo) take(photo.photoId);
    }
  }
  units: for (const group of groups) {
    if (group.kind !== "unit") continue;
    for (const photo of [group.before[0], group.after[0]]) {
      if (photo && !take(photo.photoId)) break units;
    }
  }
  return { include, omitted: all.length - include.size };
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

/** What a report reads of a visit. */
const REPORT_SELECT = {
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
    select: { id: true, unitId: true, phase: true, state: true, createdAt: true, thumbSize: true },
  },
  unitNotes: { select: { unitId: true, reason: true } },
  signOffs: { select: { kind: true, name: true, strokes: true } },
  corrections: { select: { text: true, createdAt: true } },
} as const satisfies Prisma.VisitSelect;

/** The business contact details from the single quote wording row, or null when it does not exist. */
export async function readBusinessContact(
  store: Pick<JobStore, "quoteWording">,
): Promise<BusinessContact | null> {
  return store.quoteWording.findUnique({
    where: { id: "singleton" },
    select: { phone: true, email: true, website: true },
  });
}

/**
 * A visit's report rows, or null when there is no such visit. No access check: for sibling modules and the
 * portal's link check only (never a barrel). `visitId` must be a checked uuid.
 */
export async function readJobReportRows(
  store: Pick<JobStore, "visit" | "propertyUnit" | "quoteWording">,
  visitId: string,
): Promise<JobReportRows | null> {
  const visit = await store.visit.findUnique({ where: { id: visitId }, select: REPORT_SELECT });
  if (!visit) return null;
  const used = [
    ...visit.photos.flatMap((p) => (p.unitId === null ? [] : [p.unitId])),
    ...visit.unitNotes.map((n) => n.unitId),
  ];
  const units = await store.propertyUnit.findMany({
    where: {
      propertyId: visit.propertyId,
      OR: [...(visit.property.isComplex ? [{ archivedAt: null }] : []), { id: { in: used } }],
    },
    select: { id: true, label: true },
  });
  return { ...visit, units, contact: await readBusinessContact(store) };
}

/** The small file's size of each photo in the report (`doc` built from `rows`), for `selectPdfPhotos`. */
export function reportPhotoSizes(
  rows: JobReportRows,
  doc: JobReportDocument = buildJobReport(rows),
): Map<string, number> {
  const listed = new Set(
    doc.groups.flatMap((g) => [...g.before, ...g.after].map((p) => p.photoId)),
  );
  return new Map(rows.photos.filter((p) => listed.has(p.id)).map((p) => [p.id, p.thumbSize]));
}

/** How many small photo files are fetched from storage at once for a PDF. */
const PDF_PHOTO_FETCHES = 8;

/**
 * The small picture of each photo in `ids` (photos of `visitId`), for the report PDF. A file that is not in
 * the storage, or that cannot be read, is left out and counted in `missing`; this never throws for one. No
 * access check: for sibling modules only (never a barrel). Storage errors are logged with fixed words only.
 */
export async function readPdfPhotos(
  storage: PhotoStorage,
  visitId: string,
  ids: Iterable<string>,
): Promise<{ photos: Map<string, Uint8Array>; missing: number }> {
  const list = [...ids];
  const photos = new Map<string, Uint8Array>();
  let missing = 0;
  let failed = false;
  for (let start = 0; start < list.length; start += PDF_PHOTO_FETCHES) {
    const batch = list.slice(start, start + PDF_PHOTO_FETCHES);
    const found = await Promise.all(
      batch.map(async (id) => {
        try {
          return await storage.get(photoKey(visitId, id, "small"));
        } catch {
          failed = true;
          return null;
        }
      }),
    );
    batch.forEach((id, i) => {
      const bytes = found[i];
      if (bytes) photos.set(id, bytes);
      else missing += 1;
    });
  }
  if (failed) console.error("A job report photo could not be read for the PDF.");
  return { photos, missing };
}

/**
 * The report of a visit, in any state, for the office. Owner or manager. `photoSizes` holds the small file
 * size of each photo in the report. Null for a malformed or unknown id.
 */
export async function loadJobReport(
  store: Pick<JobStore, "visit" | "propertyUnit" | "quoteWording">,
  actor: Actor,
  visitId: string,
): Promise<{ doc: JobReportDocument; photoSizes: Map<string, number> } | null> {
  assertRole(actor, MANAGEMENT);
  if (!isUuid(visitId)) return null;
  const rows = await readJobReportRows(store, visitId.toLowerCase());
  if (!rows) return null;
  const doc = buildJobReport(rows);
  return { doc, photoSizes: reportPhotoSizes(rows, doc) };
}
