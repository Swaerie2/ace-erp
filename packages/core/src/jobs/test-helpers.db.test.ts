import { describe, expect, it } from "vitest";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  makeFieldSession,
  makeJobProperty,
  makeMember,
  makeMonthlyAgreement,
  makeRound,
  makeStaff,
  makeTeam,
  makeVisit,
} from "./test-helpers";

// The helpers write straight to the database, so this checks they satisfy its constraints.
describe.skipIf(!dbTestsEnabled)("job test helpers", () => {
  it("build a team, a property with an agreement, a round, a visit and a hand-over", async () => {
    await withRollback(async (tx) => {
      const staff = await makeStaff(tx);
      const teamId = await makeTeam(tx);
      const memberId = await makeMember(tx, teamId, { staffUserId: staff.id });
      const p = await makeJobProperty(tx, { isComplex: true });
      const agreement = await makeMonthlyAgreement(tx, p);
      const roundId = await makeRound(tx, { propertyId: p.propertyId, teamId, items: ["A", "B"] });
      const visitId = await makeVisit(tx, {
        propertyId: p.propertyId,
        teamId,
        date: "2099-01-05",
      });
      // Already expired: the database still needs it to expire after it was made.
      await makeFieldSession(tx, {
        teamId,
        memberId,
        expiresAt: new Date("2001-01-01T22:00:00.000Z"),
      });

      expect(agreement.lineIds).toHaveLength(1);
      expect(await tx.roundItem.count({ where: { roundId } })).toBe(2);
      expect(await tx.visitItem.count({ where: { visitId } })).toBe(1);
      expect((await tx.property.findUniqueOrThrow({ where: { id: p.propertyId } })).isComplex).toBe(
        true,
      );
    });
  });
});
