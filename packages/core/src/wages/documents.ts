import { z } from "zod";
import { formatCompanyAddress } from "../company/format";
import { getCompanyProfile } from "../company/profile";
import { assertRole, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { formatZAR } from "../money";
import { formatDateSA, fromDateString, todaySA } from "../quotes/reference";
import { ADJUSTMENT_KIND_WORDS, isAddition, SHEET_STATUS_WORDS } from "./labels";
import { bpsToPercent, halfDayPay, type DayDetail } from "./math";
import { loadSheet, type SheetLine, type SheetView } from "./sheet";
import type { WagesStore } from "./store";

export type DocumentStore = WagesStore &
  Pick<Db, "companyLogo" | "organisationSettings" | "quoteWording">;

/** ACE's own details as printed on the sheet and the payslips. */
export type WagesBusiness = {
  legalName: string;
  tradingName: string;
  registrationNumber: string;
  phone: string;
  email: string;
  website: string;
  address: string | null;
};

export type SheetDocument = {
  business: WagesBusiness;
  periodLabel: string;
  payDateLabel: string;
  statusLabel: string;
  /** Shown while the sheet is still a draft. */
  draftNote: string | null;
  generatedDate: string;
  rows: {
    key: string;
    name: string;
    jobTitle: string;
    days: string;
    gross: string;
    uifEmployee: string;
    deductions: string;
    net: string;
  }[];
  totals: {
    workers: string;
    gross: string;
    uifEmployee: string;
    uifEmployer: string;
    deductions: string;
    net: string;
  };
  uifRateNote: string;
  uifReference: string | null;
};

export type PayslipDocument = {
  business: WagesBusiness;
  workerName: string;
  jobTitle: string;
  periodLabel: string;
  payDateLabel: string;
  paidOnLabel: string;
  earnings: { key: string; description: string; detail: string; amount: string }[];
  grossLabel: string;
  deductions: { key: string; description: string; detail: string; amount: string }[];
  totalDeductionsLabel: string;
  netLabel: string;
  employerUif: { rateNote: string; amount: string };
  uifReference: string | null;
};

const dayLabel = (date: string): string => formatDateSA(fromDateString(date));

function daysText(fullDays: number, halfDays: number): string {
  const parts: string[] = [];
  if (fullDays > 0) parts.push(`${fullDays} full`);
  if (halfDays > 0) parts.push(`${halfDays} half`);
  return parts.length === 0 ? "None" : parts.join(", ");
}

export function buildSheetDocument(
  view: SheetView,
  business: WagesBusiness,
  now: Date,
): SheetDocument {
  return {
    business,
    periodLabel: view.label,
    payDateLabel: dayLabel(view.payDate),
    statusLabel:
      view.status === "DRAFT"
        ? "Draft"
        : view.status === "PAID"
          ? "Paid"
          : SHEET_STATUS_WORDS.APPROVED,
    draftNote:
      view.status === "DRAFT" ? "Draft: the figures change until the sheet is approved." : null,
    generatedDate: dayLabel(todaySA(now)),
    rows: view.lines.map((line) => ({
      key: line.memberId,
      name: line.workerName,
      jobTitle: line.jobTitle,
      days: daysText(line.fullDays, line.halfDays),
      gross: formatZAR(line.grossCents),
      uifEmployee: formatZAR(line.uifEmployeeCents),
      deductions: formatZAR(line.deductionsCents),
      net: formatZAR(line.netCents),
    })),
    totals: {
      workers: String(view.totals.workers),
      gross: formatZAR(view.totals.grossCents),
      uifEmployee: formatZAR(view.totals.uifEmployeeCents),
      uifEmployer: formatZAR(view.totals.uifEmployerCents),
      deductions: formatZAR(view.totals.deductionsCents),
      net: formatZAR(view.totals.netCents),
    },
    uifRateNote: `UIF: ${bpsToPercent(view.uifEmployeeBps)}% is taken from the worker and ${bpsToPercent(view.uifEmployerBps)}% is added by the employer.`,
    uifReference: view.uifReference,
  };
}

/** Days grouped by part and rate, in the order they first appear. */
function groupDays(details: readonly DayDetail[]) {
  const groups = new Map<string, { part: "FULL" | "HALF"; rateCents: number; count: number }>();
  for (const d of details) {
    const key = `${d.part}:${d.rateCents}`;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { part: d.part, rateCents: d.rateCents, count: 1 });
  }
  return [...groups.values()];
}

