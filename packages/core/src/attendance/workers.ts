import { z } from "zod";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { hashPin } from "./pin";
import { ATTENDANCE_MESSAGES } from "./labels";
import { jobTitleSchema, pinSchema } from "./schemas";
import { logAttendanceEvent, lockMember, type AttendanceStore } from "./store";

export type WorkerRow = {
  memberId: string;
  name: string;
  jobTitle: string;
  teamId: string;
  teamName: string;
  hasPin: boolean;
  locked: boolean;
};

/** Every unarchived worker, by name. Owner only. Never returns a hash or a salt. */
export async function listWorkers(
  store: Pick<AttendanceStore, "teamMember">,
  actor: Actor,
  now: Date = new Date(),
): Promise<WorkerRow[]> {
  assertRole(actor, OWNER_ONLY);
  const rows = await store.teamMember.findMany({
    where: { archivedAt: null, team: { archivedAt: null } },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      jobTitle: true,
      teamId: true,
      pinHash: true,
      pinLockedUntil: true,
      team: { select: { name: true } },
    },
  });
  return rows.map((row) => ({
    memberId: row.id,
    name: row.name,
    jobTitle: row.jobTitle,
    teamId: row.teamId,
    teamName: row.team.name,
    hasPin: row.pinHash !== null,
    locked: row.pinLockedUntil !== null && row.pinLockedUntil.getTime() > now.getTime(),
  }));
}

/** A tampered id is a plain "worker not found", never a database error. */
function requireUuid(memberId: string): void {
  if (!z.uuid().safeParse(memberId).success)
    throw new DomainError(ATTENDANCE_MESSAGES.workerNotFound);
}

async function requireWorker(
  store: Pick<AttendanceStore, "teamMember">,
  memberId: string,
): Promise<void> {
  const row = await store.teamMember.findUnique({
    where: { id: memberId },
    select: { archivedAt: true },
  });
  if (!row || row.archivedAt !== null) throw new DomainError(ATTENDANCE_MESSAGES.workerNotFound);
}

/** Sets or resets a worker's PIN and clears any lock. Owner only. The PIN is never written to the audit log. */
export async function setWorkerPin(
  store: AttendanceStore,
  actor: Actor,
  memberId: string,
  pin: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const checked = pinSchema.safeParse(pin);
  if (!checked.success) throw new DomainError(checked.error.issues[0]!.message);
  requireUuid(memberId);
  await lockMember(store, memberId);
  await requireWorker(store, memberId);
  const { hash, salt } = hashPin(checked.data);
  await store.teamMember.update({
    where: { id: memberId },
    data: { pinHash: hash, pinSalt: salt, pinSetAt: now, pinFailures: 0, pinLockedUntil: null },
    select: { id: true },
  });
  await logAttendanceEvent(store, actor, "attendance.pin_set", memberId);
}

/** Changes the job title printed on payslips. Owner only. */
export async function setJobTitle(
  store: AttendanceStore,
  actor: Actor,
  memberId: string,
  title: string,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const checked = jobTitleSchema.safeParse(title);
  if (!checked.success) throw new DomainError(checked.error.issues[0]!.message);
  requireUuid(memberId);
  await requireWorker(store, memberId);
  await store.teamMember.update({
    where: { id: memberId },
    data: { jobTitle: checked.data },
    select: { id: true },
  });
  await logAttendanceEvent(store, actor, "attendance.job_title_set", memberId);
}
