import { z } from "zod";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { formatInvoiceReference } from "../invoices/reference";
import { fromDateString, todaySA, toDateString } from "../quotes/reference";
import { MAX_AUTO_MONTHS } from "./config";
import { computeDraft, type DraftItem } from "./draft";
import {
  COMMISSION_MESSAGES as C,
  COMMISSION_RULE_WORDS,
  COMMISSION_STATUS_WORDS,
  type CommissionStatus,
} from "./labels";
import { monthFor, monthLabel, previousMonth, type CommissionMonth } from "./months";
import { commissionOn, readCommissionSettings } from "./settings";
import type { CommissionStore } from "./store";

export type CommissionStatementItem = DraftItem & {
  key: string;
  ruleWord: string;
  isClawback: boolean;
  customerName: string;
  invoiceReference: string;
};

export type CommissionStatementView = {
  id: string;
  staffUserId: string;
  staffName: string;
  /** First day of the month. */
  month: string;
  monthLabel: string;
  end: string;
  payDate: string;
  status: CommissionStatus;
  approvedAt: string | null;
  paidOn: string | null;
  /** False while commission is switched off (a draft then shows nothing). */
  enabled: boolean;
  items: CommissionStatementItem[];
  totalCents: number;
};

export type CommissionStatementRow = {
  id: string;
  month: string;
  monthLabel: string;
  payDate: string;
  status: CommissionStatus;
  statusWord: string;
  earnerName: string;
  itemCount: number;
  totalCents: number;
};

/** Why a draft cannot be approved yet, or null. (The order of months is checked where the lock is held.) */
export function commissionApproveBlocker(
  view: Pick<CommissionStatementView, "end" | "enabled">,
  today: string,
): string | null {
  if (!view.enabled) return C.notEnabled;
  if (today <= view.end) return C.monthNotEnded;
  return null;
}

type Head = {
  id: string;
  staffUserId: string;
  month: Date;
  status: CommissionStatus;
  approvedAt: Date | null;
  paidOn: Date | null;
  staffUser: { name: string };
};