export function buildPayslipDocument(
  view: SheetView,
  line: SheetLine,
  business: WagesBusiness,
): PayslipDocument {
  const earnings: PayslipDocument["earnings"] = groupDays(line.dayDetail).map((g) => {
    const unit = g.part === "HALF" ? halfDayPay(g.rateCents) : g.rateCents;
    return {
      key: `${g.part}:${g.rateCents}`,
      description: g.part === "HALF" ? "Half days" : "Full days",
      detail:
        g.part === "HALF"
          ? `${g.count} x ${formatZAR(unit)} (half of ${formatZAR(g.rateCents)})`
          : `${g.count} x ${formatZAR(unit)}`,
      amount: formatZAR(g.count * unit),
    };
  });
  const deductions: PayslipDocument["deductions"] = [
    {
      key: "uif",
      description: "UIF",
      detail: `${bpsToPercent(view.uifEmployeeBps)}% of gross pay`,
      amount: formatZAR(line.uifEmployeeCents),
    },
  ];
  for (const a of line.adjustments) {
    const row = {
      key: a.id,
      description: ADJUSTMENT_KIND_WORDS[a.kind],
      detail: a.note,
      amount: formatZAR(a.amountCents),
    };
    if (isAddition(a.kind)) earnings.push(row);
    else deductions.push(row);
  }
  return {
    business,
    workerName: line.workerName,
    jobTitle: line.jobTitle,
    periodLabel: view.label,
    payDateLabel: dayLabel(view.payDate),
    paidOnLabel: view.paidOn === null ? dayLabel(view.payDate) : dayLabel(view.paidOn),
    earnings,
    grossLabel: formatZAR(line.grossCents),
    deductions,
    totalDeductionsLabel: formatZAR(line.uifEmployeeCents + line.deductionsCents),
    netLabel: formatZAR(line.netCents),
    employerUif: {
      rateNote: `${bpsToPercent(view.uifEmployerBps)}% of gross pay, paid by the employer`,
      amount: formatZAR(line.uifEmployerCents),
    },
    uifReference: view.uifReference,
  };
}

export const sheetPdfFilename = (periodStart: string): string => `wages-${periodStart}.pdf`;

export function payslipPdfFilename(periodEnd: string, workerName: string): string {
  const slug = workerName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `payslip-${periodEnd}-${slug === "" ? "worker" : slug}.pdf`;
}

export async function businessOf(
  store: Pick<Db, "companyLogo" | "organisationSettings" | "quoteWording">,
  actor: Actor,
): Promise<WagesBusiness> {
  const profile = await getCompanyProfile(store, actor);
  return {
    legalName: profile.legalName,
    tradingName: profile.tradingName,
    registrationNumber: profile.registrationNumber,
    phone: profile.phone,
    email: profile.email,
    website: profile.website,
    address: formatCompanyAddress(profile.address),
  };
}

/** The sheet PDF's data, for a draft, approved or paid sheet. Owner only. Null when there is no such sheet. */
export async function loadSheetDocument(
  store: DocumentStore,
  actor: Actor,
  sheetId: string,
  now: Date = new Date(),
): Promise<{ doc: SheetDocument; filename: string } | null> {
  assertRole(actor, OWNER_ONLY);
  const view = await loadSheet(store, sheetId, now);
  if (!view) return null;
  const business = await businessOf(store, actor);
  return {
    doc: buildSheetDocument(view, business, now),
    filename: sheetPdfFilename(view.periodStart),
  };
}

/** One worker's payslip data. Owner only. Null unless the sheet is paid and the worker is on it. */
export async function loadPayslipDocument(
  store: DocumentStore,
  actor: Actor,
  sheetId: string,
  memberId: string,
  now: Date = new Date(),
): Promise<{ doc: PayslipDocument; filename: string } | null> {
  assertRole(actor, OWNER_ONLY);
  if (!z.uuid().safeParse(memberId).success) return null;
  const view = await loadSheet(store, sheetId, now);
  if (!view || view.status !== "PAID") return null;
  const line = view.lines.find((l) => l.memberId === memberId);
  if (!line) return null;
  const business = await businessOf(store, actor);
  return {
    doc: buildPayslipDocument(view, line, business),
    filename: payslipPdfFilename(view.periodEnd, line.workerName),
  };
}
