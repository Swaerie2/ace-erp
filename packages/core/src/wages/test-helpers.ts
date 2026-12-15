// Made-up rows for the wages tests, written inside the test's rolled-back transaction.

import { randomUUID } from "node:crypto";
import { makeWorker } from "../attendance/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { periodFor } from "./periods";

type Tx = Prisma.TransactionClient;

/** 07:00 on 2 April 2099 in South Africa: both March 2099 periods have ended. */
export const AFTER_MARCH = new Date("2099-04-02T05:00:00.000Z");
/** 07:00 on 10 March 2099: inside the first March 2099 period. */
export const MID_MARCH = new Date("2099-03-10T05:00:00.000Z");

/** Sets the settings row to the default UIF (1% each way, no reference), so a test does not depend on the live row. */
export async function setDefaultUif(tx: Tx): Promise<void> {
  await tx.wagesSettings.update({
    where: { id: "singleton" },
    data: { uifEmployeeBps: 100, uifEmployerBps: 100, uifReference: null },
    select: { id: true },
  });
}

/** A worker with a PIN in a team, with a fixed name so the sheet's order is known. */
export async function makeNamedWorker(
  tx: Tx,
  name: string,
): Promise<{ memberId: string; teamId: string }> {
  const worker = await makeWorker(tx);
  await tx.teamMember.update({
    where: { id: worker.memberId },
    data: { name },
    select: { id: true },
  });
  return worker;
}

/** A draft sheet row for the half-month that holds `date` (default 2 March 2099). */
export async function makeSheetRow(
  tx: Tx,
  date = "2099-03-02",
  over: Partial<Prisma.PaySheetUncheckedCreateInput> = {},
): Promise<{ id: string; start: string; end: string }> {
  const p = periodFor(date);
  const row = await tx.paySheet.create({
    data: {
      id: randomUUID(),
      periodStart: fromDateString(p.start),
      periodEnd: fromDateString(p.end),
      payDate: fromDateString(p.payDate),
      ...over,
    },
    select: { id: true },
  });
  return { id: row.id, start: p.start, end: p.end };
}

export async function giveRate(
  tx: Tx,
  memberId: string,
  effectiveFrom: string,
  dayRateCents = 35000,
): Promise<void> {
  await tx.workerRate.create({
    data: {
      memberId,
      effectiveFrom: fromDateString(effectiveFrom),
      dayRateCents,
      createdById: "ZZ E2E",
    },
    select: { id: true },
  });
}

/** A clean checked in and signed out day (location at both ends, so it carries no flag). */
export async function giveDay(
  tx: Tx,
  worker: { memberId: string; teamId: string },
  date: string,
  part: "FULL" | "HALF" = "FULL",
  over: Partial<Prisma.AttendanceUncheckedCreateInput> = {},
): Promise<void> {
  await tx.attendance.create({
    data: {
      id: randomUUID(),
      memberId: worker.memberId,
      teamId: worker.teamId,
      date: fromDateString(date),
      source: "CHECKED_IN",
      dayPart: part,
      checkInAt: new Date(`${date}T05:00:00.000Z`),
      checkInLat: -26.2,
      checkInLng: 28.04,
      checkInAccuracy: 20,
      locationMissing: false,
      photoState: "DELETED",
      checkOutAt: new Date(`${date}T13:00:00.000Z`),
      checkOutKind: "ALL",
      checkOutLat: -26.2,
      checkOutLng: 28.04,
      createdById: "ZZ E2E",
      ...over,
    },
    select: { id: true },
  });
}
