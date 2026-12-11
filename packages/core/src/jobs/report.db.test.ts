import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import type { PhotoPhaseValue } from "./labels";
import { loadJobReport } from "./report";
import { crew, makeJobProperty, makeTeam, makeVisit, manager, owner } from "./test-helpers";

// Made-up data only, inside a transaction that is always rolled back.

type Tx = Prisma.TransactionClient;

const SIGNATURE = [Array.from({ length: 8 }, (_, i) => [10 + i * 10, 20 + i * 5])];
const CONTACT = { phone: "082 000 0000", email: "zz-e2e@example.com", website: "example.com" };

async function addPhoto(
  tx: Tx,
  visitId: string,
  phase: PhotoPhaseValue,
  opts: { unitId?: string | null; uploading?: boolean; createdAt: Date; thumbSize?: number },
): Promise<string> {
  const photo = await tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      unitId: opts.unitId ?? null,
      phase,
      state: opts.uploading ? "UPLOADING" : "STORED",
      byteSize: 200_000,
      thumbSize: opts.thumbSize ?? 20_000,
      width: 1600,
      height: 1200,
      createdAt: opts.createdAt,
    },
    select: { id: true },
  });
  return photo.id;
}

const at = (minute: number) => new Date(Date.UTC(2099, 5, 15, 8, minute));

/** A completed job at a complex with units 10, 2 and an archived 7 (used by this job), and one more visit. */
async function setUp(tx: Tx) {
  const team = await makeTeam(tx);
  const { propertyId } = await makeJobProperty(tx, { isComplex: true });
  await tx.property.update({
    where: { id: propertyId },
    data: { label: "ZZ E2E Complex", addressLine1: "12 Made Up Street", suburb: "Testville" },
  });
  const unit = (label: string, archived = false) =>
    tx.propertyUnit
      .create({
        data: { propertyId, label, ...(archived ? { archivedAt: new Date() } : {}) },
        select: { id: true },
      })
      .then((u) => u.id);
  const u10 = await unit("10");
  const u2 = await unit("2");
  const u7 = await unit("7", true);
  await unit("99", true); // archived and unused: not counted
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
      siteNoSignReason: "DECLINED",
    },
  });
  const items = await tx.visitItem.findMany({
    where: { visitId },
    orderBy: { sortOrder: "asc" },
    select: { id: true },
  });
  await tx.visitItem.update({ where: { id: items[0]!.id }, data: { done: true } });
  await tx.visitItem.update({
    where: { id: items[1]!.id },
    data: { done: false, undoneReason: "ZZ E2E too wet" },
  });
  await tx.visitSignOff.create({
    data: { visitId, kind: "TEAM", name: "ZZ E2E Sipho Field", strokes: SIGNATURE },
  });
  await tx.visitCorrection.create({
    data: { visitId, text: "ZZ E2E correction", createdById: randomUUID() },
  });
  await tx.visitUnitNote.create({
    data: { visitId, unitId: u2, reason: "ZZ E2E tenant refused entry" },
  });
  const photos = {
    commonAfter: await addPhoto(tx, visitId, "AFTER", { createdAt: at(80) }),
    commonBefore: await addPhoto(tx, visitId, "BEFORE", { createdAt: at(5), thumbSize: 12_345 }),
    u10Before: await addPhoto(tx, visitId, "BEFORE", { unitId: u10, createdAt: at(10) }),
    u10After: await addPhoto(tx, visitId, "AFTER", { unitId: u10, createdAt: at(70) }),
    u2Before: await addPhoto(tx, visitId, "BEFORE", { unitId: u2, createdAt: at(12) }),
    u7After: await addPhoto(tx, visitId, "AFTER", { unitId: u7, createdAt: at(72) }),
    uploading: await addPhoto(tx, visitId, "AFTER", {
      unitId: u2,
      createdAt: at(75),
      uploading: true,
    }),
    notDone: await addPhoto(tx, visitId, "NOT_DONE", { createdAt: at(1) }),
  };
  return { visitId, photos };
}

