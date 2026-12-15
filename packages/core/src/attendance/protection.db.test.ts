import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { makeMember, makeTeam } from "../jobs/test-helpers";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";

// Database protections for Module 8 stage 8a. These need the 20261215120000_attendance migration applied.

const TABLES = ["attendance", "attendance_corrections", "wages_settings"];

type Tx = Prisma.TransactionClient;

/** The write is refused by the database rule with this name (or matching text). */
async function refusedBy(name: string | RegExp, run: (tx: Tx) => Promise<unknown>) {
  await expect(
    withRollback(async (tx) => {
      await run(tx);
    }),
  ).rejects.toThrow(name);
}

const DAY = "2099-03-02";

/** A made-up team and member, then one attendance row with the given changes. */
async function makeDay(
  tx: Tx,
  over: Partial<Prisma.AttendanceUncheckedCreateInput> = {},
  ids?: { teamId: string; memberId: string },
) {
  const teamId = ids?.teamId ?? (await makeTeam(tx));
  const memberId = ids?.memberId ?? (await makeMember(tx, teamId));
  return tx.attendance.create({
    data: {
      id: randomUUID(),
      memberId,
      teamId,
      date: fromDateString(DAY),
      checkInAt: new Date("2099-03-02T05:00:00Z"),
      photoState: "STORED",
      createdById: "ZZ E2E",
      ...over,
    },
  });
}

