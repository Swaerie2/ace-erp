import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { makeJobProperty, makeRound, makeTeam } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { lockRouteTests } from "./test-helpers";

// Database protections for Module 7 stage 7c. These need the 20261214120000_route_moves migration applied.

const TABLES = ["route_moves"];

type Tx = Prisma.TransactionClient;

/** The write is refused by the database rule with this name. */
async function refusedBy(name: string, run: (tx: Tx) => Promise<unknown>) {
  await expect(
    withRollback(async (tx) => {
      await run(tx);
    }),
  ).rejects.toThrow(name);
}

/** A made-up round and two teams, then one move row with the given changes. */
async function makeMove(tx: Tx, over: Partial<Prisma.RouteMoveUncheckedCreateInput> = {}) {
  await lockRouteTests(tx);
  const { propertyId } = await makeJobProperty(tx);
  const teamA = await makeTeam(tx);
  const teamB = await makeTeam(tx);
  const roundId = await makeRound(tx, { propertyId, teamId: teamA });
  return tx.routeMove.create({
    data: {
      roundId,
      fromTeamId: teamA,
      fromWeekday: "Monday",
      toTeamId: teamB,
      toWeekday: "Tuesday",
      savedMinutes: 0,
      scoreGain: 0,
      teamsBefore: [],
      teamsAfter: [],
      roundUpdatedAt: new Date(),
      createdById: "ZZ E2E",
      ...over,
    },
  });
}

describe.skipIf(!dbTestsEnabled)("route moves database protections", () => {
  it("has row level security on", async () => {
    await withRollback(async (tx) => {
      const rls = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
        select relname, relrowsecurity from pg_class
        where relnamespace = 'public'::regnamespace and relname in (${Prisma.join(TABLES)})`;
      expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
      for (const row of rls) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("gives the public roles and the portal login nothing on the table", async () => {
    await withRollback(async (tx) => {
      for (const role of ["anon", "authenticated", "ace_portal"]) {
        for (const table of TABLES) {
          for (const p of ["select", "insert", "update", "delete"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_table_privilege(${role}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on ${table}`).toBe(false);
          }
          for (const p of ["select", "insert", "update"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_any_column_privilege(${role}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on a column of ${table}`).toBe(false);
          }
        }
      }
    });
  });

  it("accepts a sound move", async () => {
    await withRollback(async (tx) => {
      const row = await makeMove(tx, { newPosition: 3, note: "ZZ E2E note" });
      expect(row.status).toBe("SUGGESTED");
      expect(row.newPosition).toBe(3);
    });
  });

  it("refuses an unknown weekday", async () => {
    await refusedBy("route_moves_weekdays", (tx) => makeMove(tx, { toWeekday: "Funday" }));
    await refusedBy("route_moves_weekdays", (tx) => makeMove(tx, { fromWeekday: "Funday" }));
  });

  it("refuses a move that changes neither the team nor the weekday", async () => {
    await refusedBy("route_moves_changes_something", async (tx) => {
      await lockRouteTests(tx);
      const { propertyId } = await makeJobProperty(tx);
      const team = await makeTeam(tx);
      const roundId = await makeRound(tx, { propertyId, teamId: team });
      await tx.routeMove.create({
        data: {
          roundId,
          fromTeamId: team,
          fromWeekday: "Monday",
          toTeamId: team,
          toWeekday: "Monday",
          savedMinutes: 0,
          scoreGain: 0,
          teamsBefore: [],
          teamsAfter: [],
          roundUpdatedAt: new Date(),
          createdById: "ZZ E2E",
        },
      });
    });
  });

  it("refuses an agreed or applied move with no start date", async () => {
    await refusedBy("route_moves_effective_date", (tx) => makeMove(tx, { status: "AGREED" }));
    await refusedBy("route_moves_effective_date", (tx) => makeMove(tx, { status: "APPLIED" }));
    await withRollback(async (tx) => {
      const row = await makeMove(tx, {
        status: "AGREED",
        effectiveDate: new Date("2099-06-16T00:00:00.000Z"),
      });
      expect(row.status).toBe("AGREED");
    });
  });

  it("keeps the planner number between 1 and 50", async () => {
    await refusedBy("route_moves_position_range", (tx) => makeMove(tx, { newPosition: 0 }));
    await refusedBy("route_moves_position_range", (tx) => makeMove(tx, { newPosition: 51 }));
  });

  it("keeps the note to 1000 characters", async () => {
    await refusedBy("route_moves_note_length", (tx) => makeMove(tx, { note: "x".repeat(1001) }));
    await withRollback(async (tx) => {
      const row = await makeMove(tx, { note: "x".repeat(1000) });
      expect(row.note).toHaveLength(1000);
    });
  });
});
