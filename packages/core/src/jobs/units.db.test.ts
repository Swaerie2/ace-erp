import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { addProperty, auditFor } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { JOB_MESSAGES } from "./store";
import { crew, makeJobProperty, manager, owner, UNTOUCHED } from "./test-helpers";
import {
  addUnitLabels,
  addUnits,
  archiveUnit,
  listUnits,
  MAX_UNITS_PER_PROPERTY,
  setPropertyComplex,
} from "./units";

type Tx = Prisma.TransactionClient;

const ANONYMISED = "This customer has been anonymised and cannot be changed.";

const property = (tx: Tx, id: string) => tx.property.findUniqueOrThrow({ where: { id } });
const customer = (tx: Tx, id: string) => tx.customer.findUniqueOrThrow({ where: { id } });
const labels = async (tx: Tx, propertyId: string) =>
  (await listUnits(tx, manager, propertyId)).map((u) => u.label);
const unitCount = (tx: Tx, propertyId: string) => tx.propertyUnit.count({ where: { propertyId } });

/** Forgets what earlier steps wrote to the customer row, so the next step can be checked. */
const settle = (tx: Tx, customerId: string) =>
  tx.customer.update({
    where: { id: customerId },
    data: { updatedAt: UNTOUCHED },
    select: { id: true },
  });

/** Nothing was written: the customer was not even locked, and there are no more audit lines. */
async function expectUntouched(tx: Tx, customerId: string, auditLines = 0) {
  expect((await customer(tx, customerId)).updatedAt).toEqual(UNTOUCHED);
  expect(await auditFor(tx, "customer", customerId)).toHaveLength(auditLines);
}

const anonymise = (tx: Tx, customerId: string) =>
  tx.customer.update({
    where: { id: customerId },
    data: { anonymisedAt: new Date(), updatedAt: UNTOUCHED },
    select: { id: true },
  });

const archiveProperty = (tx: Tx, propertyId: string) =>
  tx.property.update({
    where: { id: propertyId },
    data: { archivedAt: new Date() },
    select: { id: true },
  });

describe.skipIf(!dbTestsEnabled)("the complex switch", () => {
  it("is turned on and off, audited on the customer", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx);
      await setPropertyComplex(tx, manager, p.propertyId, true);
      expect((await property(tx, p.propertyId)).isComplex).toBe(true);
      await setPropertyComplex(tx, owner, p.propertyId, false);
      expect((await property(tx, p.propertyId)).isComplex).toBe(false);
      const lines = await auditFor(tx, "customer", p.customerId);
      expect(lines).toHaveLength(2);
      expect(lines).toContainEqual({
        action: "customer.property_complex_changed",
        after: { propertyId: p.propertyId, isComplex: true },
        actorId: manager.id,
      });
      expect(lines).toContainEqual({
        action: "customer.property_complex_changed",
        after: { propertyId: p.propertyId, isComplex: false },
        actorId: owner.id,
      });
    });
  });

  it("writes nothing when it is already set that way", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      await setPropertyComplex(tx, manager, p.propertyId, true);
      await expectUntouched(tx, p.customerId);
    });
  });

  it("follows the customer rules for what may be changed", async () => {
    await withRollback(async (tx) => {
      // An archived customer can still be edited, like its other property details.
      const old = await makeJobProperty(tx, { status: "ARCHIVED" });
      await setPropertyComplex(tx, manager, old.propertyId, true);
      expect((await property(tx, old.propertyId)).isComplex).toBe(true);

      await expect(setPropertyComplex(tx, manager, randomUUID(), true)).rejects.toThrow(
        JOB_MESSAGES.propertyNotFound,
      );
      const gone = await makeJobProperty(tx);
      await archiveProperty(tx, gone.propertyId);
      await expect(setPropertyComplex(tx, manager, gone.propertyId, true)).rejects.toThrow(
        "This property is archived.",
      );
      const anon = await makeJobProperty(tx);
      await anonymise(tx, anon.customerId);
      await expect(setPropertyComplex(tx, manager, anon.propertyId, true)).rejects.toThrow(
        ANONYMISED,
      );
      for (const p of [gone, anon]) {
        expect((await property(tx, p.propertyId)).isComplex).toBe(false);
        await expectUntouched(tx, p.customerId);
      }
    });
  });
});