describe.skipIf(!dbTestsEnabled)("attendance database protections", () => {
  it("has row level security on", async () => {
    await withRollback(async (tx) => {
      const rls = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
        select relname, relrowsecurity from pg_class
        where relnamespace = 'public'::regnamespace and relname in (${Prisma.join(TABLES)})`;
      expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
      for (const row of rls) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("gives the public roles and the portal login nothing on the tables", async () => {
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

  it("accepts a sound day", async () => {
    await withRollback(async (tx) => {
      const row = await makeDay(tx, {
        checkInLat: -26.2,
        checkInLng: 28.04,
        checkInAccuracy: 25,
      });
      expect(row.source).toBe("CHECKED_IN");
      expect(row.dayPart).toBe("FULL");
      expect(row.locationMissing).toBe(false);
    });
  });

  it("refuses the same worker twice on one day", async () => {
    await refusedBy(/attendance_memberId_date_key|Unique constraint/, async (tx) => {
      const teamId = await makeTeam(tx);
      const memberId = await makeMember(tx, teamId);
      await makeDay(tx, { locationMissing: true }, { teamId, memberId });
      await makeDay(tx, { locationMissing: true }, { teamId, memberId });
    });
  });

  it("keeps a checked in day with a time and a selfie, and a staff day without them", async () => {
    await refusedBy("attendance_source_shape", (tx) =>
      makeDay(tx, { locationMissing: true, photoState: "NONE" }),
    );
    await refusedBy("attendance_source_shape", (tx) =>
      makeDay(tx, {
        source: "ADDED_BY_STAFF",
        checkInAt: new Date("2099-03-02T05:00:00Z"),
        photoState: "NONE",
      }),
    );
    await withRollback(async (tx) => {
      const row = await makeDay(tx, {
        source: "ADDED_BY_STAFF",
        checkInAt: null,
        photoState: "NONE",
      });
      expect(row.source).toBe("ADDED_BY_STAFF");
    });
  });

  it("refuses a sign out time without a kind, or a kind without a time", async () => {
    await refusedBy("attendance_check_out_pair", (tx) =>
      makeDay(tx, { locationMissing: true, checkOutAt: new Date("2099-03-02T14:00:00Z") }),
    );
    await refusedBy("attendance_check_out_pair", (tx) =>
      makeDay(tx, { locationMissing: true, checkOutKind: "ALL" }),
    );
  });

  it("refuses signing out before checking in", async () => {
    await refusedBy("attendance_out_after_in", (tx) =>
      makeDay(tx, {
        locationMissing: true,
        checkOutAt: new Date("2099-03-02T04:00:00Z"),
        checkOutKind: "ALL",
      }),
    );
  });

  it("needs a place and a reason for a manual sign out", async () => {
    await refusedBy("attendance_manual_needs_words", (tx) =>
      makeDay(tx, {
        locationMissing: true,
        checkOutAt: new Date("2099-03-02T10:00:00Z"),
        checkOutKind: "MANUAL",
        checkOutPlace: "   ",
        checkOutReason: "ZZ E2E reason",
      }),
    );
    await refusedBy("attendance_manual_needs_words", (tx) =>
      makeDay(tx, {
        locationMissing: true,
        checkOutAt: new Date("2099-03-02T10:00:00Z"),
        checkOutKind: "MANUAL",
        checkOutPlace: "ZZ E2E place",
      }),
    );
    await withRollback(async (tx) => {
      const row = await makeDay(tx, {
        locationMissing: true,
        checkOutAt: new Date("2099-03-02T10:00:00Z"),
        checkOutKind: "MANUAL",
        checkOutPlace: "ZZ E2E place",
        checkOutReason: "ZZ E2E reason",
      });
      expect(row.checkOutKind).toBe("MANUAL");
    });
  });

  it("keeps the typed place and reason short", async () => {
    await refusedBy("attendance_text_length", (tx) =>
      makeDay(tx, {
        locationMissing: true,
        checkOutAt: new Date("2099-03-02T10:00:00Z"),
        checkOutKind: "MANUAL",
        checkOutPlace: "x".repeat(201),
        checkOutReason: "ZZ E2E reason",
      }),
    );
    await refusedBy("attendance_text_length", (tx) =>
      makeDay(tx, {
        locationMissing: true,
        checkOutAt: new Date("2099-03-02T10:00:00Z"),
        checkOutKind: "MANUAL",
        checkOutPlace: "ZZ E2E place",
        checkOutReason: "x".repeat(501),
      }),
    );
  });

  it("keeps the check in place on the map", async () => {
    await refusedBy("attendance_in_location", (tx) =>
      makeDay(tx, { checkInLat: 95, checkInLng: 28.04 }),
    );
    await refusedBy("attendance_in_location", (tx) =>
      makeDay(tx, { checkInLat: -26.2, checkInLng: null, locationMissing: false }),
    );
  });

  it("keeps the check out place on the map", async () => {
    await refusedBy("attendance_out_location", (tx) =>
      makeDay(tx, {
        locationMissing: true,
        checkOutAt: new Date("2099-03-02T14:00:00Z"),
        checkOutKind: "ALL",
        checkOutLat: -26.2,
      }),
    );
  });

  it("says a missing location only when there are no coordinates", async () => {
    await refusedBy("attendance_location_flag", (tx) => makeDay(tx, { locationMissing: false }));
    await refusedBy("attendance_location_flag", (tx) =>
      makeDay(tx, { locationMissing: true, checkInLat: -26.2, checkInLng: 28.04 }),
    );
  });

  it("refuses a PIN hash without a salt", async () => {
    await refusedBy("team_members_pin_pair", async (tx) => {
      const teamId = await makeTeam(tx);
      const memberId = await makeMember(tx, teamId);
      await tx.teamMember.update({ where: { id: memberId }, data: { pinHash: "ZZ E2E hash" } });
    });
  });

  it("refuses a negative count of wrong PIN tries", async () => {
    await refusedBy("team_members_pin_failures", async (tx) => {
      const teamId = await makeTeam(tx);
      const memberId = await makeMember(tx, teamId);
      await tx.teamMember.update({ where: { id: memberId }, data: { pinFailures: -1 } });
    });
  });

  it("refuses an empty job title", async () => {
    await refusedBy("team_members_job_title", async (tx) => {
      const teamId = await makeTeam(tx);
      const memberId = await makeMember(tx, teamId);
      await tx.teamMember.update({ where: { id: memberId }, data: { jobTitle: "" } });
    });
  });

  it("keeps the selfie retention between 1 and 24 months", async () => {
    await refusedBy("wages_settings_retention", (tx) =>
      tx.wagesSettings.update({ where: { id: "singleton" }, data: { photoRetentionMonths: 0 } }),
    );
    await refusedBy("wages_settings_retention", (tx) =>
      tx.wagesSettings.update({ where: { id: "singleton" }, data: { photoRetentionMonths: 25 } }),
    );
  });

  it("starts with the wages settings row at 2 months", async () => {
    await withRollback(async (tx) => {
      const row = await tx.wagesSettings.findUnique({ where: { id: "singleton" } });
      expect(row?.photoRetentionMonths).toBe(2);
    });
  });

  it("refuses a blank correction note", async () => {
    await refusedBy("attendance_corrections_note", async (tx) => {
      const day = await makeDay(tx, { locationMissing: true });
      await tx.attendanceCorrection.create({
        data: { attendanceId: day.id, byId: "ZZ E2E", note: "   ", before: {}, after: {} },
      });
    });
  });

  it("never lets a correction be changed or deleted", async () => {
    await refusedBy("attendance_corrections is append-only", async (tx) => {
      const day = await makeDay(tx, { locationMissing: true });
      const c = await tx.attendanceCorrection.create({
        data: { attendanceId: day.id, byId: "ZZ E2E", note: "ZZ E2E note", before: {}, after: {} },
      });
      await tx.$executeRaw`UPDATE "attendance_corrections" SET "note" = 'changed' WHERE "id" = ${c.id}::uuid`;
    });
    await refusedBy("attendance_corrections is append-only", async (tx) => {
      const day = await makeDay(tx, { locationMissing: true });
      const c = await tx.attendanceCorrection.create({
        data: { attendanceId: day.id, byId: "ZZ E2E", note: "ZZ E2E note", before: {}, after: {} },
      });
      await tx.$executeRaw`DELETE FROM "attendance_corrections" WHERE "id" = ${c.id}::uuid`;
    });
  });
});
