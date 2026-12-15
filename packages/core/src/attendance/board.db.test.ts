import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, makeMember, makeTeam, manager } from "../jobs/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { listBoard, listRecentDays } from "./board";
import { FIXED_NOW, makeWorker } from "./test-helpers";

type Tx = Prisma.TransactionClient;

const DAY = new Date("2099-03-02T00:00:00.000Z");
const YESTERDAY = new Date("2099-03-01T00:00:00.000Z");

async function makeDay(
  tx: Tx,
  memberId: string,
  teamId: string,
  over: Partial<Prisma.AttendanceUncheckedCreateInput> = {},
): Promise<string> {
  const id = randomUUID();
  const date = over.date instanceof Date ? over.date : DAY;
  await tx.attendance.create({
    data: {
      id,
      memberId,
      date: DAY,
      teamId,
      source: "CHECKED_IN",
      dayPart: "FULL",
      /** 07:00 in South Africa on the row's own day. */
      checkInAt: new Date(date.getTime() + 5 * 3_600_000),
      photoState: "STORED",
      locationMissing: true,
      createdById: manager.id,
      ...over,
    },
    select: { id: true },
  });
  return id;
}

describe.skipIf(!dbTestsEnabled)("attendance board", () => {
  it("lists workers with their PIN state and today's day", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx, { name: "ZZ E2E Board Team" });
      const archivedTeamId = await makeTeam(tx, { archived: true });
      const a = await makeWorker(tx, { teamId });
      await tx.teamMember.update({
        where: { id: a.memberId },
        data: { name: "ZZ E2E Board A" },
        select: { id: true },
      });
      const b = await makeWorker(tx, { teamId, pin: null });
      await tx.teamMember.update({
        where: { id: b.memberId },
        data: { name: "ZZ E2E Board B" },
        select: { id: true },
      });
      const c = await makeWorker(tx, { teamId });
      await tx.teamMember.update({
        where: { id: c.memberId },
        data: { name: "ZZ E2E Board C", pinLockedUntil: new Date("2099-03-02T06:00:00.000Z") },
        select: { id: true },
      });
      const gone = await makeWorker(tx, { teamId, archived: true });
      const inArchived = await makeWorker(tx, { teamId: archivedTeamId });

      await makeDay(tx, a.memberId, teamId, {
        checkInLat: -33.9,
        checkInLng: 18.4,
        locationMissing: false,
      });
      await makeDay(tx, c.memberId, teamId, { photoState: "DELETED" });

      const board = await listBoard(tx, manager, FIXED_NOW);
      expect(board.date).toBe("2099-03-02");
      expect(board.teams.map((t) => t.id)).toContain(teamId);
      expect(board.teams.map((t) => t.id)).not.toContain(archivedTeamId);

      const mine = board.workers.filter((w) => w.usualTeamId === teamId);
      expect(mine.map((w) => w.name)).toEqual([
        "ZZ E2E Board A",
        "ZZ E2E Board B",
        "ZZ E2E Board C",
      ]);
      expect(board.workers.map((w) => w.memberId)).not.toContain(gone.memberId);
      expect(board.workers.map((w) => w.memberId)).not.toContain(inArchived.memberId);

      const [wa, wb, wc] = mine;
      expect(wa!.hasPin).toBe(true);
      expect(wb!.hasPin).toBe(false);
      expect(wa!.locked).toBe(false);
      expect(wc!.locked).toBe(true);
      expect(wa!.usualTeamName).toBe("ZZ E2E Board Team");
      expect(wb!.today).toBeNull();

      expect(wa!.today).not.toBeNull();
      expect(wa!.today!.hasPhoto).toBe(true);
      expect(wa!.today!.checkInMap).toContain("google.com/maps?q=");
      expect(wa!.today!.flags).toEqual([]);
      expect(wc!.today!.hasPhoto).toBe(false);
      expect(wc!.today!.checkInMap).toBeNull();
      expect(wc!.today!.flags).toEqual(["NO_LOCATION"]);
      expect(wc!.today!.date).toBe("2099-03-02");
    });
  });

  it("shows the day's team for a worker who rotated, and the usual team beside it", async () => {
    await withRollback(async (tx) => {
      const usual = await makeTeam(tx, { name: "ZZ E2E Usual" });
      const other = await makeTeam(tx, { name: "ZZ E2E Other" });
      const w = await makeWorker(tx, { teamId: usual });
      await makeDay(tx, w.memberId, other);
      const board = await listBoard(tx, manager, FIXED_NOW);
      const row = board.workers.find((x) => x.memberId === w.memberId)!;
      expect(row.today!.teamName).toBe("ZZ E2E Other");
      expect(row.today!.teamId).toBe(other);
      expect(row.usualTeamName).toBe("ZZ E2E Usual");
      expect(row.usualTeamId).toBe(usual);
    });
  });

  it("never returns PIN data", async () => {
    await withRollback(async (tx) => {
      await makeWorker(tx);
      const board = await listBoard(tx, manager, FIXED_NOW);
      const text = JSON.stringify(board);
      expect(text).not.toMatch(/pinHash|pinSalt|pinSetAt|pinLockedUntil|pinTries/i);
      for (const w of board.workers) {
        expect(Object.keys(w)).not.toContain("pinHash");
        expect(Object.keys(w)).not.toContain("pinSalt");
      }
    });
  });

  it("refuses crew", async () => {
    await withRollback(async (tx) => {
      await expect(listBoard(tx, crew, FIXED_NOW)).rejects.toBeInstanceOf(ForbiddenError);
      await expect(listRecentDays(tx, crew, { now: FIXED_NOW })).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });
  });
});

