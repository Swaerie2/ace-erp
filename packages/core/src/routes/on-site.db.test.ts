import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, makeJobProperty, makeTeam, makeVisit, manager } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { learnedOnSiteMinutes } from "./on-site";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

/** A finished visit that took `minutes` on site, on its own day (the nth day of June 2099). */
async function finished(tx: Tx, propertyId: string, teamId: string, day: number, minutes: number) {
  const date = `2099-06-${String(day).padStart(2, "0")}`;
  const visitId = await makeVisit(tx, { propertyId, teamId, date, status: "COMPLETED" });
  const arrivedAt = new Date(`${date}T08:00:00Z`);
  await tx.visit.update({
    where: { id: visitId },
    data: { arrivedAt, completedAt: new Date(arrivedAt.getTime() + minutes * 60_000) },
    select: { id: true },
  });
}

describe.skipIf(!dbTestsEnabled)("learned time on site", () => {
  it("learns from finished visits, newest five, and leaves out properties with fewer than two", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const many = await makeJobProperty(tx);
      const one = await makeJobProperty(tx);
      // Oldest first on the calendar: the first visit (200 min) falls outside the newest five.
      await finished(tx, many.propertyId, teamId, 1, 200);
      for (const [i, minutes] of [40, 50, 60, 50, 45].entries()) {
        await finished(tx, many.propertyId, teamId, i + 2, minutes);
      }
      await finished(tx, one.propertyId, teamId, 1, 45);
      const learned = await learnedOnSiteMinutes(tx, manager);
      expect(learned.get(many.propertyId)).toBe(50);
      expect(learned.has(one.propertyId)).toBe(false);
    });
  });

  it("ignores visits that never finished, and refuses crew", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const { propertyId } = await makeJobProperty(tx);
      await finished(tx, propertyId, teamId, 1, 40);
      await makeVisit(tx, { propertyId, teamId, date: "2099-06-02", status: "PLANNED" });
      await makeVisit(tx, { propertyId, teamId, date: "2099-06-03", status: "MISSED" });
      expect((await learnedOnSiteMinutes(tx, manager)).has(propertyId)).toBe(false);
      await expect(learnedOnSiteMinutes(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
