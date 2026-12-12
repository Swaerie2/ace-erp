import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { JOB_MESSAGES } from "../jobs/store";
import { crew, makeJobProperty, manager } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { ROUTE_MESSAGES } from "./labels";
import { listWalkOverrides, readWalkOverrides, setWalkOverride, walkKey } from "./walk";

describe.skipIf(!dbTestsEnabled)("walk overrides", () => {
  it("keeps one row per pair whichever way round the two are given", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      await setWalkOverride(tx, manager, b.propertyId, a.propertyId, false);
      const rows = await tx.walkOverride.findMany({
        where: { propertyAId: { in: [a.propertyId, b.propertyId] } },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ walkable: false });
      expect(rows[0]!.propertyAId < rows[0]!.propertyBId).toBe(true);
      const map = await readWalkOverrides(tx);
      expect(map.get(walkKey(a.propertyId, b.propertyId))).toBe(false);
    });
  });

  it("removes the override when set back to automatic", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, null);
      expect((await readWalkOverrides(tx)).has(walkKey(a.propertyId, b.propertyId))).toBe(false);
    });
  });

  it("writes nothing when nothing changes", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, null);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      const before = await tx.auditLog.count({ where: { action: "route.walk_override_set" } });
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      expect(await tx.auditLog.count({ where: { action: "route.walk_override_set" } })).toBe(
        before,
      );
    });
  });

  it("refuses one property twice, an archived property, and crew", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await expect(setWalkOverride(tx, manager, a.propertyId, a.propertyId, true)).rejects.toThrow(
        ROUTE_MESSAGES.samePlace,
      );
      await expect(
        setWalkOverride(tx, crew, a.propertyId, b.propertyId, true),
      ).rejects.toBeInstanceOf(ForbiddenError);
      await tx.property.update({ where: { id: b.propertyId }, data: { archivedAt: new Date() } });
      await expect(setWalkOverride(tx, manager, a.propertyId, b.propertyId, true)).rejects.toThrow(
        JOB_MESSAGES.propertyNotFound,
      );
      await expect(
        setWalkOverride(tx, manager, a.propertyId, "not-an-id", true),
      ).rejects.toBeInstanceOf(DomainError);
    });
  });

  it("lists the overrides with names for both properties", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      const rows = (await listWalkOverrides(tx, manager)).filter(
        (r) => r.propertyAId === a.propertyId || r.propertyBId === a.propertyId,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.walkable).toBe(true);
      expect(rows[0]!.aName).toContain("ZZ E2E");
      expect(rows[0]!.bName).toContain("ZZ E2E");
      await expect(listWalkOverrides(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
