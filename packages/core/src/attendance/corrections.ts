import { randomUUID } from "node:crypto";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString, toDateString, todaySA } from "../quotes/reference";
import { ADD_DAY_MAX_DAYS_BACK } from "./config";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import { assertPeriodOpen } from "./period-lock";
import { addDaySchema, correctDaySchema, type AddDayInput, type CorrectDayInput } from "./schemas";
import {
  lockMember,
  lockTeamForAttendance,
  logAttendanceEvent,
  type AttendanceStore,
} from "./store";

const DAY_MS = 86_400_000;

/**
 * Changes a day: full or half, or a check out time (adding a missing one or changing one). Every change is
 * kept as an append-only correction note with who made it; nothing is overwritten silently.
 */
export async function correctDay(
  store: AttendanceStore,
  actor: Actor,
  input: CorrectDayInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const parsed = correctDaySchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  const found = await store.attendance.findUnique({
    where: { id: data.attendanceId },
    select: { memberId: true },
  });
  if (!found) throw new DomainError(M.dayNotFound);
  await lockMember(store, found.memberId);
  const day = await store.attendance.findUnique({
    where: { id: data.attendanceId },
    select: { date: true, dayPart: true, checkInAt: true, checkOutAt: true },
  });
  if (!day) throw new DomainError(M.dayNotFound);
  await assertPeriodOpen(store, toDateString(day.date));

  const before: Record<string, string> = {};
  const after: Record<string, string> = {};
  const update: Prisma.AttendanceUpdateInput = {};
  if (data.dayPart !== null && data.dayPart !== day.dayPart) {
    before.dayPart = day.dayPart;
    after.dayPart = data.dayPart;
    update.dayPart = data.dayPart;
  }
  if (data.checkOutAt !== null) {
    const at = data.checkOutAt;
    const dateText = toDateString(day.date);
    if (todaySA(at) !== dateText || at.getTime() > now.getTime()) throw new DomainError(M.badTime);
    if (day.checkInAt !== null && at.getTime() < day.checkInAt.getTime()) {
      throw new DomainError(M.badTime);
    }
    if (day.checkOutAt === null || day.checkOutAt.getTime() !== at.getTime()) {
      before.checkOutAt = day.checkOutAt === null ? "none" : day.checkOutAt.toISOString();
      after.checkOutAt = at.toISOString();
      update.checkOutAt = at;
      if (day.checkOutAt === null) {
        update.checkOutKind = "MANUAL";
        update.checkOutPlace = "Added in a correction";
        update.checkOutReason = data.note;
      }
    }
  }
  if (Object.keys(after).length === 0) throw new DomainError(M.nothingToChange);
  await store.attendance.update({
    where: { id: data.attendanceId },
    data: update,
    select: { id: true },
  });
  await store.attendanceCorrection.create({
    data: { attendanceId: data.attendanceId, byId: actor.id, note: data.note, before, after },
    select: { id: true },
  });
  await logAttendanceEvent(store, actor, "attendance.corrected", data.attendanceId, {
    changed: Object.keys(after),
  });
}

/** Adds a day a worker worked but was never checked in (no time, no selfie, flagged "Added by staff"). */
export async function addDay(
  store: AttendanceStore,
  actor: Actor,
  input: AddDayInput,
  now: Date = new Date(),
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const parsed = addDaySchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  const today = todaySA(now);
  const oldest = toDateString(
    new Date(fromDateString(today).getTime() - ADD_DAY_MAX_DAYS_BACK * DAY_MS),
  );
  if (data.date > today || data.date < oldest) throw new DomainError(M.badDate);
  await lockMember(store, data.memberId);
  await assertPeriodOpen(store, data.date);
  const member = await store.teamMember.findUnique({
    where: { id: data.memberId },
    select: { archivedAt: true },
  });
  if (!member || member.archivedAt !== null) throw new DomainError(M.workerNotFound);
  await lockTeamForAttendance(store, data.teamId);
  const team = await store.team.findUnique({
    where: { id: data.teamId },
    select: { archivedAt: true },
  });
  if (!team || team.archivedAt !== null) throw new DomainError(M.teamNotFound);
  const existing = await store.attendance.findUnique({
    where: { memberId_date: { memberId: data.memberId, date: fromDateString(data.date) } },
    select: { id: true },
  });
  if (existing) throw new DomainError(M.dayExists);
  const id = randomUUID();
  await store.attendance.create({
    data: {
      id,
      memberId: data.memberId,
      date: fromDateString(data.date),
      teamId: data.teamId,
      source: "ADDED_BY_STAFF",
      dayPart: data.dayPart,
      photoState: "NONE",
      createdById: actor.id,
    },
    select: { id: true },
  });
  await store.attendanceCorrection.create({
    data: {
      attendanceId: id,
      byId: actor.id,
      note: data.note,
      before: {},
      after: { source: "ADDED_BY_STAFF", dayPart: data.dayPart, teamId: data.teamId },
    },
    select: { id: true },
  });
  await logAttendanceEvent(store, actor, "attendance.day_added", id, { memberId: data.memberId });
  return { id };
}
