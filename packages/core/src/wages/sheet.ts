import { z } from "zod";
import { attendanceFlags } from "../attendance/rules";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import {
  addDays,
  fromDateString,
  isValidDateString,
  toDateString,
  todaySA,
} from "../quotes/reference";
import { OPEN_PERIOD_MAX_DAYS_BACK } from "./config";
import { WAGES_MESSAGES as W, type AdjustmentKind, type SheetStatus } from "./labels";
import { computePay, type DayDetail, type DayRate } from "./math";
import { periodFor, periodLabel, previousPeriod, type PayPeriod } from "./periods";
import { readWagesSettings, type WagesSettingsView } from "./settings";
import type { WagesStore } from "./store";

export type AdjustmentRow = {
  id: string;
  memberId: string;
  kind: AdjustmentKind;
  amountCents: number;
  note: string;
};

export type SheetProblem = "NO_RATE" | "NEGATIVE_NET";

export type SheetLine = {
  memberId: string;
  workerName: string;
  jobTitle: string;
  fullDays: number;
  halfDays: number;
  dayDetail: DayDetail[];
  daysPayCents: number;
  extraGrossCents: number;
  grossCents: number;
  uifEmployeeCents: number;
  uifEmployerCents: number;
  deductionsCents: number;
  netCents: number;
  missingRateDates: string[];
  noCheckOutDays: number;
  noLocationDays: number;
  adjustments: AdjustmentRow[];
  problems: SheetProblem[];
};

export type SheetTotals = {
  workers: number;
  fullDays: number;
  halfDays: number;
  grossCents: number;
  uifEmployeeCents: number;
  uifEmployerCents: number;
  deductionsCents: number;
  netCents: number;
};

export type SheetView = {
  id: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  label: string;
  status: SheetStatus;
  approvedAt: Date | null;
  paidOn: string | null;
  uifEmployeeBps: number;
  uifEmployerBps: number;
  uifReference: string | null;
  lines: SheetLine[];
  totals: SheetTotals;
  /** The sentence saying why a draft cannot be approved yet, or null when it can (or is not a draft). */
  approveBlock: string | null;
};

export type SheetRow = {
  id: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  label: string;
  status: SheetStatus;
  /** Workers and net pay of an approved or paid sheet; null for a draft (it is computed on opening). */
  workers: number | null;
  netCents: number | null;
};

/** Why a draft sheet cannot be approved yet: a `WAGES_MESSAGES` sentence, or null. Always null for a frozen sheet. */
export function approveBlocker(
  view: { status: SheetStatus; periodEnd: string; lines: readonly SheetLine[] },
  today: string,
): string | null {
  if (view.status !== "DRAFT") return null;
  if (today < view.periodEnd) return W.periodNotEnded;
  if (view.lines.length === 0) return W.emptySheet;
  if (view.lines.some((l) => l.problems.includes("NO_RATE"))) return W.blockedNoRate;
  if (view.lines.some((l) => l.problems.includes("NEGATIVE_NET"))) return W.blockedNegative;
  return null;
}

function problemsOf(line: { missingRateDates: string[]; netCents: number }): SheetProblem[] {
  const problems: SheetProblem[] = [];
  if (line.missingRateDates.length > 0) problems.push("NO_RATE");
  if (line.netCents < 0) problems.push("NEGATIVE_NET");
  return problems;
}

