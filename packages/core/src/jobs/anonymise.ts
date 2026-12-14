// The job part of anonymising a customer and of the customer's data export. No role check: only
// `anonymiseCustomer` and `exportCustomerData` (owner only, inside their transaction) call these, so they are
// deliberately not exported from a barrel.

import type { Db } from "../db";
import { Prisma } from "../generated/prisma/client";
import { todaySA, toDateString } from "../quotes/reference";
import { queuePhotoFiles } from "./photos";
import { photoKeys } from "./storage";
import { lockProperties } from "./store";
import { unstartedFrom } from "./sync";

/** What a round, a line of work and a round's line become when their customer is anonymised. */
export const ANONYMISED_WORK = "Anonymised work";

/** What the job part of anonymising needs. Works with a transaction. */
export type JobAnonymiseStore = Pick<
  Db,
  | "property"
  | "propertyUnit"
  | "round"
  | "roundItem"
  | "routeMove"
  | "visit"
  | "visitItem"
  | "visitPhoto"
  | "visitUnitNote"
  | "visitSignOff"
  | "visitCorrection"
  | "reportLink"
  | "storageDeletion"
  | "$executeRaw"
>;

/**
 * The job part of anonymising a customer, for all of the customer's properties. Run it inside the anonymise
 * transaction after the customer lock and before anything else is changed. Repeating it changes nothing.
 *
 * - Rounds end (an ended one keeps its date); their names and lines become "Anonymised work".
 * - Future visits nobody has started are deleted.
 * - On every other visit: a visit whose photos or signatures go is marked as having had its media removed
 *   (an earlier mark keeps its date); the photo rows are deleted and their files queued for deletion (never deleted
 *   here), and the sign-offs (typed names and signatures), corrections, unit notes and private report links
 *   are deleted; the note and the staff's not-done note are cleared; each line of work becomes
 *   "Anonymised work" and its undone reason is cleared. Dates, times, statuses and ticks stay.
 * - Each unit's label becomes "Unit <short id>" and the unit is archived (an archived one keeps its date).
 * - Route moves of the rounds: one still open (suggested, to discuss or agreed) becomes out of date, and the
 *   typed note is cleared on every move. Declined and applied moves keep their status.
 *
 * Lock order (see `lockProperties`): the customer (taken by the caller), the property locks, the rounds, the
 * visits (in id order), the photos, then the photo storage keys.
 */
