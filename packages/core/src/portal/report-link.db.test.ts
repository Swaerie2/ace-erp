import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { createReportLink } from "../jobs/links";
import type { PhotoPhaseValue } from "../jobs/labels";
import { loadJobReport } from "../jobs/report";
import { makeJobProperty, makeTeam, makeVisit, manager } from "../jobs/test-helpers";
import { generateLinkToken } from "../quotes/token";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { checkReportPhotoViaLink, getReportViaLink, recordReportLinkView } from "./report-link";
import { readPortalReportRows } from "./report-read";
import { asPortal } from "./test-helpers";

// Links are made with the staff function (normal login); every portal-side call runs as the ace_portal role,
// so a column the role is not granted fails loudly. Made-up data only, always rolled back.

type Tx = Prisma.TransactionClient;

const sha = (token: string) => createHash("sha256").update(token).digest("hex");
const at = (minute: number) => new Date(Date.UTC(2099, 5, 15, 8, minute));
const SIGNATURE = [Array.from({ length: 8 }, (_, i) => [10 + i * 10, 20 + i * 5])];

async function addPhoto(
  tx: Tx,
  visitId: string,
  phase: PhotoPhaseValue,
  opts: { unitId?: string | null; uploading?: boolean; minute: number },
): Promise<string> {
  const photo = await tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      unitId: opts.unitId ?? null,
      phase,
      state: opts.uploading ? "UPLOADING" : "STORED",
      byteSize: 200_000,
      thumbSize: 20_000 + opts.minute,
      width: 1600,
      height: 1200,
      createdAt: at(opts.minute),
    },
    select: { id: true },
  });
  return photo.id;
}

/**
 * A completed job at a complex with units 10, 2, an archived 7 (used by this job) and an archived 99 (not
 * used), with a note, items, a correction, a unit note, both sign-offs and photos; and a live link to it.
 */
async function linkedComplexJob(tx: Tx) {
  const team = await makeTeam(tx);
  const { customerId, propertyId } = await makeJobProperty(tx, { isComplex: true });
  await tx.property.update({
    where: { id: propertyId },
    data: { label: "ZZ E2E Complex", addressLine1: "12 Made Up Street", suburb: "Testville" },
    select: { id: true },
  });
  const unit = (label: string, archived = false) =>
    tx.propertyUnit
      .create({
        data: { propertyId, label, ...(archived ? { archivedAt: new Date() } : {}) },
        select: { id: true },
      })
      .then((u) => u.id);
  await unit("10");
  const u2 = await unit("2");
  const u7 = await unit("7", true);
  await unit("99", true);
  const visitId = await makeVisit(tx, {
    propertyId,
    teamId: team,
    date: "2099-06-15",
    items: ["ZZ E2E Mow", "ZZ E2E Edge"],
  });
  await tx.visit.update({
    where: { id: visitId },
    data: {
      status: "COMPLETED",
      arrivedAt: at(0),
      completedAt: at(85),
      note: "ZZ E2E note",
      notDoneNote: "ZZ E2E staff only",
    },
    select: { id: true },
  });
  const items = await tx.visitItem.findMany({
    where: { visitId },
    orderBy: { sortOrder: "asc" },
    select: { id: true },
  });
  await tx.visitItem.update({ where: { id: items[0]!.id }, data: { done: true } });
  await tx.visitItem.update({
    where: { id: items[1]!.id },
    data: { done: false, undoneReason: "ZZ E2E wet" },
  });
  const photos = {
    commonBefore: await addPhoto(tx, visitId, "BEFORE", { minute: 1 }),
    commonAfter: await addPhoto(tx, visitId, "AFTER", { minute: 2 }),
    unit2Before: await addPhoto(tx, visitId, "BEFORE", { unitId: u2, minute: 3 }),
    unit7After: await addPhoto(tx, visitId, "AFTER", { unitId: u7, minute: 4 }),
    uploading: await addPhoto(tx, visitId, "AFTER", { minute: 5, uploading: true }),
  };
  await tx.visitUnitNote.create({ data: { visitId, unitId: u2, reason: "ZZ E2E gate locked" } });
  await tx.visitSignOff.createMany({
    data: [
      { visitId, kind: "TEAM", name: "ZZ E2E Team Signer", strokes: SIGNATURE },
      { visitId, kind: "SITE", name: "ZZ E2E Site Signer", strokes: SIGNATURE },
    ],
  });
  await tx.visitCorrection.create({
    data: { visitId, text: "ZZ E2E correction", createdById: manager.id, createdAt: at(200) },
  });
  const now = new Date();
  const link = await createReportLink(tx, manager, visitId, now);
  return { customerId, propertyId, visitId, photos, token: link.token, expiresAt: link.expiresAt };
}

