import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { getJobSettings, updateJobSettings } from "./settings";
import { crew, makeJobProperty, makeTeam, makeVisit, manager, owner } from "./test-helpers";

type Tx = Prisma.TransactionClient;

const noSettings = (tx: Tx) => tx.jobSettings.deleteMany({});

async function photo(tx: Tx, visitId: string, state: "UPLOADING" | "STORED") {
  await tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      phase: "BEFORE",
      state,
      byteSize: 200_000,
      thumbSize: 20_000,
      width: 1600,
      height: 1200,
    },
  });
}

describe.skipIf(!dbTestsEnabled)("job settings", () => {
  it("shows the defaults, the last clean-up and the storage used, to the owner only", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      const before = await getJobSettings(tx, owner);
      expect(before.photoRetentionMonths).toBe(12);
      expect(before.lastCleanupAt).toBeNull();

      const teamId = await makeTeam(tx);
      const { propertyId } = await makeJobProperty(tx);
      const visitId = await makeVisit(tx, { propertyId, teamId, date: "2099-06-15" });
      await photo(tx, visitId, "STORED");
      await photo(tx, visitId, "STORED");
      await photo(tx, visitId, "UPLOADING");
      await tx.storageDeletion.create({ data: { objectKey: `visits/${randomUUID()}/x.jpg` } });

      const after = await getJobSettings(tx, owner);
      expect(after.storage).toEqual({
        photos: before.storage.photos + 2,
        bytes: before.storage.bytes + 440_000,
        waitingDeletion: before.storage.waitingDeletion + 1,
      });

      await expect(getJobSettings(tx, manager)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(getJobSettings(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("keeps photos for 6 or 12 months, and a save that changes nothing writes nothing", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      const audits = () =>
        tx.auditLog.findMany({
          where: { entityType: "job_settings", action: "job_settings.updated" },
          select: { after: true, actorId: true },
        });

      // 12 is already the default: no row is made.
      await updateJobSettings(tx, owner, { photoRetentionMonths: 12 });
      expect(await tx.jobSettings.count()).toBe(0);
      expect(await audits()).toEqual([]);

      await updateJobSettings(tx, owner, { photoRetentionMonths: 6 });
      const row = await tx.jobSettings.findUniqueOrThrow({ where: { id: "singleton" } });
      expect(row.photoRetentionMonths).toBe(6);
      expect(row.updatedById).toBe(owner.id);
      expect((await getJobSettings(tx, owner)).photoRetentionMonths).toBe(6);
      expect(await audits()).toEqual([{ after: { photoRetentionMonths: 6 }, actorId: owner.id }]);

      await updateJobSettings(tx, owner, { photoRetentionMonths: 6 });
      expect(await audits()).toHaveLength(1);
      const same = await tx.jobSettings.findUniqueOrThrow({ where: { id: "singleton" } });
      expect(same.updatedAt).toEqual(row.updatedAt);

      await updateJobSettings(tx, owner, { photoRetentionMonths: 12 });
      expect((await getJobSettings(tx, owner)).photoRetentionMonths).toBe(12);
      expect(await audits()).toHaveLength(2);
    });
  });

  it("refuses any other number of months, and anyone but the owner", async () => {
    await withRollback(async (tx) => {
      await noSettings(tx);
      for (const months of [0, 7, 24, 6.5, Number.NaN]) {
        const error = await updateJobSettings(tx, owner, { photoRetentionMonths: months }).then(
          () => null,
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(DomainError);
        expect((error as Error).message).toBe("Choose 6 or 12 months.");
      }
      await expect(
        updateJobSettings(tx, manager, { photoRetentionMonths: 6 }),
      ).rejects.toBeInstanceOf(ForbiddenError);
      expect(await tx.jobSettings.count()).toBe(0);
    });
  });
});
