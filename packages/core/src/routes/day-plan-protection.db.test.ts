import { describe, expect, it } from "vitest";
import { dbTestsEnabled, withRollback } from "../testing/rollback";

// Database protections for Module 7 stage 7b. These need the 20261212120000_route_day_plan migration applied.

const COLUMNS = ["allTeams", "bakkieStays"];

describe.skipIf(!dbTestsEnabled)("route day plan database protections", () => {
  it("gives the public roles and the portal login nothing on the two round ticks", async () => {
    await withRollback(async (tx) => {
      for (const role of ["anon", "authenticated", "ace_portal"]) {
        for (const column of COLUMNS) {
          for (const p of ["select", "insert", "update"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_column_privilege(${role}, 'rounds', ${column}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on rounds.${column}`).toBe(false);
          }
        }
      }
    });
  });

  it("makes both ticks yes or no, off unless set", async () => {
    await withRollback(async (tx) => {
      const rows = await tx.$queryRaw<
        { column_name: string; is_nullable: string; column_default: string | null }[]
      >`
        select column_name, is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'rounds' and column_name in ('allTeams', 'bakkieStays')`;
      expect(rows.map((r) => r.column_name).sort()).toEqual([...COLUMNS].sort());
      for (const row of rows) {
        expect(row.is_nullable, row.column_name).toBe("NO");
        expect(row.column_default, row.column_name).toBe("false");
      }
    });
  });
});
