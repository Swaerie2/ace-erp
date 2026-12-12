import { describe, expect, it } from "vitest";
import type { Prisma } from "../generated/prisma/client";
import { makeJobProperty, manager } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { updateProperty } from "./properties";
import { propertySchema } from "./schemas";

type Tx = Prisma.TransactionClient;

/** The form input that matches the property as stored, with some boxes changed. */
async function asInput(tx: Tx, propertyId: string, over: Record<string, string> = {}) {
  const p = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
  return propertySchema.parse({
    label: p.label,
    addressLine1: p.addressLine1,
    addressLine2: p.addressLine2 ?? "",
    suburb: p.suburb ?? "",
    city: p.city ?? "",
    postalCode: p.postalCode ?? "",
    ...over,
  });
}

async function located(tx: Tx, propertyId: string) {
  await tx.property.update({
    where: { id: propertyId },
    data: { latitude: -26.2, longitude: 28.1, locationStatus: "FOUND", locatedAt: new Date() },
  });
}

describe.skipIf(!dbTestsEnabled)("property restrictions and position", () => {
  it("saves the weekdays and window and keeps the position when the address is unchanged", async () => {
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await located(tx, propertyId);
      const input = await asInput(tx, propertyId, {
        allowDayTuesday: "on",
        allowDayThursday: "on",
        windowStart: "14:00",
        windowEnd: "17:00",
      });
      await updateProperty(tx, manager, propertyId, input);
      const after = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
      expect(after.allowedWeekdays).toEqual(["Tuesday", "Thursday"]);
      expect([after.windowStartMinute, after.windowEndMinute]).toEqual([840, 1020]);
      expect(after.locationStatus).toBe("FOUND");
      expect(after.latitude).toBe(-26.2);
    });
  });

  it("sends the property back to not looked up when its address changes", async () => {
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await located(tx, propertyId);
      const input = await asInput(tx, propertyId, { addressLine1: "14 Made Up Street" });
      await updateProperty(tx, manager, propertyId, input);
      const after = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
      expect(after.locationStatus).toBe("NONE");
      expect([after.latitude, after.longitude, after.locatedAt]).toEqual([null, null, null]);
    });
  });

  it("writes nothing when a save changes nothing, even with weekdays ticked", async () => {
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await updateProperty(
        tx,
        manager,
        propertyId,
        await asInput(tx, propertyId, { allowDayFriday: "on" }),
      );
      const first = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
      await updateProperty(
        tx,
        manager,
        propertyId,
        await asInput(tx, propertyId, { allowDayFriday: "on" }),
      );
      const second = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
      expect(second.updatedAt).toEqual(first.updatedAt);
    });
  });
});
