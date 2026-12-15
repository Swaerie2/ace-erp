import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { crew, makeTeam, manager } from "../jobs/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { ADD_DAY_MAX_DAYS_BACK } from "./config";
import { addDay, correctDay } from "./corrections";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import { FIXED_NOW, makeWorker } from "./test-helpers";

type Tx = Prisma.TransactionClient;

const DAY = new Date("2099-03-02T00:00:00.000Z");
const YESTERDAY = new Date("2099-03-01T00:00:00.000Z");
/** 14:00 on the fixed day in South Africa. */
const AFTERNOON = new Date("2099-03-02T12:00:00.000Z");

async function makeDay(
  tx: Tx,
  memberId: string,
  teamId: string,
  over: Partial<Prisma.AttendanceUncheckedCreateInput> = {},
): Promise<string> {
  const id = randomUUID();
  await tx.attendance.create({
    data: {
      id,
      memberId,
      date: DAY,
      teamId,
      source: "CHECKED_IN",
      dayPart: "FULL",
      checkInAt: FIXED_NOW,
      photoState: "STORED",
      locationMissing: true,
      createdById: manager.id,
      ...over,
    },
    select: { id: true },
  });
  return id;
}

/** An open day dated yesterday: checked in 07:00 SA on 1 March 2099. */
async function makeOpenYesterday(tx: Tx) {
  const w = await makeWorker(tx);
  const id = await makeDay(tx, w.memberId, w.teamId, {
    date: YESTERDAY,
    checkInAt: new Date("2099-03-01T05:00:00.000Z"),
  });
  return { ...w, id };
}

