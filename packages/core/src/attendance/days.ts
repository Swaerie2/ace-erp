import { z } from "zod";
import { assertRole, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { fromDateString, todaySA } from "../quotes/reference";
import { daySelect, summarise, type RecentDay } from "./board";
import type { AttendanceStore } from "./store";
import { describeChange } from "./trail";

export type DaysStore = Pick<AttendanceStore, "attendance"> & Pick<Db, "paySheet" | "staffUser">;

export type TrailEntry = { at: Date; byName: string; note: string; changes: string[] };

export type TrailDay = RecentDay & { locked: boolean; trail: TrailEntry[] };

/**
 * Every day in the range (today included), newest first then by worker name, each with its correction trail
 * (oldest first) and whether its pay period's sheet is approved or paid (a locked day cannot be changed).
 * Owner and manager.
 */
export async function listDays(
  store: DaysStore,
  actor: Actor,
  range: { from: string; to: string },
  now: Date = new Date(),
): Promise<TrailDay[]> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const [rows, sheets] = await Promise.all([
    store.attendance.findMany({
      where: { date: { gte: fromDateString(range.from), lte: fromDateString(range.to) } },
      orderBy: [{ date: "desc" }, { member: { name: "asc" } }, { id: "asc" }],
      select: {
        ...daySelect,
        memberId: true,
        member: { select: { name: true } },
        _count: { select: { corrections: true } },
        corrections: {
          orderBy: [{ at: "asc" }, { id: "asc" }],
          select: { at: true, byId: true, note: true, before: true, after: true },
        },
      },
    }),
    store.paySheet.findMany({
      where: {
        status: { not: "DRAFT" },
        periodStart: { lte: fromDateString(range.to) },
        periodEnd: { gte: fromDateString(range.from) },
      },
      select: { periodStart: true, periodEnd: true },
    }),
  ]);
  // staff_users.id is a uuid column: only real uuids may be looked up, anything else is shown as "Unknown".
  const ids = [...new Set(rows.flatMap((r) => r.corrections.map((c) => c.byId)))].filter(
    (id) => z.uuid().safeParse(id).success,
  );
  const people =
    ids.length === 0
      ? []
      : await store.staffUser.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        });
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  return rows.map((row) => {
    const summary = summarise(row, today);
    const at = row.date.getTime();
    return {
      ...summary,
      memberId: row.memberId,
      memberName: row.member.name,
      corrections: row._count.corrections,
      locked: sheets.some((s) => s.periodStart.getTime() <= at && at <= s.periodEnd.getTime()),
      trail: row.corrections.map((c) => ({
        at: c.at,
        byName: nameOf.get(c.byId) ?? "Unknown",
        note: c.note,
        changes: describeChange(c.before, c.after),
      })),
    };
  });
}