async function liveLines(
  store: WagesStore,
  period: { start: string; end: string },
  adjustmentsByMember: Map<string, AdjustmentRow[]>,
  settings: WagesSettingsView,
  today: string,
): Promise<SheetLine[]> {
  const attendance = await store.attendance.findMany({
    where: { date: { gte: fromDateString(period.start), lte: fromDateString(period.end) } },
    select: {
      memberId: true,
      date: true,
      dayPart: true,
      source: true,
      locationMissing: true,
      checkOutAt: true,
      checkOutKind: true,
      checkOutLat: true,
    },
  });
  const memberIds = [
    ...new Set([...attendance.map((a) => a.memberId), ...adjustmentsByMember.keys()]),
  ];
  if (memberIds.length === 0) return [];
  const [members, rates] = await Promise.all([
    store.teamMember.findMany({
      where: { id: { in: memberIds } },
      select: { id: true, name: true, jobTitle: true },
    }),
    store.workerRate.findMany({
      where: { memberId: { in: memberIds }, effectiveFrom: { lte: fromDateString(period.end) } },
      select: { memberId: true, effectiveFrom: true, dayRateCents: true },
    }),
  ]);
  const lines: SheetLine[] = [];
  for (const member of members) {
    const days = attendance.filter((a) => a.memberId === member.id);
    const adjustments = adjustmentsByMember.get(member.id) ?? [];
    const memberRates: DayRate[] = rates
      .filter((r) => r.memberId === member.id)
      .map((r) => ({ effectiveFrom: toDateString(r.effectiveFrom), dayRateCents: r.dayRateCents }));
    const pay = computePay({
      days: days.map((d) => ({ date: toDateString(d.date), part: d.dayPart })),
      rates: memberRates,
      adjustments,
      uifEmployeeBps: settings.uifEmployeeBps,
      uifEmployerBps: settings.uifEmployerBps,
    });
    let noCheckOutDays = 0;
    let noLocationDays = 0;
    for (const d of days) {
      const flags = attendanceFlags(
        {
          date: toDateString(d.date),
          source: d.source,
          locationMissing: d.locationMissing,
          checkOutAt: d.checkOutAt,
          checkOutKind: d.checkOutKind,
          checkOutLat: d.checkOutLat,
        },
        today,
      );
      if (flags.includes("NO_CHECK_OUT")) noCheckOutDays += 1;
      if (flags.includes("NO_LOCATION")) noLocationDays += 1;
    }
    lines.push({
      memberId: member.id,
      workerName: member.name,
      jobTitle: member.jobTitle,
      ...pay,
      noCheckOutDays,
      noLocationDays,
      adjustments,
      problems: problemsOf(pay),
    });
  }
  return sortLines(lines);
}

function sortLines(lines: SheetLine[]): SheetLine[] {
  return lines.sort(
    (a, b) => a.workerName.localeCompare(b.workerName) || a.memberId.localeCompare(b.memberId),
  );
}

async function frozenLines(
  store: WagesStore,
  sheetId: string,
  adjustmentsByMember: Map<string, AdjustmentRow[]>,
): Promise<SheetLine[]> {
  const rows = await store.paySheetLine.findMany({ where: { sheetId } });
  return sortLines(
    rows.map((row) => ({
      memberId: row.memberId,
      workerName: row.workerName,
      jobTitle: row.jobTitle,
      fullDays: row.fullDays,
      halfDays: row.halfDays,
      dayDetail: row.dayDetail as unknown as DayDetail[],
      daysPayCents: row.daysPayCents,
      extraGrossCents: row.extraGrossCents,
      grossCents: row.grossCents,
      uifEmployeeCents: row.uifEmployeeCents,
      uifEmployerCents: row.uifEmployerCents,
      deductionsCents: row.deductionsCents,
      netCents: row.netCents,
      missingRateDates: [],
      noCheckOutDays: 0,
      noLocationDays: 0,
      adjustments: adjustmentsByMember.get(row.memberId) ?? [],
      problems: [],
    })),
  );
}

function totalsOf(lines: readonly SheetLine[]): SheetTotals {
  const sum = (pick: (l: SheetLine) => number) => lines.reduce((total, l) => total + pick(l), 0);
  return {
    workers: lines.length,
    fullDays: sum((l) => l.fullDays),
    halfDays: sum((l) => l.halfDays),
    grossCents: sum((l) => l.grossCents),
    uifEmployeeCents: sum((l) => l.uifEmployeeCents),
    uifEmployerCents: sum((l) => l.uifEmployerCents),
    deductionsCents: sum((l) => l.deductionsCents),
    netCents: sum((l) => l.netCents),
  };
}

/**
 * The sheet as shown: a draft is computed live from attendance, rates and extra lines; an approved or paid
 * sheet is read from its frozen lines. No role check: callers (`getSheet`, approve, documents) check the owner.
 */
