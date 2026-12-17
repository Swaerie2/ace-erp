import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { addDays, fromDateString, toDateString } from "../quotes/reference";
import type { CommissionRule } from "./labels";
import { allocatedBase, chooseRule, commissionOf } from "./math";
import type { CommissionMonth } from "./months";
import type { CommissionRates } from "./settings";

export type DraftItem = {
  allocationId: string | null;
  reversesLineId: string | null;
  rule: CommissionRule;
  customerId: string;
  invoiceId: string;
  receivedOn: string;
  allocatedCents: number;
  baseCents: number;
  rateBps: number;
  commissionCents: number;
};

export type DraftStore = Pick<Db, "paymentAllocation" | "invoice" | "commissionLine">;

export type DraftInput = {
  earnerId: string;
  month: CommissionMonth;
  /** Payments received on or before this day belong to an earlier draft month. Null: no earlier draft. */
  cutoff: string | null;
  /** Money taken back is shown only on the earliest draft. */
  withClawbacks: boolean;
  settings: { managerId: string; startsOn: string; rates: CommissionRates };
};

/**
 * The commission lines a draft statement would hold right now, worked out from the payments. Pure reading:
 * writes nothing. Approving freezes exactly this list.
 */
export async function computeDraft(store: DraftStore, input: DraftInput): Promise<DraftItem[]> {
  const { earnerId, month, cutoff, withClawbacks, settings } = input;
  const afterCutoff = cutoff === null ? null : addDays(cutoff, 1);
  const lower =
    afterCutoff !== null && afterCutoff > settings.startsOn ? afterCutoff : settings.startsOn;
  const brought: Prisma.CustomerWhereInput[] = [{ broughtById: earnerId }];
  if (earnerId === settings.managerId) brought.push({ broughtById: null });

  const allocations = await store.paymentAllocation.findMany({
    where: {
      payment: {
        voidedAt: null,
        receivedOn: { gte: fromDateString(lower), lte: fromDateString(month.end) },
      },
      invoice: { status: "ISSUED", customer: { OR: brought } },
    },
    orderBy: [{ payment: { receivedOn: "asc" } }, { id: "asc" }],
    select: {
      id: true,
      amountCents: true,
      payment: { select: { receivedOn: true } },
      invoice: {
        select: {
          id: true,
          kind: true,
          serviceMonth: true,
          totalCents: true,
          customerId: true,
          customer: {
            select: {
              broughtById: true,
              // An accepted imported agreement marks an existing client (a removed one is WITHDRAWN).
              quotes: {
                where: { importedAt: { not: null }, status: "ACCEPTED" },
                select: { id: true },
                take: 1,
              },
            },
          },
          lines: { where: { kind: "LATE_FEE" }, select: { amountCents: true } },
        },
      },
    },
  });

  const counted = new Map<string, number>();
  if (allocations.length > 0) {
    const sums = await store.commissionLine.groupBy({
      by: ["paymentAllocationId"],
      where: { paymentAllocationId: { in: allocations.map((a) => a.id) } },
      _sum: { allocatedCents: true },
    });
    for (const s of sums) {
      if (s.paymentAllocationId) counted.set(s.paymentAllocationId, s._sum.allocatedCents ?? 0);
    }
  }

  const firstMonthlyOf = new Map<string, { invoiceId: string; month: string } | null>();
  async function firstMonthly(customerId: string) {
    if (firstMonthlyOf.has(customerId)) return firstMonthlyOf.get(customerId) ?? null;
    const row = await store.invoice.findFirst({
      where: { customerId, kind: "MONTHLY", status: "ISSUED", serviceMonth: { not: null } },
      orderBy: [{ serviceMonth: "asc" }, { issuedAt: "asc" }, { id: "asc" }],
      select: { id: true, serviceMonth: true },
    });
    const found = row?.serviceMonth
      ? { invoiceId: row.id, month: toDateString(row.serviceMonth) }
      : null;
    firstMonthlyOf.set(customerId, found);
    return found;
  }

  const items: DraftItem[] = [];
  for (const a of allocations) {
    const inv = a.invoice;
    if (inv.totalCents === null) continue;
    const choice = chooseRule({
      invoiceKind: inv.kind,
      invoiceId: inv.id,
      serviceMonth: inv.serviceMonth ? toDateString(inv.serviceMonth) : null,
      broughtById: inv.customer.broughtById,
      commissionManagerId: settings.managerId,
      existingClient: inv.customer.quotes.length > 0,
      firstMonthly: inv.kind === "MONTHLY" ? await firstMonthly(inv.customerId) : null,
      rates: settings.rates,
    });
    if (!choice || choice.earnerId !== earnerId) continue;
    const remaining = a.amountCents - (counted.get(a.id) ?? 0);
    if (remaining <= 0) continue;
    const lateFee = inv.lines.reduce((sum, l) => sum + l.amountCents, 0);
    const base = allocatedBase(remaining, inv.totalCents, lateFee);
    if (base === 0) continue;
    items.push({
      allocationId: a.id,
      reversesLineId: null,
      rule: choice.rule,
      customerId: inv.customerId,
      invoiceId: inv.id,
      receivedOn: toDateString(a.payment.receivedOn),
      allocatedCents: remaining,
      baseCents: base,
      rateBps: choice.bps,
      commissionCents: commissionOf(base, choice.bps),
    });
  }

  if (withClawbacks) {
    const lines = await store.commissionLine.findMany({
      where: {
        rule: { not: "CLAWBACK" },
        reversedBy: { is: null },
        statement: { staffUserId: earnerId, status: { in: ["APPROVED", "PAID"] } },
      },
      orderBy: [{ receivedOn: "asc" }, { id: "asc" }],
      select: {
        id: true,
        paymentAllocationId: true,
        customerId: true,
        invoiceId: true,
        receivedOn: true,
        allocatedCents: true,
        baseCents: true,
        rateBps: true,
        commissionCents: true,
      },
    });
    const ids = lines.map((l) => l.paymentAllocationId).filter((id): id is string => id !== null);
    const live = new Set(
      ids.length === 0
        ? []
        : (
            await store.paymentAllocation.findMany({
              where: {
                id: { in: ids },
                payment: { voidedAt: null },
                invoice: { status: "ISSUED" },
              },
              select: { id: true },
            })
          ).map((a) => a.id),
    );
    for (const l of lines) {
      if (l.paymentAllocationId !== null && live.has(l.paymentAllocationId)) continue;
      items.push({
        allocationId: null,
        reversesLineId: l.id,
        rule: "CLAWBACK",
        customerId: l.customerId,
        invoiceId: l.invoiceId,
        receivedOn: toDateString(l.receivedOn),
        allocatedCents: -l.allocatedCents,
        baseCents: -l.baseCents,
        rateBps: l.rateBps,
        commissionCents: -l.commissionCents,
      });
    }
  }
  return items;
}
