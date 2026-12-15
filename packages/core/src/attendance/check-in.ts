import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { cleanJpeg } from "../jobs/jpeg";
import type { PhotoStorage } from "../jobs/storage";
import type { TxRunner } from "../portal/access";
import { fromDateString, todaySA } from "../quotes/reference";
import { ATTENDANCE_PHOTO_MAX_BYTES, MAX_PIN_FAILURES } from "./config";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import { lockUntil, pinGate, verifyPin } from "./pin";
import { assertPeriodOpen } from "./period-lock";
import { checkInSchema, normaliseLocation, type Location } from "./schemas";
import { attendanceKey } from "./storage";
import {
  lockMember,
  lockTeamForAttendance,
  logAttendanceEvent,
  type AttendanceStore,
} from "./store";

export type AttendanceDeps = { runTx: TxRunner; storage: PhotoStorage; now?: () => Date };

export type PinOutcome = "ok" | "wrong-pin" | "locked" | "no-pin";

export type CheckInResult =
  | { ok: true; attendanceId: string }
  | { ok: false; reason: "wrong-pin" | "locked" | "no-pin" | "already-in" };

/** The fixed sentence for each refusal a check in can return. */
export const CHECK_IN_REFUSALS: Record<Exclude<CheckInResult, { ok: true }>["reason"], string> = {
  "wrong-pin": M.wrongPin,
  locked: M.pinLocked,
  "no-pin": M.noPin,
  "already-in": M.alreadyIn,
};

/**
 * Tries a PIN for a worker. Run it in a transaction that is NOT rolled back for a wrong PIN: it returns the
 * outcome (never throws for a wrong PIN) so the failure count is saved. The fifth wrong try in a row locks the
 * worker for 10 minutes and resets the count.
 */
export async function verifyPinAttempt(
  store: AttendanceStore,
  memberId: string,
  pin: string,
  now: Date,
): Promise<PinOutcome> {
  await lockMember(store, memberId);
  const row = await store.teamMember.findUnique({
    where: { id: memberId },
    select: {
      archivedAt: true,
      pinHash: true,
      pinSalt: true,
      pinFailures: true,
      pinLockedUntil: true,
    },
  });
  if (!row || row.archivedAt !== null) throw new DomainError(M.workerNotFound);
  const gate = pinGate(row, now);
  // `open` with a null hash cannot happen (pinGate says "no-pin" then); the check is for the types.
  if (gate !== "open" || row.pinHash === null || row.pinSalt === null)
    return gate === "open" ? "no-pin" : gate;
  if (verifyPin(pin, row.pinHash, row.pinSalt)) {
    if (row.pinFailures !== 0 || row.pinLockedUntil !== null) {
      await store.teamMember.update({
        where: { id: memberId },
        data: { pinFailures: 0, pinLockedUntil: null },
        select: { id: true },
      });
    }
    return "ok";
  }
  const failures = row.pinFailures + 1;
  if (failures >= MAX_PIN_FAILURES) {
    await store.teamMember.update({
      where: { id: memberId },
      data: { pinFailures: 0, pinLockedUntil: lockUntil(now) },
      select: { id: true },
    });
    return "locked";
  }
  await store.teamMember.update({
    where: { id: memberId },
    data: { pinFailures: failures },
    select: { id: true },
  });
  return "wrong-pin";
}

const todayKey = (now: Date) => ({ date: fromDateString(todaySA(now)) });

/** Best effort: a file that cannot be removed now is an orphan, never a reason to fail the answer. */
async function removeQuietly(storage: PhotoStorage, key: string): Promise<void> {
  try {
    await storage.remove([key]);
  } catch {
    // The orphan is listed in the known limits.
  }
}

/**
 * Checks a worker in: the manager's request, the worker's PIN, a selfie and (when readable) the phone's
 * location. Steps: check the photo; one transaction for "already in" and the PIN; store the selfie; one
 * transaction that writes the day. If the day cannot be written the selfie is removed again.
 */
