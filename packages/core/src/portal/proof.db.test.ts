import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { makeTeam, makeVisit } from "../jobs/test-helpers";
import { JOB_REPORT_PDF_NAME } from "./email/templates";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  checkPortalReportPhoto,
  getPortalReport,
  hasPortalProperties,
  listPortalProof,
  listPortalPropertyJobs,
} from "./proof";
import { asPortal, makeClient, scopeOf } from "./test-helpers";

// Every proof call runs as the ace_portal role, so a column the role is not granted fails loudly.
// Made-up data only, always rolled back. "Today" is 2099-06-15 in every test.

type Tx = Prisma.TransactionClient;

const NOW = new Date(Date.UTC(2099, 5, 15, 8, 0));

/** A finished job on `date` with two work items; with `undone`, the second was not done. */
async function finishedJob(
  tx: Tx,
  propertyId: string,
  teamId: string,
  date: string,
  opts: { undone?: boolean } = {},
): Promise<string> {
  const id = await makeVisit(tx, {
    propertyId,
    teamId,
    date,
    items: ["ZZ E2E Mow", "ZZ E2E Edge"],
  });
  await tx.visitItem.updateMany({ where: { visitId: id }, data: { done: true } });
  if (opts.undone) {
    await tx.visitItem.updateMany({
      where: { visitId: id, sortOrder: 2 },
      data: { done: false, undoneReason: "ZZ E2E rain" },
    });
  }
  await tx.visit.update({
    where: { id },
    data: {
      status: "COMPLETED",
      arrivedAt: new Date(`${date}T08:00:00.000Z`),
      completedAt: new Date(`${date}T09:00:00.000Z`),
    },
    select: { id: true },
  });
  return id;
}

async function addPhoto(
  tx: Tx,
  visitId: string,
  phase: "BEFORE" | "AFTER" | "NOT_DONE",
  opts: { uploading?: boolean } = {},
): Promise<string> {
  const photo = await tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      phase,
      state: opts.uploading ? "UPLOADING" : "STORED",
      byteSize: 200_000,
      thumbSize: 20_000,
      width: 1600,
      height: 1200,
    },
    select: { id: true },
  });
  return photo.id;
}