describe.skipIf(!dbTestsEnabled)("recent days", () => {
  it("lists the last 14 days before today, newest first then by name, with correction counts and flags", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const a = await makeMember(tx, teamId, { name: "ZZ E2E Recent A" });
      const b = await makeMember(tx, teamId, { name: "ZZ E2E Recent B" });
      const old = await makeMember(tx, teamId, { name: "ZZ E2E Recent Old" });

      const todayRow = await makeDay(tx, a, teamId);
      const yesterdayB = await makeDay(tx, b, teamId, { date: YESTERDAY });
      const yesterdayA = await makeDay(tx, a, teamId, {
        date: YESTERDAY,
        checkOutAt: new Date("2099-03-01T13:00:00.000Z"),
        checkOutKind: "ALL",
        checkOutLat: -33.9,
        checkOutLng: 18.4,
        checkInLat: -33.9,
        checkInLng: 18.4,
        locationMissing: false,
      });
      const earlier = await makeDay(tx, a, teamId, { date: new Date("2099-02-20T00:00:00.000Z") });
      const tooOld = await makeDay(tx, old, teamId, { date: new Date("2099-02-10T00:00:00.000Z") });
      await tx.attendanceCorrection.create({
        data: { attendanceId: yesterdayA, byId: manager.id, note: "x", before: {}, after: {} },
        select: { id: true },
      });
      await tx.attendanceCorrection.create({
        data: { attendanceId: yesterdayA, byId: manager.id, note: "y", before: {}, after: {} },
        select: { id: true },
      });

      const rows = await listRecentDays(tx, manager, { now: FIXED_NOW });
      const mine = rows.filter((r) => [a, b, old].includes(r.memberId));
      expect(mine.map((r) => r.attendanceId)).toEqual([yesterdayA, yesterdayB, earlier]);
      expect(mine.map((r) => r.attendanceId)).not.toContain(todayRow);
      expect(mine.map((r) => r.attendanceId)).not.toContain(tooOld);

      expect(mine[0]!.memberName).toBe("ZZ E2E Recent A");
      expect(mine[0]!.corrections).toBe(2);
      expect(mine[0]!.date).toBe("2099-03-01");
      expect(mine[0]!.checkOutMap).toContain("google.com/maps?q=");
      expect(mine[0]!.flags).toEqual([]);
      expect(mine[1]!.corrections).toBe(0);
      expect(mine[1]!.flags).toContain("NO_CHECK_OUT");
      expect(JSON.stringify(rows)).not.toMatch(/pinHash|pinSalt/i);
    });
  });

  it("respects the days option", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const m = await makeMember(tx, teamId);
      const id = await makeDay(tx, m, teamId, { date: new Date("2099-02-10T00:00:00.000Z") });
      const normal = await listRecentDays(tx, manager, { now: FIXED_NOW });
      expect(normal.map((r) => r.attendanceId)).not.toContain(id);
      const longer = await listRecentDays(tx, manager, { days: 30, now: FIXED_NOW });
      expect(longer.map((r) => r.attendanceId)).toContain(id);
    });
  });
});