export async function scrubJobsForAnonymise(
  store: JobAnonymiseStore,
  customerId: string,
  now: Date = new Date(),
): Promise<void> {
  const propertyIds = (
    await store.property.findMany({ where: { customerId }, select: { id: true } })
  ).map((p) => p.id);
  if (propertyIds.length === 0) return;
  await lockProperties(store, propertyIds);
  const ofProperties = { propertyId: { in: propertyIds } };

  await store.round.updateMany({
    where: { ...ofProperties, endedAt: null },
    data: { endedAt: now },
  });
  await store.round.updateMany({
    where: { ...ofProperties, name: { not: ANONYMISED_WORK } },
    data: { name: ANONYMISED_WORK },
  });
  await store.roundItem.updateMany({
    where: { round: ofProperties, description: { not: ANONYMISED_WORK } },
    data: { description: ANONYMISED_WORK },
  });
  // A suggested change to an ended round can never happen: open moves are out of date, and the staff's typed
  // note (about the client, or why they declined) goes from every move.
  await store.routeMove.updateMany({
    where: { round: ofProperties, status: { in: ["SUGGESTED", "TO_DISCUSS", "AGREED"] } },
    data: { status: "OUT_OF_DATE" },
  });
  await store.routeMove.updateMany({
    where: { round: ofProperties, note: { not: null } },
    data: { note: null },
  });

  // Every visit of these properties, locked in id order, so nothing (a photo upload, a correction, a link)
  // can be added to one while it is scrubbed. The property locks hold back new visits.
  const properties = Prisma.join(propertyIds.map((id) => Prisma.sql`${id}::uuid`));
  await store.$executeRaw`select 1 from "visits" where "propertyId" in (${properties}) order by "id" for update`;

  // Unstarted future visits hold nothing but planned work: they go (their links to rounds and their lines go
  // with them). One that a reschedule points back to stays, and is scrubbed like the others.
  await store.visit.deleteMany({
    where: { ...ofProperties, ...unstartedFrom(todaySA(now)), rescheduledTo: { is: null } },
  });

  const ofVisits = { visit: ofProperties };
  // The visits whose photos or signatures are about to go say so ("Photos have been removed."), unless they
  // already did.
  const photos = await store.visitPhoto.findMany({
    where: ofVisits,
    select: { id: true, visitId: true },
  });
  const withStrokes = await store.visitSignOff.findMany({
    where: { ...ofVisits, strokes: { not: Prisma.DbNull } },
    select: { visitId: true },
  });
  const withMedia = [...new Set([...photos, ...withStrokes].map((r) => r.visitId))];
  if (withMedia.length > 0) {
    await store.visit.updateMany({
      where: { id: { in: withMedia }, mediaRemovedAt: null },
      data: { mediaRemovedAt: now },
    });
  }

  await store.reportLink.deleteMany({ where: ofVisits });
  await store.visitCorrection.deleteMany({ where: ofVisits });
  await store.visitSignOff.deleteMany({ where: ofVisits });
  await store.visitUnitNote.deleteMany({ where: ofVisits });
  if (photos.length > 0) {
    await store.visitPhoto.deleteMany({ where: { id: { in: photos.map((p) => p.id) } } });
    await queuePhotoFiles(
      store,
      photos.flatMap((p) => {
        const keys = photoKeys(p.visitId, p.id);
        return [keys.full, keys.small];
      }),
    );
  }

  await store.visit.updateMany({
    where: { ...ofProperties, OR: [{ note: { not: null } }, { notDoneNote: { not: null } }] },
    data: { note: null, notDoneNote: null },
  });
  await store.visitItem.updateMany({
    where: {
      ...ofVisits,
      OR: [{ description: { not: ANONYMISED_WORK } }, { undoneReason: { not: null } }],
    },
    data: { description: ANONYMISED_WORK, undoneReason: null },
  });

  // A label typed by staff can name a person: it becomes "Unit " and the first 12 hex digits of the unit's
  // own id (unique in practice, and within the 20 letters a label may have).
  await store.$executeRaw`
    update "property_units"
       set "label" = 'Unit ' || left(replace("id"::text, '-', ''), 12)
     where "propertyId" in (${properties})
       and "label" <> 'Unit ' || left(replace("id"::text, '-', ''), 12)`;
  await store.propertyUnit.updateMany({
    where: { ...ofProperties, archivedAt: null },
    data: { archivedAt: now },
  });
}

/**
 * The job part of the customer's data export: each visit of the customer's properties (date, status, arrival
 * and completion times, and the work done), how many private report links there are, and the route moves of the
 * customer's rounds (status, days and teams, minutes saved, start date, the staff note and when it was made).
 * Photos, signatures, signers' names, visit notes and link hashes are left out.
 */
export async function jobExportFor(
  store: Pick<Db, "visit" | "reportLink" | "routeMove">,
  customerId: string,
) {
  const visits = await store.visit.findMany({
    where: { property: { customerId } },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    select: {
      propertyId: true,
      date: true,
      status: true,
      arrivedAt: true,
      completedAt: true,
      items: {
        where: { done: true },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: { description: true },
      },
    },
  });
  const jobReportLinks = await store.reportLink.count({
    where: { visit: { property: { customerId } } },
  });
  const moves = await store.routeMove.findMany({
    where: { round: { property: { customerId } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      roundId: true,
      status: true,
      fromWeekday: true,
      toWeekday: true,
      fromTeamId: true,
      toTeamId: true,
      savedMinutes: true,
      effectiveDate: true,
      note: true,
      createdAt: true,
    },
  });
  return {
    visits: visits.map((v) => ({
      propertyId: v.propertyId,
      date: toDateString(v.date),
      status: v.status,
      arrivedAt: v.arrivedAt,
      completedAt: v.completedAt,
      workDone: v.items.map((i) => i.description),
    })),
    jobReportLinks,
    routeMoves: moves.map((m) => ({
      ...m,
      effectiveDate: m.effectiveDate ? toDateString(m.effectiveDate) : null,
    })),
  };
}
