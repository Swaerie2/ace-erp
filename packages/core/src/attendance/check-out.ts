import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { fromDateString, toDateString, todaySA } from "../quotes/reference";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import {
  manualSignOutSchema,
  normaliseLocation,
  type Location,
  type ManualSignOutInput,
} from "./schemas";
import { lockMember, logAttendanceEvent, type AttendanceStore } from "./store";

const placeOf = (location: Location | null) => {
  const l = location === null ? null : normaliseLocation(location);
  return { checkOutLat: l?.lat ?? null, checkOutLng: l?.lng ?? null };
};

/**
 * Signs out everyone checked in today and not yet out, at this moment, with the manager's phone location
 * (when readable). No PINs and no selfies. Earlier days that were left open are fixed with a correction.
 */
export async function signOutAll(
  store: AttendanceStore,
  actor: Actor,
  location: Location | null,
  now: Date = new Date(),
): Promise<{ count: number }> {
  assertRole(actor, MANAGEMENT);
  const { count } = await store.attendance.updateMany({
    where: { date: fromDateString(todaySA(now)), checkOutAt: null, source: "CHECKED_IN" },
    data: { checkOutAt: now, checkOutKind: "ALL", ...placeOf(location) },
  });
  if (count > 0) {
    await logAttendanceEvent(store, actor, "attendance.signed_out_all", todaySA(now), { count });
  }
  return { count };
}

/**
 * Signs one worker out early (today's open day only): the time (now when empty), the place and the reason,
 * all required. The time must be after check in, on today's date, and not in the future.
 */
export async function manualSignOut(
  store: AttendanceStore,
  actor: Actor,
  input: ManualSignOutInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const parsed = manualSignOutSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  const row = await store.attendance.findUnique({
    where: { id: data.attendanceId },
    select: { memberId: true },
  });
  if (!row) throw new DomainError(M.dayNotFound);
  await lockMember(store, row.memberId);
  const day = await store.attendance.findUnique({
    where: { id: data.attendanceId },
    select: { date: true, checkInAt: true, checkOutAt: true },
  });
  if (!day) throw new DomainError(M.dayNotFound);
  if (day.checkOutAt !== null) throw new DomainError(M.alreadyOut);
  const today = todaySA(now);
  if (toDateString(day.date) !== today) throw new DomainError(M.notToday);
  const at = data.at ?? now;
  if (at.getTime() > now.getTime() || todaySA(at) !== today) throw new DomainError(M.badTime);
  if (day.checkInAt !== null && at.getTime() < day.checkInAt.getTime()) {
    throw new DomainError(M.badTime);
  }
  const { count } = await store.attendance.updateMany({
    where: { id: data.attendanceId, checkOutAt: null },
    data: {
      checkOutAt: at,
      checkOutKind: "MANUAL",
      checkOutPlace: data.place,
      checkOutReason: data.reason,
      ...placeOf(data.location),
    },
  });
  if (count !== 1) throw new DomainError(M.alreadyOut);
  await logAttendanceEvent(store, actor, "attendance.signed_out_early", data.attendanceId);
}
