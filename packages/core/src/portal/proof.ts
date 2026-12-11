import type { Prisma } from "../generated/prisma/client";
import { todaySA, toDateString } from "../quotes/reference";
import {
  PROOF_JOBS_PER_PAGE,
  PROOF_JOBS_PER_PROPERTY,
  groupPortalProof,
  toProofJob,
  type PortalProof,
  type ProofJob,
} from "./proof-view";
import {
  buildPortalReportView,
  isUuid,
  portalPhotoAllowed,
  readPortalReportRows,
  type PortalReportView,
} from "./report-read";
import type { PortalScope } from "./scope";
import type { PortalStore } from "./store";

/**
 * Proof of service for the signed-in portal (Module 6b). Every function takes the person's live scope and
 * puts it in its own WHERE clause: properties of the scope's customers whose customer is neither archived nor
 * anonymised, and only COMPLETED visits. Anything else is null, false or left out, never an error, so pages
 * can only ever say "not found". Every column is named (the portal login has column rights only).
 */

const NEXT_VISIT_BATCH = 500;

const finished = { status: "COMPLETED" } as const satisfies Prisma.VisitWhereInput;
const newestFirst = [
  { date: "desc" },
  { completedAt: "desc" },
  { id: "desc" },
] as const satisfies Prisma.VisitOrderByWithRelationInput[];

const inScope = (scope: PortalScope) =>
  ({
    customerId: { in: [...scope.customerIds] },
    customer: { archivedAt: null, anonymisedAt: null },
  }) satisfies Prisma.PropertyWhereInput;

const proofVisit = (scope: PortalScope, visitId: string) =>
  ({
    id: visitId.toLowerCase(),
    ...finished,
    property: inScope(scope),
  }) satisfies Prisma.VisitWhereInput;

/**
 * The next PLANNED or IN_PROGRESS visit date of each property, from `today` up to 28 days ahead, through the
 * narrow portal_next_visits function (the portal login cannot read unfinished visits). The caller passes
 * property ids already narrowed to the scope.
 */
async function readNextVisits(
  store: PortalStore,
  propertyIds: readonly string[],
  today: string,
): Promise<Map<string, string>> {
  const next = new Map<string, string>();
  for (let i = 0; i < propertyIds.length; i += NEXT_VISIT_BATCH) {
    const batch = propertyIds.slice(i, i + NEXT_VISIT_BATCH);
    const rows = await store.$queryRaw<{ property_id: string; next_date: Date }[]>`
      select "property_id", "next_date"
        from "portal_next_visits"(${batch}::uuid[], ${today}::date)`;
    for (const r of rows) next.set(r.property_id, toDateString(r.next_date));
  }
  return next;
}

/** The proof list: every in-scope property with its newest finished jobs and its next visit. */
export async function listPortalProof(
  store: PortalStore,
  scope: PortalScope,
  now: Date = new Date(),
): Promise<PortalProof> {
  if (scope.customerIds.length === 0) return { groups: [] };
  const rows = await store.property.findMany({
    where: inScope(scope),
    select: {
      id: true,
      label: true,
      archivedAt: true,
      customerId: true,
      customer: { select: { displayName: true } },
      _count: { select: { visits: { where: finished } } },
      visits: {
        where: finished,
        orderBy: [...newestFirst],
        take: PROOF_JOBS_PER_PROPERTY,
        select: { id: true, date: true, items: { select: { done: true } } },
      },
    },
  });
  const nextVisits = await readNextVisits(
    store,
    rows.filter((r) => r.archivedAt === null).map((r) => r.id),
    todaySA(now),
  );
  return groupPortalProof({
    ownCustomerIds: scope.ownCustomerIds,
    properties: rows.map((r) => ({
      id: r.id,
      label: r.label,
      archivedAt: r.archivedAt,
      customerId: r.customerId,
      customerName: r.customer.displayName,
      jobCount: r._count.visits,
      jobs: r.visits,
    })),
    nextVisits,
  });
}

export type PortalPropertyJobs = {
  propertyId: string;
  label: string;
  customerName: string;
  jobs: ProofJob[];
  hasMore: boolean;
};

/** One in-scope property's finished jobs, newest first, a page at a time. Null when out of scope. */
export async function listPortalPropertyJobs(
  store: PortalStore,
  scope: PortalScope,
  propertyId: string,
  opts: { page?: number; perPage?: number } = {},
): Promise<PortalPropertyJobs | null> {
  if (!isUuid(propertyId)) return null;
  const asked = Math.floor(opts.page ?? 1);
  const page = Number.isFinite(asked) && asked >= 1 ? Math.min(asked, 10_000) : 1;
  const askedPer = Math.floor(opts.perPage ?? PROOF_JOBS_PER_PAGE);
  const perPage = Number.isFinite(askedPer)
    ? Math.min(Math.max(askedPer, 1), PROOF_JOBS_PER_PAGE)
    : PROOF_JOBS_PER_PAGE;
  const property = await store.property.findFirst({
    where: { id: propertyId.toLowerCase(), ...inScope(scope) },
    select: {
      id: true,
      label: true,
      customer: { select: { displayName: true } },
      visits: {
        where: finished,
        orderBy: [...newestFirst],
        skip: (page - 1) * perPage,
        take: perPage + 1,
        select: { id: true, date: true, items: { select: { done: true } } },
      },
    },
  });
  if (!property) return null;
  return {
    propertyId: property.id,
    label: property.label,
    customerName: property.customer.displayName,
    jobs: property.visits.slice(0, perPage).map(toProofJob),
    hasMore: property.visits.length > perPage,
  };
}

/** The report of one finished, in-scope job, built exactly as the private link page builds it. */
export async function getPortalReport(
  store: PortalStore,
  scope: PortalScope,
  visitId: string,
): Promise<PortalReportView | null> {
  if (!isUuid(visitId) || scope.customerIds.length === 0) return null;
  const rows = await readPortalReportRows(store, proofVisit(scope, visitId));
  return rows ? buildPortalReportView(rows) : null;
}

/** Whether a photo may be served on an in-scope job's report (stored, before or after, photos kept). */
export async function checkPortalReportPhoto(
  store: PortalStore,
  scope: PortalScope,
  visitId: string,
  photoId: string,
): Promise<boolean> {
  if (!isUuid(visitId) || scope.customerIds.length === 0) return false;
  return portalPhotoAllowed(store, proofVisit(scope, visitId), photoId);
}

/** Whether the person has any property to show proof of service for (the home page link). */
export async function hasPortalProperties(
  store: PortalStore,
  scope: PortalScope,
): Promise<boolean> {
  if (scope.customerIds.length === 0) return false;
  const property = await store.property.findFirst({ where: inScope(scope), select: { id: true } });
  return property !== null;
}
