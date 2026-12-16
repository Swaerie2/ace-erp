// The four files for the accountant. Owner only, read only, plus one audit line per download (who, which
// file, the range and the row count; never any row data).

import { recordAudit } from "../audit";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { formatCustomerNumber } from "../customers/number";
import { formatInvoiceReference } from "../invoices/reference";
import { toDateString, todaySA } from "../quotes/reference";
import { ANONYMISED_CLIENT } from "../reports/labels";
import { buildCsv, csvDays, type CsvCell } from "./csv";
import {
  COMMISSION_COLUMNS,
  INVOICE_COLUMNS,
  INVOICE_STATUS_WORDS,
  INVOICE_TYPE_WORDS,
  MAX_EXPORT_ROWS,
  PAY_STATUS_WORDS,
  PAYMENT_COLUMNS,
  PAYMENT_STATUS_WORDS,
  WAGES_COLUMNS,
} from "./labels";
import {
  checkExportRange,
  exportDateRange,
  exportFilename,
  exportInstantRange,
  type ExportKind,
  type ExportRange,
} from "./range";
import type { ExportStore } from "./store";

export type ExportInput = {
  from?: string | null;
  to?: string | null;
  /** For tests. */
  now?: Date;
  /** For tests: a lower row limit (never above MAX_EXPORT_ROWS). */
  maxRows?: number;
};

export type ExportFile = {
  kind: ExportKind;
  range: ExportRange;
  filename: string;
  /** The whole file, byte order mark included. */
  csv: string;
  /** Data rows (the header row not counted). */
  rows: number;
};

const COUNTED = ["APPROVED", "PAID"] as const;

type Prepared = { range: ExportRange; limit: number };

/** The owner check comes first, then the range (refused, not replaced, when wrong: the link came from the page). */
function prepare(actor: Actor, input: ExportInput): Prepared {
  assertRole(actor, OWNER_ONLY);
  const today = todaySA(input.now ?? new Date());
  const checked = checkExportRange(input.from, input.to, today);
  if (!checked.ok) {
    throw new DomainError(
      `${checked.problem} Go back to the export page and pick the dates again.`,
    );
  }
  const limit = Math.min(input.maxRows ?? MAX_EXPORT_ROWS, MAX_EXPORT_ROWS);
  return { range: checked.range, limit };
}

/** Rows are read with `take: limit + 1`, so one too many means the range holds more than the limit. */
function refuseTooMany(found: number, limit: number): void {
  if (found > limit) {
    throw new DomainError(
      `This range holds more than ${limit.toLocaleString("en-ZA")} rows for this file. Pick a shorter range.`,
    );
  }
}

async function finish(
  store: ExportStore,
  actor: Actor,
  kind: ExportKind,
  range: ExportRange,
  header: readonly string[],
  rows: CsvCell[][],
): Promise<ExportFile> {
  const csv = buildCsv(header, rows);
  await recordAudit(store, {
    actorType: "STAFF",
    actorId: actor.id,
    action: "accounting.exported",
    entityType: "accounting_export",
    after: { file: kind, from: range.from, to: range.to, rows: rows.length },
    ...(actor.ip ? { ip: actor.ip } : {}),
    ...(actor.userAgent ? { userAgent: actor.userAgent } : {}),
  });
  return { kind, range, filename: exportFilename(kind, range), csv, rows: rows.length };
}

type Party = { number: number; displayName: string; anonymisedAt: Date | null };
const PARTY = { select: { number: true, displayName: true, anonymisedAt: true } } as const;
const nameOf = (c: Party): string => (c.anonymisedAt ? ANONYMISED_CLIENT : c.displayName);
const dateOrEmpty = (d: Date | null): string => (d ? toDateString(d) : "");

/**
 * One row per ISSUED or VOID invoice whose issue date in South Africa is in the range. Paid to date counts only
 * payments that are not voided; the balance of a void invoice is 0.00.
 */
export async function exportInvoicesCsv(
  store: ExportStore,
  actor: Actor,
  input: ExportInput,
): Promise<ExportFile> {
  const { range, limit } = prepare(actor, input);
  const where = {
    status: { in: ["ISSUED" as const, "VOID" as const] },
    issuedAt: exportInstantRange(range),
  };
  const [invoices, paid] = await Promise.all([
    store.invoice.findMany({
      where,
      select: {
        id: true,
        numberYear: true,
        numberSeq: true,
        issuedAt: true,
        dueDate: true,
        kind: true,
        serviceMonth: true,
        status: true,
        totalCents: true,
        customer: PARTY,
        billTo: PARTY,
      },
      orderBy: [{ issuedAt: "asc" }, { numberYear: "asc" }, { numberSeq: "asc" }],
      take: limit + 1,
    }),
    store.paymentAllocation.groupBy({
      by: ["invoiceId"],
      where: { payment: { voidedAt: null }, invoice: where },
      _sum: { amountCents: true },
    }),
  ]);
  refuseTooMany(invoices.length, limit);
  const paidOf = new Map(paid.map((p) => [p.invoiceId, p._sum.amountCents ?? 0]));

  const rows = invoices.map((inv): CsvCell[] => {
    const total = inv.totalCents ?? 0;
    const paidCents = paidOf.get(inv.id) ?? 0;
    const status = inv.status === "VOID" ? "VOID" : "ISSUED";
    return [
      formatInvoiceReference(inv) ?? "",
      inv.issuedAt ? todaySA(inv.issuedAt) : "",
      dateOrEmpty(inv.dueDate),
      formatCustomerNumber(inv.customer.number),
      nameOf(inv.customer),
      formatCustomerNumber(inv.billTo.number),
      nameOf(inv.billTo),
      INVOICE_TYPE_WORDS[inv.kind],
      inv.serviceMonth ? toDateString(inv.serviceMonth).slice(0, 7) : "",
      INVOICE_STATUS_WORDS[status],
      { cents: total },
      { cents: paidCents },
      { cents: status === "VOID" ? 0 : total - paidCents },
    ];
  });
  return finish(store, actor, "invoices", range, INVOICE_COLUMNS, rows);
}

