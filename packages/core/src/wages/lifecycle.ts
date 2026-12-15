import { z } from "zod";
import { lockPeriod } from "../attendance/period-lock";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { fromDateString, toDateString, todaySA } from "../quotes/reference";
import { WAGES_MESSAGES as W, type SheetStatus } from "./labels";
import { markPaidSchema, reopenSchema, type MarkPaidInput, type ReopenInput } from "./schemas";
import { approveBlocker, loadSheet } from "./sheet";
import { logWagesEvent, type WagesStore } from "./store";

/** Takes the sheet's period lock. A bad or unknown id is "sheet not found". */
async function lockSheet(store: WagesStore, sheetId: string): Promise<void> {
  if (!z.uuid().safeParse(sheetId).success) throw new DomainError(W.sheetNotFound);
  const head = await store.paySheet.findUnique({
    where: { id: sheetId },
    select: { periodStart: true },
  });
  if (!head) throw new DomainError(W.sheetNotFound);
  await lockPeriod(store, toDateString(head.periodStart));
}

/** Only an approved sheet can be paid or reopened; say plainly why another state cannot. */
function mustBeApproved(status: SheetStatus): void {
  if (status === "PAID") throw new DomainError(W.sheetPaid);
  if (status === "DRAFT") throw new DomainError(W.sheetNotApproved);
}

/**
 * Freezes a draft sheet: writes one line per worker, sets the status to APPROVED and, because the period lock
 * is held, no attendance change for that period can slip in. Owner only.
 */
export async function approveSheet(
  store: WagesStore,
  actor: Actor,
  sheetId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  await lockSheet(store, sheetId);
  const view = await loadSheet(store, sheetId, now);
  if (!view) throw new DomainError(W.sheetNotFound);
  if (view.status === "PAID") throw new DomainError(W.sheetPaid);
  if (view.status !== "DRAFT") throw new DomainError(W.sheetNotDraft);
  const blocked = approveBlocker(view, todaySA(now));
  if (blocked !== null) throw new DomainError(blocked);
  await store.paySheet.update({
    where: { id: sheetId },
    data: {
      status: "APPROVED",
      approvedAt: now,
      approvedById: actor.id,
      uifEmployeeBps: view.uifEmployeeBps,
      uifEmployerBps: view.uifEmployerBps,
    },
    select: { id: true },
  });
  await store.paySheetLine.createMany({
    data: view.lines.map((line) => ({
      sheetId,
      memberId: line.memberId,
      workerName: line.workerName,
      jobTitle: line.jobTitle,
      fullDays: line.fullDays,
      halfDays: line.halfDays,
      dayDetail: line.dayDetail.map((d) => ({
        date: d.date,
        part: d.part,
        rateCents: d.rateCents,
      })),
      daysPayCents: line.daysPayCents,
      extraGrossCents: line.extraGrossCents,
      grossCents: line.grossCents,
      uifEmployeeCents: line.uifEmployeeCents,
      uifEmployerCents: line.uifEmployerCents,
      deductionsCents: line.deductionsCents,
      netCents: line.netCents,
    })),
  });
  await logWagesEvent(store, actor, "wages.sheet_approved", "pay_sheet", sheetId, {
    workers: view.lines.length,
  });
}

/** Marks an approved sheet as paid on a date (not before the period starts, not in the future). Owner only. */
export async function markSheetPaid(
  store: WagesStore,
  actor: Actor,
  input: MarkPaidInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = markPaidSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { sheetId, paidOn } = parsed.data;
  await lockSheet(store, sheetId);
  const sheet = await store.paySheet.findUnique({
    where: { id: sheetId },
    select: { status: true, periodStart: true },
  });
  if (!sheet) throw new DomainError(W.sheetNotFound);
  mustBeApproved(sheet.status);
  if (paidOn < toDateString(sheet.periodStart) || paidOn > todaySA(now)) {
    throw new DomainError(W.badPayDate);
  }
  await store.paySheet.update({
    where: { id: sheetId },
    data: { status: "PAID", paidOn: fromDateString(paidOn), paidById: actor.id },
    select: { id: true },
  });
  await logWagesEvent(store, actor, "wages.sheet_paid", "pay_sheet", sheetId, { paidOn });
}

/**
 * Takes an approved (not yet paid) sheet back to a draft: the frozen lines are deleted and the reason is
 * logged. The extra pay lines stay. Owner only.
 */
export async function reopenSheet(
  store: WagesStore,
  actor: Actor,
  input: ReopenInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = reopenSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { sheetId, reason } = parsed.data;
  await lockSheet(store, sheetId);
  const sheet = await store.paySheet.findUnique({
    where: { id: sheetId },
    select: { status: true },
  });
  if (!sheet) throw new DomainError(W.sheetNotFound);
  mustBeApproved(sheet.status);
  await store.paySheet.update({
    where: { id: sheetId },
    data: {
      status: "DRAFT",
      approvedAt: null,
      approvedById: null,
      uifEmployeeBps: null,
      uifEmployerBps: null,
    },
    select: { id: true },
  });
  await store.paySheetLine.deleteMany({ where: { sheetId } });
  await logWagesEvent(store, actor, "wages.sheet_reopened", "pay_sheet", sheetId, { reason });
}