export async function loadSheet(
  store: WagesStore,
  sheetId: string,
  now: Date,
): Promise<SheetView | null> {
  if (!z.uuid().safeParse(sheetId).success) return null;
  const sheet = await store.paySheet.findUnique({
    where: { id: sheetId },
    select: {
      id: true,
      periodStart: true,
      periodEnd: true,
      payDate: true,
      status: true,
      approvedAt: true,
      paidOn: true,
      uifEmployeeBps: true,
      uifEmployerBps: true,
    },
  });
  if (!sheet) return null;
  const settings = await readWagesSettings(store);
  const start = toDateString(sheet.periodStart);
  const end = toDateString(sheet.periodEnd);
  const adjustmentRows = await store.payAdjustment.findMany({
    where: { sheetId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, memberId: true, kind: true, amountCents: true, note: true },
  });
  const byMember = new Map<string, AdjustmentRow[]>();
  for (const row of adjustmentRows) {
    const list = byMember.get(row.memberId) ?? [];
    list.push(row);
    byMember.set(row.memberId, list);
  }
  const today = todaySA(now);
  const lines =
    sheet.status === "DRAFT"
      ? await liveLines(store, { start, end }, byMember, settings, today)
      : await frozenLines(store, sheetId, byMember);
  const view: SheetView = {
    id: sheet.id,
    periodStart: start,
    periodEnd: end,
    payDate: toDateString(sheet.payDate),
    label: periodLabel({ start, end }),
    status: sheet.status,
    approvedAt: sheet.approvedAt,
    paidOn: sheet.paidOn === null ? null : toDateString(sheet.paidOn),
    // An approved or paid sheet shows the percentages it was approved with (none stored: the setting).
    uifEmployeeBps:
      sheet.status !== "DRAFT" && sheet.uifEmployeeBps !== null
        ? sheet.uifEmployeeBps
        : settings.uifEmployeeBps,
    uifEmployerBps:
      sheet.status !== "DRAFT" && sheet.uifEmployerBps !== null
        ? sheet.uifEmployerBps
        : settings.uifEmployerBps,
    uifReference: settings.uifReference,
    lines,
    totals: totalsOf(lines),
    approveBlock: null,
  };
  view.approveBlock = approveBlocker(view, today);
  return view;
}

/** One pay sheet, or null when there is none. Owner only. */
export async function getSheet(
  store: WagesStore,
  actor: Actor,
  sheetId: string,
  now: Date = new Date(),
): Promise<SheetView | null> {
  assertRole(actor, OWNER_ONLY);
  return loadSheet(store, sheetId, now);
}

const rowOf = (p: PayPeriod) => ({
  periodStart: fromDateString(p.start),
  periodEnd: fromDateString(p.end),
  payDate: fromDateString(p.payDate),
});

/** Makes the sheet for the current period and the previous one when they are missing. Owner only. */
export async function ensureSheets(
  store: WagesStore,
  actor: Actor,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const current = periodFor(todaySA(now));
  await store.paySheet.createMany({
    data: [rowOf(previousPeriod(current)), rowOf(current)],
    skipDuplicates: true,
  });
}

/** Makes the sheet for the period that holds a past (or today's) date, up to 800 days back. Owner only. */
export async function openPeriod(
  store: WagesStore,
  actor: Actor,
  date: string,
  now: Date = new Date(),
): Promise<{ id: string }> {
  assertRole(actor, OWNER_ONLY);
  const today = todaySA(now);
  if (
    !isValidDateString(date) ||
    date > today ||
    date < addDays(today, -OPEN_PERIOD_MAX_DAYS_BACK)
  ) {
    throw new DomainError(W.badDate);
  }
  const period = periodFor(date);
  await store.paySheet.createMany({ data: [rowOf(period)], skipDuplicates: true });
  return store.paySheet.findUniqueOrThrow({
    where: { periodStart: fromDateString(period.start) },
    select: { id: true },
  });
}

/** Every sheet, newest first. Approved and paid sheets carry their worker count and net total. Owner only. */
export async function listSheets(
  store: Pick<WagesStore, "paySheet" | "paySheetLine">,
  actor: Actor,
): Promise<SheetRow[]> {
  assertRole(actor, OWNER_ONLY);
  const [sheets, sums] = await Promise.all([
    store.paySheet.findMany({
      orderBy: { periodStart: "desc" },
      select: { id: true, periodStart: true, periodEnd: true, payDate: true, status: true },
    }),
    store.paySheetLine.groupBy({
      by: ["sheetId"],
      _sum: { netCents: true },
      _count: { _all: true },
    }),
  ]);
  const frozen = new Map(sums.map((s) => [s.sheetId, s]));
  return sheets.map((sheet) => {
    const start = toDateString(sheet.periodStart);
    const end = toDateString(sheet.periodEnd);
    const sum = sheet.status === "DRAFT" ? undefined : frozen.get(sheet.id);
    return {
      id: sheet.id,
      periodStart: start,
      periodEnd: end,
      payDate: toDateString(sheet.payDate),
      label: periodLabel({ start, end }),
      status: sheet.status,
      workers: sum ? sum._count._all : null,
      netCents: sum ? (sum._sum.netCents ?? 0) : null,
    };
  });
}
