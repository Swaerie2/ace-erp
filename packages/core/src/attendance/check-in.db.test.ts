import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { auditFor, sameTx } from "../invoices/test-helpers";
import { crew, makeTeam, manager, owner } from "../jobs/test-helpers";
import { memoryPhotoStorage } from "../jobs/storage";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { checkIn, CHECK_IN_REFUSALS, readSelfie, type AttendanceDeps } from "./check-in";
import { ATTENDANCE_PHOTO_MAX_BYTES } from "./config";
import { ATTENDANCE_MESSAGES } from "./labels";
import { attendanceFlags } from "./rules";
import { attendanceKey } from "./storage";
import { FIXED_DAY, FIXED_NOW, makeWorker, tinyJpeg } from "./test-helpers";

const DAY = new Date("2099-03-02T00:00:00.000Z");
const place = { lat: -26.18, lng: 28.25, accuracyMeters: 9 };

function depsFor(tx: Parameters<typeof sameTx>[0], now: Date = FIXED_NOW) {
  const storage = memoryPhotoStorage();
  const deps: AttendanceDeps = { runTx: sameTx(tx), storage, now: () => now };
  return { deps, storage };
}

describe.skipIf(!dbTestsEnabled)("check in", () => {
  it("checks a worker in with the PIN, a selfie and a location", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      const dayTeam = await makeTeam(tx);
      const { deps, storage } = depsFor(tx);
      const result = await checkIn(deps, manager, {
        memberId,
        pin: "1234",
        teamId: dayTeam,
        location: place,
        photo: tinyJpeg(),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const row = await tx.attendance.findUniqueOrThrow({ where: { id: result.attendanceId } });
      expect(row.date).toEqual(DAY);
      expect(row.memberId).toBe(memberId);
      expect(row.teamId).toBe(dayTeam);
      expect(row.source).toBe("CHECKED_IN");
      expect(row.dayPart).toBe("FULL");
      expect(row.checkInAt).toEqual(FIXED_NOW);
      expect(row.photoState).toBe("STORED");
      expect(row.locationMissing).toBe(false);
      expect(row.checkInLat).toBe(-26.18);
      expect(row.checkInLng).toBe(28.25);
      expect(row.checkInAccuracy).toBe(9);
      expect(row.createdById).toBe(manager.id);
      const key = attendanceKey(result.attendanceId);
      expect(storage.files.has(key)).toBe(true);
      expect(storage.contentTypes.get(key)).toBe("image/jpeg");
      const lines = await auditFor(tx, "attendance", result.attendanceId);
      expect(lines.map((l) => l.action)).toEqual(["attendance.checked_in"]);
      const json = JSON.stringify(lines[0]!.after);
      expect(json).not.toMatch(/lat|lng|pin|1234/i);
    });
  });

  it("records a missing location and flags it after the day", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const { deps } = depsFor(tx);
      const result = await checkIn(deps, manager, {
        memberId,
        pin: "1234",
        teamId,
        location: null,
        photo: tinyJpeg(),
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const row = await tx.attendance.findUniqueOrThrow({ where: { id: result.attendanceId } });
      expect(row.locationMissing).toBe(true);
      expect(row.checkInLat).toBeNull();
      expect(row.checkInLng).toBeNull();
      expect(row.checkInAccuracy).toBeNull();
      const flags = attendanceFlags(
        {
          date: FIXED_DAY,
          source: row.source,
          locationMissing: row.locationMissing,
          checkOutAt: row.checkOutAt,
          checkOutKind: row.checkOutKind,
          checkOutLat: row.checkOutLat,
        },
        FIXED_DAY,
      );
      expect(flags).toEqual(["NO_LOCATION"]);
    });
  });

  it("returns a wrong PIN as a result, counts it, and locks on the fifth try", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const { deps, storage } = depsFor(tx);
      const attempt = (pin: string, now: Date = FIXED_NOW) =>
        checkIn({ ...deps, now: () => now }, manager, {
          memberId,
          pin,
          teamId,
          location: place,
          photo: tinyJpeg(),
        });
      const failures = async () =>
        (await tx.teamMember.findUniqueOrThrow({ where: { id: memberId } })).pinFailures;

      expect(await attempt("9999")).toEqual({ ok: false, reason: "wrong-pin" });
      expect(await failures()).toBe(1);
      expect(await tx.attendance.count({ where: { memberId } })).toBe(0);
      expect(storage.files.size).toBe(0);

      for (let i = 0; i < 3; i += 1) {
        expect(await attempt("9999")).toEqual({ ok: false, reason: "wrong-pin" });
      }
      expect(await failures()).toBe(4);
      expect(await attempt("9999")).toEqual({ ok: false, reason: "locked" });
      const member = await tx.teamMember.findUniqueOrThrow({ where: { id: memberId } });
      expect(member.pinFailures).toBe(0);
      expect(member.pinLockedUntil).toEqual(new Date(FIXED_NOW.getTime() + 10 * 60_000));

      const fiveMinutes = new Date(FIXED_NOW.getTime() + 5 * 60_000);
      expect(await attempt("1234", fiveMinutes)).toEqual({ ok: false, reason: "locked" });
      const tenMinutes = new Date(FIXED_NOW.getTime() + 10 * 60_000);
      const ok = await attempt("1234", tenMinutes);
      expect(ok.ok).toBe(true);
      const after = await tx.teamMember.findUniqueOrThrow({ where: { id: memberId } });
      expect(after.pinFailures).toBe(0);
      expect(after.pinLockedUntil).toBeNull();
    });
  });

  it("refuses a worker with no PIN", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx, { pin: null });
      const { deps } = depsFor(tx);
      const result = await checkIn(deps, manager, {
        memberId,
        pin: "1234",
        teamId,
        location: null,
        photo: tinyJpeg(),
      });
      expect(result).toEqual({ ok: false, reason: "no-pin" });
    });
  });

  it("says already in before the PIN is tried", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const { deps, storage } = depsFor(tx);
      const first = await checkIn(deps, manager, {
        memberId,
        pin: "1234",
        teamId,
        location: null,
        photo: tinyJpeg(),
      });
      expect(first.ok).toBe(true);
      const second = await checkIn(deps, manager, {
        memberId,
        pin: "0000",
        teamId,
        location: null,
        photo: tinyJpeg(),
      });
      expect(second).toEqual({ ok: false, reason: "already-in" });
      const member = await tx.teamMember.findUniqueOrThrow({ where: { id: memberId } });
      expect(member.pinFailures).toBe(0);
      expect(await tx.attendance.count({ where: { memberId } })).toBe(1);
      expect(storage.files.size).toBe(1);
    });
  });

  it("throws the fixed sentence when the selfie cannot be saved, and writes no day", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const { deps, storage } = depsFor(tx);
      storage.failing.put = true;
      await expect(
        checkIn(deps, manager, {
          memberId,
          pin: "1234",
          teamId,
          location: place,
          photo: tinyJpeg(),
        }),
      ).rejects.toThrow(ATTENDANCE_MESSAGES.photoNotSaved);
      expect(await tx.attendance.count({ where: { memberId } })).toBe(0);
    });
  });

  it("removes the selfie again when the day cannot be written", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      const dayTeam = await makeTeam(tx, { archived: true });
      const { deps, storage } = depsFor(tx);
      await expect(
        checkIn(deps, manager, {
          memberId,
          pin: "1234",
          teamId: dayTeam,
          location: place,
          photo: tinyJpeg(),
        }),
      ).rejects.toThrow(ATTENDANCE_MESSAGES.teamNotFound);
      expect(await tx.attendance.count({ where: { memberId } })).toBe(0);
      expect(storage.putCount).toBe(1);
      expect(storage.files.size).toBe(0);
    });
  });

  it("refuses a team that does not exist", async () => {
    await withRollback(async (tx) => {
      const { memberId } = await makeWorker(tx);
      const { deps, storage } = depsFor(tx);
      await expect(
        checkIn(deps, manager, {
          memberId,
          pin: "1234",
          teamId: randomUUID(),
          location: null,
          photo: tinyJpeg(),
        }),
      ).rejects.toThrow(ATTENDANCE_MESSAGES.teamNotFound);
      expect(storage.files.size).toBe(0);
    });
  });

  it("refuses a photo that is not a usable JPEG, or too large, and stores nothing", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const { deps, storage } = depsFor(tx);
      const base = { memberId, pin: "1234", teamId, location: null };
      await expect(
        checkIn(deps, manager, { ...base, photo: new Uint8Array([1, 2, 3]) }),
      ).rejects.toBeInstanceOf(DomainError);
      await expect(
        checkIn(deps, manager, {
          ...base,
          photo: new Uint8Array(ATTENDANCE_PHOTO_MAX_BYTES + 1),
        }),
      ).rejects.toBeInstanceOf(DomainError);
      expect(storage.putCount).toBe(0);
      expect(await tx.attendance.count({ where: { memberId } })).toBe(0);
      const member = await tx.teamMember.findUniqueOrThrow({ where: { id: memberId } });
      expect(member.pinFailures).toBe(0);
    });
  });

  it("refuses crew, an archived worker and an unknown worker", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const archived = await makeWorker(tx, { archived: true });
      const { deps } = depsFor(tx);
      const input = { pin: "1234", teamId, location: null, photo: tinyJpeg() };
      await expect(checkIn(deps, crew, { ...input, memberId })).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await expect(
        checkIn(deps, manager, { ...input, memberId: archived.memberId }),
      ).rejects.toThrow(ATTENDANCE_MESSAGES.workerNotFound);
      await expect(checkIn(deps, manager, { ...input, memberId: randomUUID() })).rejects.toThrow(
        ATTENDANCE_MESSAGES.workerNotFound,
      );
      await expect(checkIn(deps, manager, { ...input, memberId: "not-a-uuid" })).rejects.toThrow(
        ATTENDANCE_MESSAGES.workerNotFound,
      );
    });
  });

  it("lets the owner check in too, and rejects a bad location", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const { deps } = depsFor(tx);
      const base = { memberId, pin: "1234", teamId, photo: tinyJpeg() };
      await expect(
        checkIn(deps, owner, { ...base, location: { lat: 200, lng: 0, accuracyMeters: null } }),
      ).rejects.toThrow(ATTENDANCE_MESSAGES.badLocation);
      const result = await checkIn(deps, owner, { ...base, location: place });
      expect(result.ok).toBe(true);
    });
  });

  it("exposes a fixed sentence for every refusal", () => {
    expect(Object.keys(CHECK_IN_REFUSALS).sort()).toEqual([
      "already-in",
      "locked",
      "no-pin",
      "wrong-pin",
    ]);
    expect(CHECK_IN_REFUSALS["wrong-pin"]).toBe(ATTENDANCE_MESSAGES.wrongPin);
  });
});

