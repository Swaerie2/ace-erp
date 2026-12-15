import { assertRole, MANAGEMENT, type Actor } from "../customers/access";
import { fromDateString, toDateString, todaySA } from "../quotes/reference";
import type { AttendanceFlag } from "./labels";
import { attendanceFlags, mapLink } from "./rules";
import type { AttendanceStore } from "./store";

const DAY_MS = 86_400_000;
const RECENT_DAYS_DEFAULT = 14;

export type DaySummary = {
  attendanceId: string;
  /** "YYYY-MM-DD". */
  date: string;
  teamId: string;
  teamName: string;
  source: "CHECKED_IN" | "ADDED_BY_STAFF";
  dayPart: "FULL" | "HALF";
  checkInAt: Date | null;
  checkOutAt: Date | null;
  checkOutKind: "ALL" | "MANUAL" | null;
  checkOutPlace: string | null;
  checkOutReason: string | null;
  hasPhoto: boolean;
  checkInMap: string | null;
  checkOutMap: string | null;
  flags: AttendanceFlag[];
};

export type BoardWorker = {
  memberId: string;
  name: string;
  jobTitle: string;
  usualTeamId: string;
  usualTeamName: string;
  hasPin: boolean;
  locked: boolean;
  today: DaySummary | null;
};

export type Board = {
  date: string;
  teams: { id: string; name: string }[];
  workers: BoardWorker[];
};

export type RecentDay = DaySummary & {
  memberId: string;
  memberName: string;
  corrections: number;
};

export const daySelect = {
  id: true,
  date: true,
  teamId: true,
  source: true,
  dayPart: true,
  checkInAt: true,
  checkInLat: true,
  checkInLng: true,
  locationMissing: true,
  photoState: true,
  checkOutAt: true,
  checkOutKind: true,
  checkOutLat: true,
  checkOutLng: true,
  checkOutPlace: true,
  checkOutReason: true,
  team: { select: { name: true } },
} as const;

type DayRow = {
  id: string;
  date: Date;
  teamId: string;
  source: "CHECKED_IN" | "ADDED_BY_STAFF";
  dayPart: "FULL" | "HALF";
  checkInAt: Date | null;
  checkInLat: number | null;
  checkInLng: number | null;
  locationMissing: boolean;
  photoState: string;
  checkOutAt: Date | null;
  checkOutKind: "ALL" | "MANUAL" | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkOutPlace: string | null;
  checkOutReason: string | null;
  team: { name: string };
};

function mapFor(lat: number | null, lng: number | null): string | null {
  return typeof lat === "number" && typeof lng === "number" ? mapLink(lat, lng) : null;
}

export function summarise(row: DayRow, today: string): DaySummary {
  const date = toDateString(row.date);
  return {
    attendanceId: row.id,
    date,
    teamId: row.teamId,
    teamName: row.team.name,
    source: row.source,
    dayPart: row.dayPart,
    checkInAt: row.checkInAt,
    checkOutAt: row.checkOutAt,
    checkOutKind: row.checkOutKind,
    checkOutPlace: row.checkOutPlace,
    checkOutReason: row.checkOutReason,
    hasPhoto: row.photoState === "STORED",
    checkInMap: mapFor(row.checkInLat, row.checkInLng),
    checkOutMap: mapFor(row.checkOutLat, row.checkOutLng),
    flags: attendanceFlags(
      {
        date,
        source: row.source,
        locationMissing: row.locationMissing,
        checkOutAt: row.checkOutAt,
        checkOutKind: row.checkOutKind,
        checkOutLat: row.checkOutLat,
      },
      today,
    ),
  };
}

/**
 * Today's board: every unarchived worker of an unarchived team, by name, with today's day if there is one.
 * Never returns a hash, a salt or any other PIN data.
 */
export async function listBoard(
  store: Pick<AttendanceStore, "teamMember" | "team" | "attendance">,
  actor: Actor,
  now: Date = new Date(),
): Promise<Board> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const [teams, members, days] = await Promise.all([
    store.team.findMany({
      where: { archivedAt: null },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
    }),
    store.teamMember.findMany({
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
    }),
    store.attendance.findMany({
      where: { date: fromDateString(today) },
      select: { memberId: true, ...daySelect },
    }),
  ]);
  const byMember = new Map(days.map((d) => [d.memberId, d]));
  const workers: BoardWorker[] = members.map((m) => {
    const day = byMember.get(m.id);
    return {
      memberId: m.id,
      name: m.name,
      jobTitle: m.jobTitle,
      usualTeamId: m.teamId,
      usualTeamName: m.team.name,
      hasPin: m.pinHash !== null,
      locked: m.pinLockedUntil !== null && m.pinLockedUntil.getTime() > now.getTime(),
      today: day ? summarise(day, today) : null,
    };
  });
  return { date: today, teams, workers };
}

/** The last days (default 14) before today, newest first then by name. Today is on the board, not here. */
export async function listRecentDays(
  store: Pick<AttendanceStore, "attendance">,
  actor: Actor,
  opts: { days?: number; now?: Date } = {},
): Promise<RecentDay[]> {
  assertRole(actor, MANAGEMENT);
  const now = opts.now ?? new Date();
  const days = opts.days ?? RECENT_DAYS_DEFAULT;
  const today = todaySA(now);
  const todayMs = fromDateString(today).getTime();
  const rows = await store.attendance.findMany({
    where: {
      date: { gte: new Date(todayMs - days * DAY_MS), lt: new Date(todayMs) },
    },
    orderBy: [{ date: "desc" }, { member: { name: "asc" } }, { id: "asc" }],
    select: {
      ...daySelect,
      memberId: true,
      member: { select: { name: true } },
      _count: { select: { corrections: true } },
    },
  });
  return rows.map((row) => ({
    ...summarise(row, today),
    memberId: row.memberId,
    memberName: row.member.name,
    corrections: row._count.corrections,
  }));
}