export async function checkIn(
  deps: AttendanceDeps,
  actor: Actor,
  input: {
    memberId: string;
    pin: string;
    teamId: string;
    location: Location | null;
    photo: Uint8Array;
  },
): Promise<CheckInResult> {
  assertRole(actor, MANAGEMENT);
  const parsed = checkInSchema.safeParse({
    memberId: input.memberId,
    pin: input.pin,
    teamId: input.teamId,
    location: input.location,
  });
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { memberId, pin, teamId } = parsed.data;
  const location = parsed.data.location === null ? null : normaliseLocation(parsed.data.location);
  const photo = cleanJpeg(input.photo, ATTENDANCE_PHOTO_MAX_BYTES).bytes;
  const now = deps.now?.() ?? new Date();

  const gate = await deps.runTx(async (tx): Promise<PinOutcome | "already-in"> => {
    await lockMember(tx, memberId);
    const member = await tx.teamMember.findUnique({
      where: { id: memberId },
      select: { archivedAt: true },
    });
    if (!member || member.archivedAt !== null) throw new DomainError(M.workerNotFound);
    const existing = await tx.attendance.findUnique({
      where: { memberId_date: { memberId, ...todayKey(now) } },
      select: { id: true },
    });
    if (existing) return "already-in";
    await assertPeriodOpen(tx, todaySA(now));
    return verifyPinAttempt(tx, memberId, pin, now);
  });
  if (gate !== "ok") return { ok: false, reason: gate };

  const attendanceId = randomUUID();
  const key = attendanceKey(attendanceId);
  try {
    await deps.storage.put(key, photo, "image/jpeg");
  } catch {
    throw new DomainError(M.photoNotSaved);
  }

  try {
    const outcome = await deps.runTx(async (tx): Promise<"written" | "already-in"> => {
      await lockMember(tx, memberId);
      const existing = await tx.attendance.findUnique({
        where: { memberId_date: { memberId, ...todayKey(now) } },
        select: { id: true },
      });
      if (existing) return "already-in";
      await assertPeriodOpen(tx, todaySA(now));
      await lockTeamForAttendance(tx, teamId);
      const team = await tx.team.findUnique({
        where: { id: teamId },
        select: { archivedAt: true },
      });
      if (!team || team.archivedAt !== null) throw new DomainError(M.teamNotFound);
      await tx.attendance.create({
        data: {
          id: attendanceId,
          memberId,
          ...todayKey(now),
          teamId,
          source: "CHECKED_IN",
          dayPart: "FULL",
          checkInAt: now,
          checkInLat: location?.lat ?? null,
          checkInLng: location?.lng ?? null,
          checkInAccuracy: location?.accuracyMeters ?? null,
          locationMissing: location === null,
          photoState: "STORED",
          createdById: actor.id,
        },
        select: { id: true },
      });
      await logAttendanceEvent(tx, actor, "attendance.checked_in", attendanceId, {
        memberId,
        teamId,
        locationMissing: location === null,
      });
      return "written";
    });
    if (outcome === "already-in") {
      await removeQuietly(deps.storage, key);
      return { ok: false, reason: "already-in" };
    }
    return { ok: true, attendanceId };
  } catch (error) {
    await removeQuietly(deps.storage, key);
    throw error;
  }
}

/** The selfie of a day, or null when there is none (never taken, or deleted after the retention time). */
export async function readSelfie(
  store: Pick<AttendanceStore, "attendance">,
  storage: PhotoStorage,
  actor: Actor,
  attendanceId: string,
): Promise<Uint8Array | null> {
  assertRole(actor, MANAGEMENT);
  if (!z.uuid().safeParse(attendanceId).success) return null;
  const row = await store.attendance.findUnique({
    where: { id: attendanceId },
    select: { photoState: true },
  });
  if (!row || row.photoState !== "STORED") return null;
  return storage.get(attendanceKey(attendanceId));
}