describe.skipIf(!dbTestsEnabled)("read a selfie", () => {
  it("gives the stored bytes to a manager, and null when there is none", async () => {
    await withRollback(async (tx) => {
      const { memberId, teamId } = await makeWorker(tx);
      const { deps, storage } = depsFor(tx);
      const result = await checkIn(deps, manager, {
        memberId,
        pin: "1234",
        teamId,
        location: null,
        photo: tinyJpeg(),
      });
      if (!result.ok) throw new Error("check in failed");
      const bytes = await readSelfie(tx, storage, manager, result.attendanceId);
      expect(bytes).not.toBeNull();
      expect(bytes!.length).toBeGreaterThan(0);

      await tx.attendance.update({
        where: { id: result.attendanceId },
        data: { photoState: "DELETED" },
        select: { id: true },
      });
      expect(await readSelfie(tx, storage, manager, result.attendanceId)).toBeNull();
      expect(await readSelfie(tx, storage, manager, randomUUID())).toBeNull();
      expect(await readSelfie(tx, storage, manager, "not-a-uuid")).toBeNull();
    });
  });

  it("refuses crew", async () => {
    await withRollback(async (tx) => {
      const storage = memoryPhotoStorage();
      await expect(readSelfie(tx, storage, crew, randomUUID())).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });
  });
});