describe.skipIf(!dbTestsEnabled)("adding units", () => {
  it("reads comma or line separated labels, trimmed, without the word Unit or repeats", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      const result = await addUnits(
        tx,
        manager,
        p.propertyId,
        " Unit 12, 3 ,unit  7\r\n12\n\nUNIT 3,Unit,  unit \nPH2,ph2\nUnit Unit 40,United",
      );
      expect(result).toMatchObject({ added: 6, restored: 0 });
      const units = await listUnits(tx, owner, p.propertyId);
      expect(units.map((u) => u.label)).toEqual(["3", "7", "12", "40", "PH2", "United"]);
      // One id for each different label, in the order typed.
      const idOf = (label: string) => units.find((u) => u.label === label)?.id;
      expect(result.unitIds).toEqual(["12", "3", "7", "PH2", "40", "United"].map(idOf));
      expect(await auditFor(tx, "customer", p.customerId)).toEqual([
        {
          action: "customer.units_added",
          after: { propertyId: p.propertyId, added: 6, restored: 0 },
          actorId: manager.id,
        },
      ]);
    });
  });

  it("ignores labels that are already there and writes nothing when none are new", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      const first = await addUnits(tx, manager, p.propertyId, "1A, 2");
      await settle(tx, p.customerId);
      const again = await addUnits(tx, manager, p.propertyId, "unit 2\n1a");
      expect(again).toEqual({ added: 0, restored: 0, unitIds: [...first.unitIds].reverse() });
      const nothing = await addUnits(tx, manager, p.propertyId, " , Unit \n");
      expect(nothing).toEqual({ added: 0, restored: 0, unitIds: [] });
      await expectUntouched(tx, p.customerId, 1);
      expect(await labels(tx, p.propertyId)).toEqual(["1A", "2"]);
    });
  });

  it("restores an archived label instead of making a second one", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      const made = await addUnits(tx, manager, p.propertyId, "B4");
      const id = made.unitIds[0]!;
      await archiveUnit(tx, manager, id);
      const back = await addUnits(tx, owner, p.propertyId, "Unit b4, B5");
      expect(back).toMatchObject({ added: 1, restored: 1 });
      expect(back.unitIds[0]).toBe(id);
      expect(await unitCount(tx, p.propertyId)).toBe(2);
      expect(await labels(tx, p.propertyId)).toEqual(["B4", "B5"]);
      expect(await auditFor(tx, "customer", p.customerId)).toContainEqual({
        action: "customer.units_added",
        after: { propertyId: p.propertyId, added: 1, restored: 1 },
        actorId: owner.id,
      });
    });
  });

  it("keeps the same label apart on two properties", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      const second = await addProperty(tx, p.customerId);
      await addUnits(tx, manager, p.propertyId, "1");
      expect(await addUnits(tx, manager, second, "1")).toMatchObject({ added: 1 });
    });
  });

  it("refuses the whole list when one label is too long or has special characters", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      await expect(addUnits(tx, manager, p.propertyId, `1, ${"x".repeat(21)}`)).rejects.toThrow(
        "Keep this under 20 characters.",
      );
      await expect(addUnits(tx, manager, p.propertyId, "1, 2\t3")).rejects.toThrow(
        "Remove the special characters.",
      );
      expect(await unitCount(tx, p.propertyId)).toBe(0);
      await expectUntouched(tx, p.customerId);
      // The word Unit does not count towards the length.
      await addUnits(tx, manager, p.propertyId, `Unit ${"x".repeat(20)}`);
      expect(await labels(tx, p.propertyId)).toEqual(["x".repeat(20)]);
    });
  });

  it("holds a property to 500 units, counting restored ones and not archived ones", async () => {
    await withRollback(async (tx) => {
      expect(MAX_UNITS_PER_PROPERTY).toBe(500);
      const p = await makeJobProperty(tx, { isComplex: true });
      await tx.propertyUnit.createMany({
        data: Array.from({ length: 498 }, (_, i) => ({
          propertyId: p.propertyId,
          label: `N${i + 1}`,
        })),
      });
      await tx.propertyUnit.create({
        data: { propertyId: p.propertyId, label: "OLD", archivedAt: new Date() },
      });
      for (const text of ["a, b, c", "a, b, OLD"]) {
        await expect(addUnits(tx, manager, p.propertyId, text)).rejects.toThrow(
          "A property can have at most 500 units.",
        );
      }
      expect(await unitCount(tx, p.propertyId)).toBe(499);
      await expectUntouched(tx, p.customerId);
      expect(await addUnits(tx, manager, p.propertyId, "a, OLD, N1")).toMatchObject({
        added: 1,
        restored: 1,
      });
      // Full: labels already there are still accepted.
      expect(await addUnits(tx, manager, p.propertyId, "N2")).toMatchObject({ added: 0 });
      await expect(addUnits(tx, manager, p.propertyId, "b")).rejects.toThrow(
        JOB_MESSAGES.tooManyUnits,
      );
    });
  });

  it("follows the customer rules for what may be changed", async () => {
    await withRollback(async (tx) => {
      await expect(addUnits(tx, manager, randomUUID(), "1")).rejects.toThrow(
        JOB_MESSAGES.propertyNotFound,
      );
      const gone = await makeJobProperty(tx, { isComplex: true });
      await archiveProperty(tx, gone.propertyId);
      await expect(addUnits(tx, manager, gone.propertyId, "1")).rejects.toThrow(
        "This property is archived.",
      );
      const anon = await makeJobProperty(tx, { isComplex: true });
      await anonymise(tx, anon.customerId);
      await expect(addUnits(tx, manager, anon.propertyId, "1")).rejects.toThrow(ANONYMISED);
      for (const p of [gone, anon]) {
        expect(await unitCount(tx, p.propertyId)).toBe(0);
        await expectUntouched(tx, p.customerId);
      }
    });
  });

  it("shares its rules with a hand-over phone, audited as the system with the session and member ids", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      const sessionId = randomUUID();
      const memberId = randomUUID();
      const field = {
        kind: "field" as const,
        sessionId,
        teamId: randomUUID(),
        memberId,
        memberName: "ZZ E2E Member",
        date: "2099-06-15",
      };
      const result = await addUnitLabels(tx, field, p.propertyId, ["Unit 9"]);
      expect(result).toMatchObject({ added: 1, restored: 0 });
      const line = await tx.auditLog.findFirstOrThrow({
        where: { entityType: "customer", entityId: p.customerId },
      });
      expect(line).toMatchObject({
        actorType: "SYSTEM",
        actorId: sessionId,
        action: "customer.units_added",
        after: { propertyId: p.propertyId, added: 1, restored: 0, fieldMemberId: memberId },
      });
      expect(JSON.stringify(line)).not.toContain("ZZ E2E Member");
    });
  });
});

