import { recordAudit, staffParty } from "../audit";
import { DomainError, type Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { JOB_MESSAGES, lockTeam } from "../jobs/store";
import { ATTENDANCE_MESSAGES } from "./labels";

/** What the attendance functions need. Works with the normal connection or a transaction. */
export type AttendanceStore = Pick<
  Db,
  | "attendance"
  | "attendanceCorrection"
  | "teamMember"
  | "team"
  | "wagesSettings"
  | "paySheet"
  | "auditLog"
  | "$executeRaw"
>;

/** One worker's attendance work takes turns (advisory lock, ends with the transaction; salt 9). */
export async function lockMember(store: Pick<Db, "$executeRaw">, memberId: string): Promise<void> {
  await store.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${memberId}, 9))`;
}

/**
 * Locks a team row (`lockTeam`). Only the refusal that means the team does not exist becomes the attendance
 * "team not found" sentence; any other error (busy, timeout, serialization) is rethrown unchanged.
 */
export async function lockTeamForAttendance(
  store: Pick<Db, "team">,
  teamId: string,
): Promise<void> {
  try {
    await lockTeam(store, teamId);
  } catch (error) {
    if (error instanceof DomainError && error.message === JOB_MESSAGES.teamNotFound) {
      throw new DomainError(ATTENDANCE_MESSAGES.teamNotFound);
    }
    throw error;
  }
}

/**
 * An audit line for attendance. `after` holds ids, fixed words and counts only: never coordinates, places,
 * reasons, names or PINs.
 */
export async function logAttendanceEvent(
  store: Pick<Db, "auditLog">,
  actor: Actor,
  action: string,
  entityId: string,
  after?: Prisma.InputJsonObject,
): Promise<void> {
  const party = staffParty(actor);
  await recordAudit(store, {
    actorType: party.actorType,
    ...(party.actorId ? { actorId: party.actorId } : {}),
    action,
    entityType: "attendance",
    entityId,
    ...(after !== undefined ? { after } : {}),
    ...(party.ip ? { ip: party.ip } : {}),
    ...(party.userAgent ? { userAgent: party.userAgent } : {}),
  });
}