describe.skipIf(!dbTestsEnabled)("portal proof of service", () => {
  it("lists a client's own finished jobs, newest first, and nothing of another client or unfinished", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const other = await makeClient(tx);
      const older = await finishedJob(tx, mine.propertyId, team, "2099-06-01");
      const newer = await finishedJob(tx, mine.propertyId, team, "2099-06-08", { undone: true });
      // One date each: a property has at most one visit per team and day.
      const unfinished = ["PLANNED", "IN_PROGRESS", "MISSED", "SKIPPED", "CANCELLED"] as const;
      for (const [i, status] of unfinished.entries()) {
        await makeVisit(tx, {
          propertyId: mine.propertyId,
          teamId: team,
          date: `2099-06-0${i + 2}`,
          status,
        });
      }
      await finishedJob(tx, other.propertyId, team, "2099-06-05");

      const scope = await scopeOf(tx, mine.email);
      const proof = await asPortal(tx, () => listPortalProof(tx, scope, NOW));
      expect(proof.groups).toHaveLength(1);
      expect(proof.groups[0]?.customerId).toBe(mine.customerId);
      const property = proof.groups[0]?.properties[0];
      expect(property?.jobCount).toBe(2);
      expect(property?.jobs).toEqual([
        { visitId: newer, date: "2099-06-08", someNotDone: true },
        { visitId: older, date: "2099-06-01", someNotDone: false },
      ]);
    });
  });

  it("shows only the 5 newest jobs on the list and pages the rest on the property page", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const ids: string[] = [];
      for (let day = 1; day <= 7; day++) {
        ids.push(await finishedJob(tx, mine.propertyId, team, `2099-05-0${day}`));
      }
      const scope = await scopeOf(tx, mine.email);
      const proof = await asPortal(tx, () => listPortalProof(tx, scope, NOW));
      const property = proof.groups[0]?.properties[0];
      expect(property?.jobCount).toBe(7);
      expect(property?.jobs.map((j) => j.visitId)).toEqual(ids.slice(2).reverse());

      const page1 = await asPortal(tx, () =>
        listPortalPropertyJobs(tx, scope, mine.propertyId, { page: 1, perPage: 4 }),
      );
      expect(page1?.jobs.map((j) => j.visitId)).toEqual(ids.slice(3).reverse());
      expect(page1?.hasMore).toBe(true);
      const page2 = await asPortal(tx, () =>
        listPortalPropertyJobs(tx, scope, mine.propertyId, { page: 2, perPage: 4 }),
      );
      expect(page2?.jobs.map((j) => j.visitId)).toEqual(ids.slice(0, 3).reverse());
      expect(page2?.hasMore).toBe(false);
      const notANumber = await asPortal(tx, () =>
        listPortalPropertyJobs(tx, scope, mine.propertyId, { perPage: Number.NaN }),
      );
      expect(notANumber).not.toBeNull();
      expect(notANumber?.jobs.length).toBeGreaterThan(0);

      const other = await makeClient(tx);
      expect(
        await asPortal(tx, () => listPortalPropertyJobs(tx, scope, other.propertyId)),
      ).toBeNull();
      expect(await asPortal(tx, () => listPortalPropertyJobs(tx, scope, "not-a-uuid"))).toBeNull();
    });
  });

  it("shows a complex to its own contacts and its current agency only", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const oldAgency = await makeClient(tx, { name: "ZZ E2E Old Agency" });
      const newAgency = await makeClient(tx, { name: "ZZ E2E New Agency" });
      const complex = await makeClient(tx, { managedById: oldAgency.customerId });
      const job = await finishedJob(tx, complex.propertyId, team, "2099-06-01");

      const jobIds = async (email: string) => {
        const scope = await scopeOf(tx, email);
        const proof = await asPortal(tx, () => listPortalProof(tx, scope, NOW));
        return proof.groups.flatMap((g) =>
          g.properties.flatMap((p) => p.jobs.map((j) => j.visitId)),
        );
      };
      expect(await jobIds(complex.email)).toEqual([job]);
      expect(await jobIds(oldAgency.email)).toEqual([job]);
      expect(await jobIds(newAgency.email)).toEqual([]);

      await tx.customer.update({
        where: { id: complex.customerId },
        data: { managedById: newAgency.customerId },
        select: { id: true },
      });
      expect(await jobIds(oldAgency.email)).toEqual([]);
      expect(await jobIds(newAgency.email)).toEqual([job]);
      const newScope = await scopeOf(tx, newAgency.email);
      const proof = await asPortal(tx, () => listPortalProof(tx, newScope, NOW));
      expect(proof.groups.find((g) => g.customerId === complex.customerId)?.managed).toBe(true);
    });
  });

  it("follows an agency move on the report, photo and property page", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const oldAgency = await makeClient(tx, { name: "ZZ E2E Old Agency" });
      const newAgency = await makeClient(tx, { name: "ZZ E2E New Agency" });
      const complex = await makeClient(tx, { managedById: oldAgency.customerId });
      const job = await finishedJob(tx, complex.propertyId, team, "2099-06-01");
      const photo = await addPhoto(tx, job, "BEFORE");

      // [report found, photo allowed, property page found] for the email's current scope.
      const reach = async (email: string) => {
        const scope = await scopeOf(tx, email);
        return asPortal(tx, async () => [
          (await getPortalReport(tx, scope, job)) !== null,
          await checkPortalReportPhoto(tx, scope, job, photo),
          (await listPortalPropertyJobs(tx, scope, complex.propertyId)) !== null,
        ]);
      };
      expect(await reach(oldAgency.email)).toEqual([true, true, true]);
      expect(await reach(newAgency.email)).toEqual([false, false, false]);

      await tx.customer.update({
        where: { id: complex.customerId },
        data: { managedById: newAgency.customerId },
        select: { id: true },
      });
      expect(await reach(oldAgency.email)).toEqual([false, false, false]);
      expect(await reach(newAgency.email)).toEqual([true, true, true]);
    });
  });

  it("gives the earliest planned or started visit within 28 days as the next visit", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      await finishedJob(tx, mine.propertyId, team, "2099-06-01");
      const nextOf = async () => {
        const scope = await scopeOf(tx, mine.email);
        const proof = await asPortal(tx, () => listPortalProof(tx, scope, NOW));
        return proof.groups[0]?.properties[0]?.nextVisit;
      };
      expect(await nextOf()).toBeNull();

      // 28 days ahead is outside the window; yesterday is in the past; missed and skipped do not count.
      await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-07-13" });
      await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-06-14" });
      await makeVisit(tx, {
        propertyId: mine.propertyId,
        teamId: team,
        date: "2099-06-16",
        status: "MISSED",
      });
      await makeVisit(tx, {
        propertyId: mine.propertyId,
        teamId: team,
        date: "2099-06-17",
        status: "SKIPPED",
      });
      expect(await nextOf()).toBeNull();

      const planned = await makeVisit(tx, {
        propertyId: mine.propertyId,
        teamId: team,
        date: "2099-07-12",
      });
      expect(await nextOf()).toBe("2099-07-12");
      await makeVisit(tx, {
        propertyId: mine.propertyId,
        teamId: team,
        date: "2099-06-15",
        status: "IN_PROGRESS",
      });
      expect(await nextOf()).toBe("2099-06-15");

      // A visit moved on the week board is followed.
      await tx.visit.update({
        where: { id: planned },
        data: { date: new Date("2099-06-10T00:00:00.000Z") },
        select: { id: true },
      });
      expect(await nextOf()).toBe("2099-06-15");

      // An archived property never has a next visit.
      await tx.property.update({
        where: { id: mine.propertyId },
        data: { archivedAt: new Date() },
        select: { id: true },
      });
      expect(await nextOf()).toBeNull();
    });
  });

  it("opens a finished in-scope report and refuses everything else", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const other = await makeClient(tx);
      const job = await finishedJob(tx, mine.propertyId, team, "2099-06-10");
      const planned = await makeVisit(tx, {
        propertyId: mine.propertyId,
        teamId: team,
        date: "2099-06-20",
      });
      const theirs = await finishedJob(tx, other.propertyId, team, "2099-06-10");
      const scope = await scopeOf(tx, mine.email);

      const report = await asPortal(tx, () => getPortalReport(tx, scope, job.toUpperCase()));
      expect(report?.pdfName).toBe(JOB_REPORT_PDF_NAME("2099-06-10"));
      expect(report?.doc.unitCount).toBeNull();
      for (const id of [planned, theirs, "not-a-uuid", randomUUID()]) {
        expect(await asPortal(tx, () => getPortalReport(tx, scope, id))).toBeNull();
      }

      await tx.customer.update({
        where: { id: mine.customerId },
        data: { anonymisedAt: new Date() },
        select: { id: true },
      });
      expect(await asPortal(tx, () => getPortalReport(tx, scope, job))).toBeNull();
      expect(await asPortal(tx, () => hasPortalProperties(tx, scope))).toBe(false);
      expect((await asPortal(tx, () => listPortalProof(tx, scope, NOW))).groups).toEqual([]);
    });
  });

  it("shows nothing of a customer archived after the scope was taken", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const job = await finishedJob(tx, mine.propertyId, team, "2099-06-10");
      const photo = await addPhoto(tx, job, "BEFORE");
      // Taken first: loadPortalScope already drops archived customers, so only `inScope` can refuse here.
      const scope = await scopeOf(tx, mine.email);
      await tx.customer.update({
        where: { id: mine.customerId },
        data: { status: "ARCHIVED", archivedAt: new Date() },
        select: { id: true },
      });

      await asPortal(tx, async () => {
        expect((await listPortalProof(tx, scope, NOW)).groups).toEqual([]);
        expect(await getPortalReport(tx, scope, job)).toBeNull();
        expect(await checkPortalReportPhoto(tx, scope, job, photo)).toBe(false);
        expect(await listPortalPropertyJobs(tx, scope, mine.propertyId)).toBeNull();
        expect(await hasPortalProperties(tx, scope)).toBe(false);
      });
    });
  });

  it("allows only stored before and after photos of an in-scope finished job with photos kept", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const other = await makeClient(tx);
      const job = await finishedJob(tx, mine.propertyId, team, "2099-06-10");
      const before = await addPhoto(tx, job, "BEFORE");
      const after = await addPhoto(tx, job, "AFTER");
      const notDone = await addPhoto(tx, job, "NOT_DONE");
      const uploading = await addPhoto(tx, job, "BEFORE", { uploading: true });
      const theirJob = await finishedJob(tx, other.propertyId, team, "2099-06-10");
      const theirPhoto = await addPhoto(tx, theirJob, "BEFORE");
      const scope = await scopeOf(tx, mine.email);
      const check = (visitId: string, photoId: string) =>
        asPortal(tx, () => checkPortalReportPhoto(tx, scope, visitId, photoId));

      expect(await check(job, before)).toBe(true);
      expect(await check(job, after.toUpperCase())).toBe(true);
      expect(await check(job, notDone)).toBe(false);
      expect(await check(job, uploading)).toBe(false);
      expect(await check(job, theirPhoto)).toBe(false);
      expect(await check(theirJob, theirPhoto)).toBe(false);
      expect(await check(job, "not-a-uuid")).toBe(false);
      expect(await check("not-a-uuid", before)).toBe(false);

      await tx.visit.update({
        where: { id: job },
        data: { mediaRemovedAt: new Date() },
        select: { id: true },
      });
      expect(await check(job, before)).toBe(false);
    });
  });

  it("says whether the person has any property to show", async () => {
    await withRollback(async (tx) => {
      const mine = await makeClient(tx);
      const scope = await scopeOf(tx, mine.email);
      expect(await asPortal(tx, () => hasPortalProperties(tx, scope))).toBe(true);
    });
  });

  it("says no property when the scope's customers have none left", async () => {
    await withRollback(async (tx) => {
      const a = await makeClient(tx);
      const b = await makeClient(tx);
      const scopeA = await scopeOf(tx, a.email);
      // An archived property still counts, so move A's only property to B instead.
      await tx.property.update({
        where: { id: a.propertyId },
        data: { customerId: b.customerId },
        select: { id: true },
      });
      expect(await asPortal(tx, () => hasPortalProperties(tx, scopeA))).toBe(false);
      expect((await asPortal(tx, () => listPortalProof(tx, scopeA, NOW))).groups).toEqual([]);
    });
  });

  it("lets only the portal login run the next-visit lookup, which returns dates only", async () => {
    await withRollback(async (tx) => {
      const cols = await tx.$queryRaw<{ name: string }[]>`
        select unnest(p.proargnames) as name
          from pg_proc p where p.proname = 'portal_next_visits'`;
      expect(cols.map((c) => c.name)).toEqual([
        "property_ids",
        "from_date",
        "property_id",
        "next_date",
      ]);
      const roles = await tx.$queryRaw<{ rolname: string }[]>`
        select rolname from pg_roles where rolname in ('anon', 'authenticated')`;
      for (const { rolname } of roles) {
        const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
          select has_function_privilege(${rolname}, 'public.portal_next_visits(uuid[], date)', 'execute') as allowed`;
        expect(row?.allowed, rolname).toBe(false);
      }
      const [portal] = await tx.$queryRaw<{ allowed: boolean }[]>`
        select has_function_privilege('ace_portal', 'public.portal_next_visits(uuid[], date)', 'execute') as allowed`;
      expect(portal?.allowed).toBe(true);
    });
  });
});