describe.skipIf(!dbTestsEnabled)("listing and archiving units", () => {
  it("archives a unit once, keeping it for old photos", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      const { unitIds } = await addUnits(tx, manager, p.propertyId, "10, 9");
      const [ten, nine] = unitIds as [string, string];
      await archiveUnit(tx, manager, ten);
      expect(await listUnits(tx, manager, p.propertyId)).toEqual([{ id: nine, label: "9" }]);
      expect(await unitCount(tx, p.propertyId)).toBe(2);
      const lines = await auditFor(tx, "customer", p.customerId);
      expect(lines).toContainEqual({
        action: "customer.unit_archived",
        after: { propertyId: p.propertyId, unitId: ten },
        actorId: manager.id,
      });
      await settle(tx, p.customerId);
      await archiveUnit(tx, owner, ten);
      await expectUntouched(tx, p.customerId, lines.length);
    });
  });

  it("refuses unknown things, an archived property and an anonymised customer", async () => {
    await withRollback(async (tx) => {
      await expect(listUnits(tx, manager, randomUUID())).rejects.toThrow(
        JOB_MESSAGES.propertyNotFound,
      );
      await expect(archiveUnit(tx, manager, randomUUID())).rejects.toThrow(
        "That unit could not be found.",
      );
      for (const [spoil, message] of [
        [(p: { propertyId: string }) => archiveProperty(tx, p.propertyId), "This property is"],
        [(p: { customerId: string }) => anonymise(tx, p.customerId), ANONYMISED],
      ] as const) {
        const p = await makeJobProperty(tx, { isComplex: true });
        const unit = await tx.propertyUnit.create({
          data: { propertyId: p.propertyId, label: "1" },
        });
        await spoil(p);
        await settle(tx, p.customerId);
        await expect(archiveUnit(tx, manager, unit.id)).rejects.toThrow(message);
        expect(
          (await tx.propertyUnit.findUniqueOrThrow({ where: { id: unit.id } })).archivedAt,
        ).toBeNull();
        await expectUntouched(tx, p.customerId);
      }
    });
  });

  it("refuses the crew everything, writing nothing", async () => {
    await withRollback(async (tx) => {
      const p = await makeJobProperty(tx, { isComplex: true });
      const unit = await tx.propertyUnit.create({ data: { propertyId: p.propertyId, label: "1" } });
      for (const attempt of [
        () => setPropertyComplex(tx, crew, p.propertyId, false),
        () => listUnits(tx, crew, p.propertyId),
        () => addUnits(tx, crew, p.propertyId, "2"),
        () => archiveUnit(tx, crew, unit.id),
      ]) {
        await expect(attempt()).rejects.toBeInstanceOf(ForbiddenError);
      }
      expect((await property(tx, p.propertyId)).isComplex).toBe(true);
      expect(await labels(tx, p.propertyId)).toEqual(["1"]);
      await expectUntouched(tx, p.customerId);
    });
  });
});
