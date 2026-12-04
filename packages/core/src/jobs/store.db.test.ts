import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { getDb } from "../db";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { lockProperties } from "./store";
import { makeJobProperty, manager } from "./test-helpers";
import { addUnits, setPropertyComplex } from "./units";

/**
 * Asks for a property's job lock on a second connection, in a statement of its own, so a lock it gets is
 * dropped again at once.
 */
async function freeElsewhere(propertyId: string) {
  const rows = await getDb().$queryRaw<{ free: boolean }[]>`
    select pg_try_advisory_xact_lock(hashtextextended(${propertyId}, 6)) as free`;
  return rows[0]?.free;
}

describe.skipIf(!dbTestsEnabled)("the property lock", () => {
  it("is held until the transaction ends", async () => {
    const propertyId = randomUUID();
    await withRollback(async (tx) => {
      await lockProperties(tx, [propertyId]);
      expect(await freeElsewhere(propertyId)).toBe(false);
    });
    expect(await freeElsewhere(propertyId)).toBe(true);
  });

  it("is taken by a change to a property's complex switch or units", async () => {
    for (const change of [
      (tx: Parameters<typeof setPropertyComplex>[0], id: string) =>
        setPropertyComplex(tx, manager, id, true),
      (tx: Parameters<typeof addUnits>[0], id: string) => addUnits(tx, manager, id, "1"),
    ]) {
      await withRollback(async (tx) => {
        const { propertyId } = await makeJobProperty(tx);
        expect(await freeElsewhere(propertyId)).toBe(true);
        await change(tx, propertyId);
        expect(await freeElsewhere(propertyId)).toBe(false);
      });
    }
  });
});
