import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sameTx } from "../invoices/test-helpers";
import { manager } from "../jobs/test-helpers";
import { memoryPhotoStorage } from "../jobs/storage";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { periodFor } from "../wages/periods";
import { checkIn, type AttendanceDeps } from "./check-in";
import { addDay, correctDay } from "./corrections";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import { assertPeriodOpen } from "./period-lock";
import { FIXED_DAY, FIXED_NOW, makeWorker, tinyJpeg } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** A sheet row for the period that holds `date`, in the given state. */
async function makeSheet(tx: Tx, date: string, status: "DRAFT" | "APPROVED" | "PAID") {
  const p = periodFor(date);
  await tx.paySheet.create({
    data: {
      id: randomUUID(),
      periodStart: fromDateString(p.start),
      periodEnd: fromDateString(p.end),
      payDate: fromDateString(p.payDate),
      status,
      ...(status === "DRAFT" ? {} : { approvedAt: new Date(), approvedById: "ZZ E2E" }),
      ...(status === "PAID" ? { paidOn: fromDateString(p.end), paidById: "ZZ E2E" } : {}),
    },
    select: { id: true },
  });
}

async function makeDay(tx: Tx, date: string) {
  const w = await makeWorker(tx);
  const id = randomUUID();
  await tx.attendance.create({
    data: {
      id,
      memberId: w.memberId,
      teamId: w.teamId,
      date: fromDateString(date),
      source: "CHECKED_IN",
      dayPart: "FULL",
      checkInAt: new Date(`${date}T05:00:00.000Z`),
      photoState: "STORED",
      locationMissing: true,
      createdById: manager.id,
    },
    select: { id: true },
  });
  return { ...w, id };
}

const LATER = new Date("2099-03-20T10:00:00.000Z");

describe.skipIf(!dbTestsEnabled)("an approved period is locked", () => {
  it("assertPeriodOpen allows no sheet and a draft, refuses approved and paid", async () => {
    await withRollback(async (tx) => {
      await assertPeriodOpen(tx, "2099-03-02");
      await makeSheet(tx, "2099-03-02", "DRAFT");
      await assertPeriodOpen(tx, "2099-03-02");
      await assertPeriodOpen(tx, "2099-03-20");
    });
    for (const status of ["APPROVED", "PAID"] as const) {
      await expect(
        withRollback(async (tx) => {
          await makeSheet(tx, "2099-03-02", status);
          await assertPeriodOpen(tx, "2099-03-15");
        }),
      ).rejects.toThrow(M.periodLocked);
    }
    await withRollback(async (tx) => {
      await makeSheet(tx, "2099-03-02", "APPROVED");
      await assertPeriodOpen(tx, "2099-03-16");
    });
  });

  it("refuses a correction on a day in an approved period, and allows it in a draft one", async () => {
    await withRollback(async (tx) => {
      const day = await makeDay(tx, FIXED_DAY);
      await makeSheet(tx, FIXED_DAY, "APPROVED");
      await expect(
        correctDay(
          tx,
          manager,
          { attendanceId: day.id, dayPart: "HALF", checkOutAt: null, note: "Left early" },
          LATER,
        ),
      ).rejects.toThrow(M.periodLocked);
      const row = await tx.attendance.findUniqueOrThrow({ where: { id: day.id } });
      expect(row.dayPart).toBe("FULL");
      expect(await tx.attendanceCorrection.count({ where: { attendanceId: day.id } })).toBe(0);
    });
    await withRollback(async (tx) => {
      const day = await makeDay(tx, FIXED_DAY);
      await makeSheet(tx, FIXED_DAY, "DRAFT");
      await correctDay(
        tx,
        manager,
        { attendanceId: day.id, dayPart: "HALF", checkOutAt: null, note: "Left early" },
        LATER,
      );
      expect((await tx.attendance.findUniqueOrThrow({ where: { id: day.id } })).dayPart).toBe(
        "HALF",
      );
    });
  });

  it("refuses adding a day in an approved period, and allows one in the next period", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      await makeSheet(tx, FIXED_DAY, "PAID");
      await expect(
        addDay(
          tx,
          manager,
          {
            memberId: w.memberId,
            date: "2099-03-05",
            teamId: w.teamId,
            dayPart: "FULL",
            note: "Forgot",
          },
          LATER,
        ),
      ).rejects.toThrow(M.periodLocked);
      await addDay(
        tx,
        manager,
        {
          memberId: w.memberId,
          date: "2099-03-17",
          teamId: w.teamId,
          dayPart: "FULL",
          note: "Forgot",
        },
        LATER,
      );
      expect(await tx.attendance.count({ where: { memberId: w.memberId } })).toBe(1);
    });
  });

  it("refuses a check in today when today's period is approved, before any PIN is tried", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      await makeSheet(tx, FIXED_DAY, "APPROVED");
      const deps: AttendanceDeps = {
        runTx: sameTx(tx),
        storage: memoryPhotoStorage(),
        now: () => FIXED_NOW,
      };
      await expect(
        checkIn(deps, manager, {
          memberId,
          pin: "0000",
          teamId,
          location: null,
          photo: tinyJpeg(),
        }),
      ).rejects.toThrow(M.periodLocked);
      const member = await tx.teamMember.findUniqueOrThrow({
        where: { id: memberId },
        select: { pinFailures: true },
      });
      expect(member.pinFailures).toBe(0);
      expect(await tx.attendance.count({ where: { memberId } })).toBe(0);
    });
  });

  it("still lets a draft period check in", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      await makeSheet(tx, FIXED_DAY, "DRAFT");
      const deps: AttendanceDeps = {
        runTx: sameTx(tx),
        storage: memoryPhotoStorage(),
        now: () => FIXED_NOW,
      };
      const result = await checkIn(deps, manager, {
        memberId,
        pin: "1234",
        teamId,
        location: null,
        photo: tinyJpeg(),
      });
      expect(result.ok).toBe(true);
    });
  });
});