describe.skipIf(!dbTestsEnabled)("correct a day", () => {
  it("changes full to half, keeps a correction note and logs a line without the note", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      const id = await makeDay(tx, w.memberId, w.teamId);
      await correctDay(
        tx,
        manager,
        { attendanceId: id, dayPart: "HALF", checkOutAt: null, note: "  Left at lunch  " },
        AFTERNOON,
      );
      const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
      expect(row.dayPart).toBe("HALF");
      const notes = await tx.attendanceCorrection.findMany({ where: { attendanceId: id } });
      expect(notes).toHaveLength(1);
      expect(notes[0]!.note).toBe("Left at lunch");
      expect(notes[0]!.byId).toBe(manager.id);
      expect(notes[0]!.before).toEqual({ dayPart: "FULL" });
      expect(notes[0]!.after).toEqual({ dayPart: "HALF" });
      const lines = await auditFor(tx, "attendance", id);
      expect(lines.map((l) => l.action)).toEqual(["attendance.corrected"]);
      expect(JSON.stringify(lines[0]!.after)).not.toMatch(/lunch/i);
    });
  });

  it("adds a missing check out to an open earlier day", async () => {
    await withRollback(async (tx) => {
      const { id } = await makeOpenYesterday(tx);
      const at = new Date("2099-03-01T13:00:00.000Z");
      await correctDay(
        tx,
        manager,
        { attendanceId: id, dayPart: null, checkOutAt: at, note: "Forgot to sign out" },
        AFTERNOON,
      );
      const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
      expect(row.checkOutAt).toEqual(at);
      expect(row.checkOutKind).toBe("MANUAL");
      expect(row.checkOutPlace).toBe("Added in a correction");
      expect(row.checkOutReason).toBe("Forgot to sign out");
      expect(row.dayPart).toBe("FULL");
      const note = await tx.attendanceCorrection.findFirstOrThrow({ where: { attendanceId: id } });
      expect(note.before).toEqual({ checkOutAt: "none" });
      expect(note.after).toEqual({ checkOutAt: at.toISOString() });
    });
  });

  it("refuses a check out before check in or on another day", async () => {
    await withRollback(async (tx) => {
      const { id } = await makeOpenYesterday(tx);
      for (const at of [
        new Date("2099-03-01T04:00:00.000Z"),
        new Date("2099-03-02T09:00:00.000Z"),
        new Date("2099-02-28T09:00:00.000Z"),
      ]) {
        await expect(
          correctDay(
            tx,
            manager,
            { attendanceId: id, dayPart: null, checkOutAt: at, note: "Fix" },
            AFTERNOON,
          ),
        ).rejects.toThrow(M.badTime);
      }
      expect(await tx.attendanceCorrection.count({ where: { attendanceId: id } })).toBe(0);
    });
  });

  it("refuses a change that changes nothing, a blank note and an unknown day", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      const id = await makeDay(tx, w.memberId, w.teamId);
      await expect(
        correctDay(
          tx,
          manager,
          { attendanceId: id, dayPart: "FULL", checkOutAt: null, note: "Same" },
          AFTERNOON,
        ),
      ).rejects.toThrow(M.nothingToChange);
      await expect(
        correctDay(
          tx,
          manager,
          { attendanceId: id, dayPart: "HALF", checkOutAt: null, note: "   " },
          AFTERNOON,
        ),
      ).rejects.toThrow(M.noteNeeded);
      await expect(
        correctDay(
          tx,
          manager,
          { attendanceId: randomUUID(), dayPart: "HALF", checkOutAt: null, note: "Gone" },
          AFTERNOON,
        ),
      ).rejects.toThrow(M.dayNotFound);
      await expect(
        correctDay(
          tx,
          crew,
          { attendanceId: id, dayPart: "HALF", checkOutAt: null, note: "No" },
          AFTERNOON,
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("changes an existing check out only to a different, valid time", async () => {
    await withRollback(async (tx) => {
      const w = await makeWorker(tx);
      const first = new Date("2099-03-02T09:00:00.000Z");
      const id = await makeDay(tx, w.memberId, w.teamId, {
        checkOutAt: first,
        checkOutKind: "ALL",
      });
      await expect(
        correctDay(
          tx,
          manager,
          { attendanceId: id, dayPart: null, checkOutAt: first, note: "Same time" },
          AFTERNOON,
        ),
      ).rejects.toThrow(M.nothingToChange);
      await expect(
        correctDay(
          tx,
          manager,
          {
            attendanceId: id,
            dayPart: null,
            checkOutAt: new Date("2099-03-02T04:00:00.000Z"),
            note: "Too early",
          },
          AFTERNOON,
        ),
      ).rejects.toThrow(M.badTime);

      const next = new Date("2099-03-02T10:30:00.000Z");
      await correctDay(
        tx,
        manager,
        { attendanceId: id, dayPart: null, checkOutAt: next, note: "Wrong time" },
        AFTERNOON,
      );
      const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
      expect(row.checkOutAt).toEqual(next);
      expect(row.checkOutKind).toBe("ALL");
      expect(row.checkOutPlace).toBeNull();
      const note = await tx.attendanceCorrection.findFirstOrThrow({ where: { attendanceId: id } });
      expect(note.before).toEqual({ checkOutAt: first.toISOString() });
      expect(note.after).toEqual({ checkOutAt: next.toISOString() });
    });
  });
});

describe.skipIf(!dbTestsEnabled)("add a day", () => {
  const input = (memberId: string, teamId: string, over: Record<string, unknown> = {}) => ({
    memberId,
    teamId,
    date: "2099-03-01",
    dayPart: "FULL" as const,
    note: "Worked, forgot to check in",
    ...over,
  });

  it("adds a day with a correction note and an audit line", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const { id } = await addDay(
        tx,
        manager,
        input(memberId, teamId, { dayPart: "HALF" }),
        AFTERNOON,
      );
      const row = await tx.attendance.findUniqueOrThrow({ where: { id } });
      expect(row.source).toBe("ADDED_BY_STAFF");
      expect(row.dayPart).toBe("HALF");
      expect(row.date).toEqual(YESTERDAY);
      expect(row.checkInAt).toBeNull();
      expect(row.photoState).toBe("NONE");
      expect(row.locationMissing).toBe(false);
      expect(row.teamId).toBe(teamId);
      expect(row.createdById).toBe(manager.id);
      const note = await tx.attendanceCorrection.findFirstOrThrow({ where: { attendanceId: id } });
      expect(note.note).toBe("Worked, forgot to check in");
      expect(note.before).toEqual({});
      expect(note.after).toEqual({ source: "ADDED_BY_STAFF", dayPart: "HALF", teamId });
      const lines = await auditFor(tx, "attendance", id);
      expect(lines.map((l) => l.action)).toEqual(["attendance.day_added"]);
      expect(JSON.stringify(lines[0]!.after)).not.toMatch(/forgot/i);
    });
  });

  it("refuses a day the worker already has", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      await makeDay(tx, memberId, teamId, { date: YESTERDAY });
      await expect(addDay(tx, manager, input(memberId, teamId), AFTERNOON)).rejects.toThrow(
        M.dayExists,
      );
    });
  });

  it("refuses a date after today or too long ago, and an impossible one", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      await expect(
        addDay(tx, manager, input(memberId, teamId, { date: "2099-03-03" }), AFTERNOON),
      ).rejects.toThrow(M.badDate);
      await expect(
        addDay(tx, manager, input(memberId, teamId, { date: "2099-02-30" }), AFTERNOON),
      ).rejects.toThrow(M.badDate);
      const oldest = new Date(DAY.getTime() - ADD_DAY_MAX_DAYS_BACK * 86_400_000);
      const tooOld = new Date(oldest.getTime() - 86_400_000).toISOString().slice(0, 10);
      await expect(
        addDay(tx, manager, input(memberId, teamId, { date: tooOld }), AFTERNOON),
      ).rejects.toThrow(M.badDate);
      const edge = oldest.toISOString().slice(0, 10);
      const { id } = await addDay(tx, manager, input(memberId, teamId, { date: edge }), AFTERNOON);
      expect(id).toBeTruthy();
      const today = await addDay(
        tx,
        manager,
        input(memberId, teamId, { date: "2099-03-02" }),
        AFTERNOON,
      );
      expect(today.id).toBeTruthy();
    });
  });

  it("refuses an archived or unknown team and worker, and crew", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const archivedTeam = await makeTeam(tx, { archived: true });
      await expect(addDay(tx, manager, input(memberId, archivedTeam), AFTERNOON)).rejects.toThrow(
        M.teamNotFound,
      );
      await expect(addDay(tx, manager, input(memberId, randomUUID()), AFTERNOON)).rejects.toThrow(
        M.teamNotFound,
      );
      const archived = await makeWorker(tx, { archived: true });
      await expect(
        addDay(tx, manager, input(archived.memberId, teamId), AFTERNOON),
      ).rejects.toThrow(M.workerNotFound);
      await expect(addDay(tx, manager, input(randomUUID(), teamId), AFTERNOON)).rejects.toThrow(
        M.workerNotFound,
      );
      await expect(addDay(tx, crew, input(memberId, teamId), AFTERNOON)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });
  });
});
