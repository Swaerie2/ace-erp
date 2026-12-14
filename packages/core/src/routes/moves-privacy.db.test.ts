import { describe, expect, it } from "vitest";
import { formatCustomerNumber } from "../customers/number";
import { anonymiseCustomer, exportCustomerData } from "../customers/privacy";
import type { Prisma } from "../generated/prisma/client";
import { scrubJobsForAnonymise } from "../jobs/anonymise";
import { makeJobProperty, makeRound, makeTeam, owner, tag } from "../jobs/test-helpers";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { weekdayName } from "./moves-score";
import { lockRouteTests, makeMove } from "./test-helpers";

// Made-up data only, inside a transaction that is always rolled back.

type Tx = Prisma.TransactionClient;

/** A customer with a property, a round, and one move in each state, every one carrying a typed note. */
async function makeCustomerWithMoves(tx: Tx, teamId: string, otherTeamId: string) {
  const { customerId, propertyId } = await makeJobProperty(tx);
  const roundId = await makeRound(tx, { propertyId, teamId });
  const { number } = await tx.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { number: true },
  });
  const notes: Record<string, string> = {};
  const moves: Record<string, string> = {};
  const states = ["TO_DISCUSS", "SUGGESTED", "AGREED", "DECLINED", "APPLIED"] as const;
  for (const [index, status] of states.entries()) {
    notes[status] = `ZZ E2E note ${status} ${tag()}`;
    const move = await makeMove(tx, {
      roundId,
      status,
      note: notes[status]!,
      toTeamId: index % 2 === 0 ? otherTeamId : teamId,
      toWeekday: index % 2 === 0 ? "Wednesday" : "Thursday",
      savedMinutes: 5 + index,
      createdAt: new Date(`2099-03-0${index + 1}T08:00:00.000Z`),
      ...(status === "AGREED" || status === "APPLIED"
        ? { effectiveDate: fromDateString("2099-04-06") }
        : {}),
    });
    moves[status] = move.id;
  }
  return { customerId, propertyId, roundId, number, notes, moves };
}

describe.skipIf(!dbTestsEnabled)("route moves and anonymising a customer", () => {
  it("clears every note, retires the open moves, keeps decided ones, and repeats safely", async () => {
    await withRollback(async (tx) => {
      await lockRouteTests(tx);
      const teamId = await makeTeam(tx);
      const otherTeamId = await makeTeam(tx);
      const mine = await makeCustomerWithMoves(tx, teamId, otherTeamId);
      const theirs = await makeCustomerWithMoves(tx, teamId, otherTeamId);

      const before = await tx.routeMove.findMany({
        where: { roundId: theirs.roundId },
        orderBy: { id: "asc" },
      });
      expect(before.every((m) => m.note !== null)).toBe(true);

      await anonymiseCustomer(tx, owner, mine.customerId, formatCustomerNumber(mine.number));

      const after = await tx.routeMove.findMany({ where: { roundId: mine.roundId } });
      expect(after).toHaveLength(5);
      expect(after.every((m) => m.note === null)).toBe(true);
      const statusOf = (id: string) => after.find((m) => m.id === id)?.status;
      expect(statusOf(mine.moves.SUGGESTED!)).toBe("OUT_OF_DATE");
      expect(statusOf(mine.moves.TO_DISCUSS!)).toBe("OUT_OF_DATE");
      expect(statusOf(mine.moves.AGREED!)).toBe("OUT_OF_DATE");
      expect(statusOf(mine.moves.DECLINED!)).toBe("DECLINED");
      expect(statusOf(mine.moves.APPLIED!)).toBe("APPLIED");
      // Nothing else about a move changes: its days, teams and figures stay.
      const agreed = after.find((m) => m.id === mine.moves.AGREED);
      expect(agreed?.toWeekday).toBe("Wednesday");
      expect(agreed?.effectiveDate?.toISOString().slice(0, 10)).toBe("2099-04-06");

      // Another customer's moves are untouched.
      const others = await tx.routeMove.findMany({
        where: { roundId: theirs.roundId },
        orderBy: { id: "asc" },
      });
      expect(others).toEqual(before);

      // Running the scrub again changes nothing.
      const once = await tx.routeMove.findMany({
        where: { roundId: mine.roundId },
        orderBy: { id: "asc" },
      });
      await scrubJobsForAnonymise(tx, mine.customerId);
      expect(
        await tx.routeMove.findMany({ where: { roundId: mine.roundId }, orderBy: { id: "asc" } }),
      ).toEqual(once);
    });
  });

  it("does nothing for a customer with no moves", async () => {
    await withRollback(async (tx) => {
      await lockRouteTests(tx);
      const { customerId } = await makeJobProperty(tx);
      const { number } = await tx.customer.findUniqueOrThrow({
        where: { id: customerId },
        select: { number: true },
      });
      const moves = await tx.routeMove.count();
      await anonymiseCustomer(tx, owner, customerId, formatCustomerNumber(number));
      expect(await tx.routeMove.count()).toBe(moves);
    });
  });

  it("exports the customer's moves, with the note before anonymising and without it after", async () => {
    await withRollback(async (tx) => {
      await lockRouteTests(tx);
      const teamId = await makeTeam(tx);
      const otherTeamId = await makeTeam(tx);
      const mine = await makeCustomerWithMoves(tx, teamId, otherTeamId);
      await makeCustomerWithMoves(tx, teamId, otherTeamId);

      const data = await exportCustomerData(tx, owner, mine.customerId);
      expect(data.routeMoves).toHaveLength(5);
      expect(data.routeMoves.map((m) => m.status)).toEqual([
        "TO_DISCUSS",
        "SUGGESTED",
        "AGREED",
        "DECLINED",
        "APPLIED",
      ]);
      expect(data.routeMoves[0]).toEqual({
        roundId: mine.roundId,
        status: "TO_DISCUSS",
        fromWeekday: weekdayName("2099-01-05"),
        toWeekday: "Wednesday",
        fromTeamId: teamId,
        toTeamId: otherTeamId,
        savedMinutes: 5,
        effectiveDate: null,
        note: mine.notes.TO_DISCUSS,
        createdAt: new Date("2099-03-01T08:00:00.000Z"),
      });
      expect(data.routeMoves[2]).toMatchObject({
        status: "AGREED",
        savedMinutes: 7,
        effectiveDate: "2099-04-06",
        note: mine.notes.AGREED,
      });
      // Only the customer's own moves, and no fields beyond the listed ones.
      expect(data.routeMoves.every((m) => m.roundId === mine.roundId)).toBe(true);
      expect(Object.keys(data.routeMoves[0]!).sort()).toEqual(
        [
          "roundId",
          "status",
          "fromWeekday",
          "toWeekday",
          "fromTeamId",
          "toTeamId",
          "savedMinutes",
          "effectiveDate",
          "note",
          "createdAt",
        ].sort(),
      );

      await anonymiseCustomer(tx, owner, mine.customerId, formatCustomerNumber(mine.number));
      const afterExport = await exportCustomerData(tx, owner, mine.customerId);
      expect(afterExport.routeMoves).toHaveLength(5);
      expect(afterExport.routeMoves.every((m) => m.note === null)).toBe(true);
      expect(JSON.stringify(afterExport)).not.toContain("ZZ E2E note");
    });
  });
});
