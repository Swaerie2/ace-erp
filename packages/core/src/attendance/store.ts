import { recordAudit, staffParty } from "../audit";
import type { Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";

/** What the attendance functions need. Works with the normal connection or a transaction. */
export type AttendanceStore = Pick<
  Db,
  | "attendance"
  | "attendanceCorrection"
  | "teamMember"
  | "team"
  | "wagesSettings"
  | "auditLog"
  | "$executeRaw"
>;

/** One worker's attendance work takes turns (advisory lock, ends with the transaction; salt 9). */
export async function lockMember(store: Pick<Db, "$executeRaw">, memberId: string): Promise<void> {
  await store.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${memberId}, 9))`;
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