/** A second completed job (a house) with one stored photo, and its own live link. */
async function linkedHouseJob(tx: Tx) {
  const team = await makeTeam(tx);
  const { customerId, propertyId } = await makeJobProperty(tx);
  const visitId = await makeVisit(tx, {
    propertyId,
    teamId: team,
    date: "2099-06-16",
    status: "COMPLETED",
  });
  const photo = await addPhoto(tx, visitId, "BEFORE", { minute: 10 });
  const link = await createReportLink(tx, manager, visitId);
  return { customerId, visitId, photo, token: link.token };
}

describe.skipIf(!dbTestsEnabled)("private job report links, portal side, run as ace_portal", () => {
  it("builds the report like the email, except the unit count, for a complex with an archived unit", async () => {
    await withRollback(async (tx) => {
      const job = await linkedComplexJob(tx);
      const staff = await loadJobReport(tx, manager, job.visitId);
      const view = await asPortal(tx, () => getReportViaLink(tx, job.token));
      expect(view).not.toBeNull();
      expect(staff?.doc.unitCount).toBe(3);
      expect(view?.doc).toEqual({ ...staff?.doc, unitCount: null });
      expect(view?.doc.groups.map((g) => g.title)).toEqual(["Common area", "Unit 2", "Unit 7"]);
      expect(view?.doc.note).toBe("ZZ E2E note");
      expect(view?.doc.mediaRemoved).toBe(false);
      expect(view?.pdfName).toBe("ACE-job-report-2099-06-15.pdf");
      expect(Object.fromEntries(view?.photoSizes ?? [])).toEqual(
        Object.fromEntries(staff?.photoSizes ?? []),
      );
      expect(view?.photoSizes.has(job.photos.uploading)).toBe(false);
      const text = JSON.stringify(view);
      expect(text).not.toContain("ZZ E2E staff only");
      expect(text).not.toContain(job.customerId);
    });
  });

  it("reads the business phone, email and website as ace_portal", async () => {
    await withRollback(async (tx) => {
      const contact = {
        phone: "082 000 0000",
        email: "zz-e2e@example.com",
        website: "example.com",
      };
      await tx.quoteWording.update({ where: { id: "singleton" }, data: contact });
      const job = await linkedComplexJob(tx);
      const rows = await asPortal(tx, () => readPortalReportRows(tx, { id: job.visitId }));
      expect(rows?.contact).toEqual(contact);
      const view = await asPortal(tx, () => getReportViaLink(tx, job.token));
      expect(view?.doc.contact).toEqual(contact);
    });
  });

  it("gives the same null for every kind of bad token, a job that is not completed, or an inactive customer", async () => {
    await withRollback(async (tx) => {
      const job = await linkedComplexJob(tx);
      const revoked = await linkedHouseJob(tx);
      await tx.reportLink.updateMany({
        where: { tokenHash: sha(revoked.token) },
        data: { revokedAt: new Date() },
      });
      const reopened = await linkedHouseJob(tx);
      await tx.visit.update({
        where: { id: reopened.visitId },
        data: { status: "IN_PROGRESS" },
        select: { id: true },
      });
      const archived = await linkedHouseJob(tx);
      await tx.customer.update({
        where: { id: archived.customerId },
        data: { status: "ARCHIVED", archivedAt: new Date() },
        select: { id: true },
      });
      const anonymised = await linkedHouseJob(tx);
      await tx.customer.update({
        where: { id: anonymised.customerId },
        data: { anonymisedAt: new Date() },
        select: { id: true },
      });
      const variants = [
        job.token.toUpperCase(),
        `${job.token} `,
        ` ${job.token}`,
        job.token.slice(0, 42),
        `${job.token}A`,
        "",
        "not a token",
        generateLinkToken(),
      ].filter((v) => v !== job.token);

      await asPortal(tx, async () => {
        expect(await getReportViaLink(tx, job.token)).not.toBeNull();
        expect(
          await getReportViaLink(tx, job.token, new Date(job.expiresAt.getTime() - 1)),
        ).not.toBeNull();
        expect(await getReportViaLink(tx, job.token, job.expiresAt)).toBeNull();
        for (const v of variants) expect(await getReportViaLink(tx, v), v).toBeNull();
        for (const other of [revoked, reopened, archived, anonymised]) {
          expect(await getReportViaLink(tx, other.token)).toBeNull();
          expect(await checkReportPhotoViaLink(tx, other.token, other.photo)).toBe(false);
          await recordReportLinkView(tx, other.token);
        }
      });
      const viewed = await tx.reportLink.count({
        where: {
          visitId: {
            in: [revoked.visitId, reopened.visitId, archived.visitId, anonymised.visitId],
          },
          OR: [{ firstViewedAt: { not: null } }, { lastViewedAt: { not: null } }],
        },
      });
      expect(viewed).toBe(0);
    });
  });

  it("serves only a stored before or after photo of the link's own job, while its media is kept", async () => {
    await withRollback(async (tx) => {
      const job = await linkedComplexJob(tx);
      const other = await linkedHouseJob(tx);
      await asPortal(tx, async () => {
        expect(await checkReportPhotoViaLink(tx, job.token, job.photos.commonBefore)).toBe(true);
        expect(
          await checkReportPhotoViaLink(tx, job.token, job.photos.unit7After.toUpperCase()),
        ).toBe(true);
        // Another job's photo, through this job's link, and the reverse.
        expect(await checkReportPhotoViaLink(tx, job.token, other.photo)).toBe(false);
        expect(await checkReportPhotoViaLink(tx, other.token, job.photos.commonBefore)).toBe(false);
        expect(await checkReportPhotoViaLink(tx, other.token, other.photo)).toBe(true);
        // Not stored yet, unknown, malformed, or a bad token.
        expect(await checkReportPhotoViaLink(tx, job.token, job.photos.uploading)).toBe(false);
        expect(await checkReportPhotoViaLink(tx, job.token, randomUUID())).toBe(false);
        expect(await checkReportPhotoViaLink(tx, job.token, "not-an-id")).toBe(false);
        expect(
          await checkReportPhotoViaLink(tx, generateLinkToken(), job.photos.commonBefore),
        ).toBe(false);
      });
      await tx.visit.update({
        where: { id: job.visitId },
        data: { mediaRemovedAt: new Date() },
        select: { id: true },
      });
      await asPortal(tx, async () => {
        expect(await checkReportPhotoViaLink(tx, job.token, job.photos.commonBefore)).toBe(false);
      });
    });
  });

  it("says the photos were removed, from the same builder, once retention ran", async () => {
    await withRollback(async (tx) => {
      const job = await linkedComplexJob(tx);
      await tx.visitPhoto.deleteMany({ where: { visitId: job.visitId } });
      await tx.visitSignOff.updateMany({
        where: { visitId: job.visitId },
        data: { strokes: Prisma.DbNull },
      });
      await tx.visit.update({
        where: { id: job.visitId },
        data: { mediaRemovedAt: new Date() },
        select: { id: true },
      });
      const staff = await loadJobReport(tx, manager, job.visitId);
      const view = await asPortal(tx, () => getReportViaLink(tx, job.token));
      expect(view?.doc).toEqual({ ...staff?.doc, unitCount: null });
      expect(view?.doc.mediaRemoved).toBe(true);
      expect(view?.doc.photoCount).toBe(0);
      expect(view?.photoSizes.size).toBe(0);
      // The unit note keeps unit 2 in the list; the signers' names stay, their strokes are gone.
      expect(view?.doc.groups.map((g) => g.title)).toEqual(["Unit 2"]);
      expect(view?.doc.teamSigner).toEqual({ name: "ZZ E2E Team Signer", strokes: null });
    });
  });

  it("notes the first view once and only moves the last view forward", async () => {
    await withRollback(async (tx) => {
      const job = await linkedComplexJob(tx);
      const t1 = new Date(Date.now() + 1000);
      const t2 = new Date(Date.now() + 2000);
      await asPortal(tx, async () => {
        await recordReportLinkView(tx, job.token, t2);
        await recordReportLinkView(tx, job.token, t1);
      });
      const row = await tx.reportLink.findUniqueOrThrow({
        where: { tokenHash: sha(job.token) },
        select: { firstViewedAt: true, lastViewedAt: true },
      });
      expect(row).toEqual({ firstViewedAt: t2, lastViewedAt: t2 });
      const audit = await tx.auditLog.count({
        where: { entityId: job.visitId, action: { contains: "view" } },
      });
      expect(audit).toBe(0);
    });
  });
});