/** The items of a draft, or the frozen lines of an approved or paid statement. */
async function itemsOf(
  store: CommissionStore,
  head: Head,
  month: CommissionMonth,
): Promise<{ items: DraftItem[]; enabled: boolean }> {
  if (head.status !== "DRAFT") {
    const lines = await store.commissionLine.findMany({
      where: { statementId: head.id },
      orderBy: [{ receivedOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        rule: true,
        paymentAllocationId: true,
        reversesLineId: true,
        customerId: true,
        invoiceId: true,
        receivedOn: true,
        allocatedCents: true,
        baseCents: true,
        rateBps: true,
        commissionCents: true,
      },
    });
    return {
      enabled: true,
      items: lines.map((l) => ({
        allocationId: l.paymentAllocationId,
        reversesLineId: l.reversesLineId,
        rule: l.rule,
        customerId: l.customerId,
        invoiceId: l.invoiceId,
        receivedOn: toDateString(l.receivedOn),
        allocatedCents: l.allocatedCents,
        baseCents: l.baseCents,
        rateBps: l.rateBps,
        commissionCents: l.commissionCents,
      })),
    };
  }
  const settings = await readCommissionSettings(store);
  const on = commissionOn(settings);
  if (!on) return { items: [], enabled: false };
  const earlier = await store.commissionStatement.findMany({
    where: { staffUserId: head.staffUserId, status: "DRAFT", month: { lt: head.month } },
    orderBy: { month: "desc" },
    select: { month: true },
  });
  const latest = earlier[0];
  const items = await computeDraft(store, {
    earnerId: head.staffUserId,
    month,
    cutoff: latest ? monthFor(toDateString(latest.month)).end : null,
    withClawbacks: earlier.length === 0,
    settings: {
      managerId: on.managerId,
      startsOn: on.startsOn,
      rates: {
        managerMonthlyBps: settings.managerMonthlyBps,
        ownerFirstInvoiceBps: settings.ownerFirstInvoiceBps,
        onceOffBps: settings.onceOffBps,
        firstYearMonths: settings.firstYearMonths,
      },
    },
  });
  return { items, enabled: true };
}

/**
 * One statement with its items and total: a live draft, or the frozen lines. No role check: callers check
 * the owner. Null when the id is unknown. Customer names are read now, so an anonymised customer shows as
 * "Anonymised customer".
 */
export async function loadCommissionStatement(
  store: CommissionStore,
  statementId: string,
): Promise<CommissionStatementView | null> {
  if (!z.uuid().safeParse(statementId).success) return null;
  const head = await store.commissionStatement.findUnique({
    where: { id: statementId },
    select: {
      id: true,
      staffUserId: true,
      month: true,
      status: true,
      approvedAt: true,
      paidOn: true,
      staffUser: { select: { name: true } },
    },
  });
  if (!head) return null;
  const month = monthFor(toDateString(head.month));
  const { items, enabled } = await itemsOf(store, head, month);
  const customerIds = [...new Set(items.map((i) => i.customerId))];
  const invoiceIds = [...new Set(items.map((i) => i.invoiceId))];
  const customers = customerIds.length
    ? await store.customer.findMany({
        where: { id: { in: customerIds } },
        select: { id: true, displayName: true },
      })
    : [];
  const invoices = invoiceIds.length
    ? await store.invoice.findMany({
        where: { id: { in: invoiceIds } },
        select: { id: true, numberYear: true, numberSeq: true },
      })
    : [];
  const nameOf = new Map(customers.map((c) => [c.id, c.displayName]));
  const refOf = new Map(invoices.map((i) => [i.id, formatInvoiceReference(i) ?? "Invoice"]));
  const full: CommissionStatementItem[] = items.map((i, index) => ({
    ...i,
    key: i.allocationId ?? i.reversesLineId ?? String(index),
    ruleWord: COMMISSION_RULE_WORDS[i.rule],
    isClawback: i.rule === "CLAWBACK",
    customerName: nameOf.get(i.customerId) ?? "Customer",
    invoiceReference: refOf.get(i.invoiceId) ?? "Invoice",
  }));
  return {
    id: head.id,
    staffUserId: head.staffUserId,
    staffName: head.staffUser.name,
    month: month.start,
    monthLabel: monthLabel(month),
    end: month.end,
    payDate: month.payDate,
    status: head.status,
    approvedAt: head.approvedAt ? head.approvedAt.toISOString() : null,
    paidOn: head.paidOn ? toDateString(head.paidOn) : null,
    enabled,
    items: full,
    totalCents: full.reduce((sum, i) => sum + i.commissionCents, 0),
  };
}

/** One statement for the owner's page. Unknown id: "not found". Owner only. */
export async function getCommissionStatement(
  store: CommissionStore,
  actor: Actor,
  statementId: string,
): Promise<CommissionStatementView> {
  assertRole(actor, OWNER_ONLY);
  const view = await loadCommissionStatement(store, statementId);
  if (!view) throw new DomainError(C.statementNotFound);
  return view;
}

/**
 * Makes sure the commission manager has a draft statement for every month from the start date to this month
 * (at most the last MAX_AUTO_MONTHS). Does nothing while commission is off. Returns how many were created.
 * Owner only. Safe to call on every page load.
 */
export async function ensureCommissionStatements(
  store: CommissionStore,
  actor: Actor,
  now: Date = new Date(),
): Promise<number> {
  assertRole(actor, OWNER_ONLY);
  const on = commissionOn(await readCommissionSettings(store));
  if (!on) return 0;
  const startMonth = monthFor(on.startsOn).start;
  const months: CommissionMonth[] = [];
  let m = monthFor(todaySA(now));
  for (let i = 0; i < MAX_AUTO_MONTHS && m.start >= startMonth; i++) {
    months.push(m);
    m = previousMonth(m);
  }
  if (months.length === 0) return 0;
  const { count } = await store.commissionStatement.createMany({
    data: months.map((x) => ({
      staffUserId: on.managerId,
      month: fromDateString(x.start),
      payDate: fromDateString(x.payDate),
    })),
    skipDuplicates: true,
  });
  return count;
}

/** The latest statements, newest month first, with their totals. Owner only. */
export async function listCommissionStatements(
  store: CommissionStore,
  actor: Actor,
): Promise<CommissionStatementRow[]> {
  assertRole(actor, OWNER_ONLY);
  const heads = await store.commissionStatement.findMany({
    orderBy: [{ month: "desc" }, { createdAt: "asc" }],
    take: MAX_AUTO_MONTHS,
    select: {
      id: true,
      month: true,
      status: true,
      staffUser: { select: { name: true } },
    },
  });
  const frozenIds = heads.filter((h) => h.status !== "DRAFT").map((h) => h.id);
  const sums = frozenIds.length
    ? await store.commissionLine.groupBy({
        by: ["statementId"],
        where: { statementId: { in: frozenIds } },
        _sum: { commissionCents: true },
        _count: { _all: true },
      })
    : [];
  const sumOf = new Map(sums.map((s) => [s.statementId, s]));
  const rows: CommissionStatementRow[] = [];
  for (const h of heads) {
    const month = monthFor(toDateString(h.month));
    let total = 0;
    let count = 0;
    if (h.status === "DRAFT") {
      const v = await loadCommissionStatement(store, h.id);
      total = v?.totalCents ?? 0;
      count = v?.items.length ?? 0;
    } else {
      total = sumOf.get(h.id)?._sum.commissionCents ?? 0;
      count = sumOf.get(h.id)?._count._all ?? 0;
    }
    rows.push({
      id: h.id,
      month: month.start,
      monthLabel: monthLabel(month),
      payDate: month.payDate,
      status: h.status,
      statusWord: COMMISSION_STATUS_WORDS[h.status],
      earnerName: h.staffUser.name,
      itemCount: count,
      totalCents: total,
    });
  }
  return rows;
}