/**
 * One row per payment received in the range, voided ones included and marked Voided. Applied to lists the
 * invoices the payment was allocated to (a voided payment keeps its allocations as history); Unapplied is the
 * amount less those allocations. The void reason is never exported.
 */
export async function exportPaymentsCsv(
  store: ExportStore,
  actor: Actor,
  input: ExportInput,
): Promise<ExportFile> {
  const { range, limit } = prepare(actor, input);
  const payments = await store.payment.findMany({
    where: { receivedOn: exportDateRange(range) },
    select: {
      receivedOn: true,
      amountCents: true,
      reference: true,
      voidedAt: true,
      payer: PARTY,
      allocations: {
        select: { amountCents: true, invoice: { select: { numberYear: true, numberSeq: true } } },
        orderBy: [{ invoice: { numberYear: "asc" } }, { invoice: { numberSeq: "asc" } }],
      },
    },
    orderBy: [{ receivedOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    take: limit + 1,
  });
  refuseTooMany(payments.length, limit);

  const rows = payments.map((p): CsvCell[] => {
    const applied = p.allocations.reduce((sum, a) => sum + a.amountCents, 0);
    const refs = p.allocations.flatMap((a) => formatInvoiceReference(a.invoice) ?? []);
    return [
      toDateString(p.receivedOn),
      formatCustomerNumber(p.payer.number),
      nameOf(p.payer),
      { cents: p.amountCents },
      p.reference ?? "",
      refs.join("; "),
      { cents: p.amountCents - applied },
      p.voidedAt ? PAYMENT_STATUS_WORDS.voided : PAYMENT_STATUS_WORDS.received,
    ];
  });
  return finish(store, actor, "payments", range, PAYMENT_COLUMNS, rows);
}

/** One row per worker per APPROVED or PAID pay sheet whose pay date is in the range, from the frozen lines. */
export async function exportWagesCsv(
  store: ExportStore,
  actor: Actor,
  input: ExportInput,
): Promise<ExportFile> {
  const { range, limit } = prepare(actor, input);
  const lines = await store.paySheetLine.findMany({
    where: { sheet: { status: { in: [...COUNTED] }, payDate: exportDateRange(range) } },
    select: {
      workerName: true,
      jobTitle: true,
      fullDays: true,
      halfDays: true,
      grossCents: true,
      uifEmployeeCents: true,
      uifEmployerCents: true,
      deductionsCents: true,
      netCents: true,
      sheet: { select: { payDate: true, periodStart: true, periodEnd: true, status: true } },
    },
    orderBy: [
      { sheet: { payDate: "asc" } },
      { sheet: { periodStart: "asc" } },
      { workerName: "asc" },
      { id: "asc" },
    ],
    take: limit + 1,
  });
  refuseTooMany(lines.length, limit);

  const rows = lines.map((l): CsvCell[] => [
    toDateString(l.sheet.payDate),
    toDateString(l.sheet.periodStart),
    toDateString(l.sheet.periodEnd),
    l.workerName,
    l.jobTitle,
    csvDays(l.fullDays, l.halfDays),
    { cents: l.grossCents },
    { cents: l.uifEmployeeCents },
    { cents: l.uifEmployerCents },
    { cents: l.deductionsCents },
    { cents: l.netCents },
    l.sheet.status === "PAID" ? PAY_STATUS_WORDS.PAID : PAY_STATUS_WORDS.APPROVED,
  ]);
  return finish(store, actor, "wages", range, WAGES_COLUMNS, rows);
}

/**
 * One row per APPROVED or PAID commission statement whose pay date is in the range. Payments counted is the
 * number of lines that are not clawbacks; the total adds every line, so clawbacks (negative) net off.
 */
export async function exportCommissionCsv(
  store: ExportStore,
  actor: Actor,
  input: ExportInput,
): Promise<ExportFile> {
  const { range, limit } = prepare(actor, input);
  const where = { status: { in: [...COUNTED] }, payDate: exportDateRange(range) };
  const [statements, sums] = await Promise.all([
    store.commissionStatement.findMany({
      where,
      select: {
        id: true,
        month: true,
        payDate: true,
        status: true,
        staffUser: { select: { name: true } },
        _count: { select: { lines: { where: { rule: { not: "CLAWBACK" } } } } },
      },
      orderBy: [
        { payDate: "asc" },
        { month: "asc" },
        { staffUser: { name: "asc" } },
        { id: "asc" },
      ],
      take: limit + 1,
    }),
    store.commissionLine.groupBy({
      by: ["statementId"],
      where: { statement: where },
      _sum: { commissionCents: true },
    }),
  ]);
  refuseTooMany(statements.length, limit);
  const totalOf = new Map(sums.map((s) => [s.statementId, s._sum.commissionCents ?? 0]));

  const rows = statements.map((s): CsvCell[] => [
    toDateString(s.month).slice(0, 7),
    s.staffUser.name,
    toDateString(s.payDate),
    String(s._count.lines),
    { cents: totalOf.get(s.id) ?? 0 },
    s.status === "PAID" ? PAY_STATUS_WORDS.PAID : PAY_STATUS_WORDS.APPROVED,
  ]);
  return finish(store, actor, "commission", range, COMMISSION_COLUMNS, rows);
}