describe.skipIf(!dbTestsEnabled)("loadJobReport", () => {
  it("builds the report of a stored job for owner and manager", () =>
    withRollback(async (tx) => {
      const { visitId, photos } = await setUp(tx);
      for (const actor of [owner, manager]) {
        const loaded = await loadJobReport(tx, actor, visitId.toUpperCase());
        expect(loaded).not.toBeNull();
        const { doc, photoSizes } = loaded!;
        expect(doc.propertyLabel).toBe("ZZ E2E Complex");
        expect(doc.address).toBe("12 Made Up Street, Testville");
        expect(doc.dateLabel).toBe("15 Jun 2099");
        expect(doc.arrivedLabel).toBe("10:00");
        expect(doc.completedLabel).toBe("11:25");
        expect(doc.timeOnSite).toBe("1 h 25 min");
        expect(doc.done).toEqual(["ZZ E2E Mow"]);
        expect(doc.notDone).toEqual([{ description: "ZZ E2E Edge", reason: "ZZ E2E too wet" }]);
        expect(doc.note).toBe("ZZ E2E note");
        expect(doc.corrections.map((c) => c.text)).toEqual(["ZZ E2E correction"]);
        expect(doc.teamSigner).toEqual({ name: "ZZ E2E Sipho Field", strokes: SIGNATURE });
        expect(doc.siteSigner).toEqual({ reason: "Declined to sign" });
        expect(doc.unitCount).toBe(3);
        expect(doc.photoCount).toBe(6);
        expect(doc.mediaRemoved).toBe(false);
        expect(
          doc.groups.map((g) => ({
            title: g.title,
            note: g.note ?? null,
            before: g.before.map((p) => p.photoId),
            after: g.after.map((p) => p.photoId),
          })),
        ).toEqual([
          {
            title: "Common area",
            note: null,
            before: [photos.commonBefore],
            after: [photos.commonAfter],
          },
          {
            title: "Unit 2",
            note: "ZZ E2E tenant refused entry",
            before: [photos.u2Before],
            after: [],
          },
          { title: "Unit 7", note: null, before: [], after: [photos.u7After] },
          {
            title: "Unit 10",
            note: null,
            before: [photos.u10Before],
            after: [photos.u10After],
          },
        ]);
        expect(photoSizes.get(photos.commonBefore)).toBe(12_345);
        expect(photoSizes.has(photos.uploading)).toBe(false);
        expect(photoSizes.has(photos.notDone)).toBe(false);
        expect(photoSizes.size).toBe(6);
      }
    }));

  it("says when the photos were removed", () =>
    withRollback(async (tx) => {
      const { visitId } = await setUp(tx);
      await tx.visitPhoto.deleteMany({ where: { visitId } });
      await tx.visit.update({ where: { id: visitId }, data: { mediaRemovedAt: new Date() } });
      const loaded = await loadJobReport(tx, manager, visitId);
      expect(loaded?.doc.mediaRemoved).toBe(true);
      expect(loaded?.doc.photoCount).toBe(0);
      expect(loaded?.doc.groups.map((g) => g.title)).toEqual(["Unit 2"]);
    }));

  it("carries the business phone, email and website from the quote wording settings", () =>
    withRollback(async (tx) => {
      await tx.quoteWording.update({ where: { id: "singleton" }, data: CONTACT });
      const { visitId } = await setUp(tx);
      const loaded = await loadJobReport(tx, manager, visitId);
      expect(loaded?.doc.contact).toEqual(CONTACT);
    }));

  it("is null for an unknown or malformed id, and refused for crew", () =>
    withRollback(async (tx) => {
      const { visitId } = await setUp(tx);
      expect(await loadJobReport(tx, manager, randomUUID())).toBeNull();
      expect(await loadJobReport(tx, manager, "not-a-uuid")).toBeNull();
      await expect(loadJobReport(tx, crew, visitId)).rejects.toBeInstanceOf(ForbiddenError);
    }));
});
