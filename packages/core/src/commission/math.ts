import { percentOf } from "../wages/math";
import { monthsBetween } from "./months";

/**
 * The part of a payment that counts: `allocated` x (invoice total - late-fee lines) / invoice total, rounded
 * half up to the cent. A late fee never earns commission. Zero when nothing is left or the total is not positive.
 */
export function allocatedBase(
  allocatedCents: number,
  totalCents: number,
  lateFeeCents: number,
): number {
  if (totalCents <= 0 || allocatedCents <= 0) return 0;
  const net = totalCents - lateFeeCents;
  if (net <= 0) return 0;
  if (lateFeeCents <= 0) return allocatedCents;
  const total = BigInt(totalCents);
  const numerator = 2n * BigInt(allocatedCents) * BigInt(net) + total;
  return Number(numerator / (2n * total));
}

/** `base` x `bps` / 10 000, half up (the same rounding as the pay sheets). */
export const commissionOf = (baseCents: number, bps: number): number => percentOf(baseCents, bps);

export type RuleInput = {
  invoiceKind: "MONTHLY" | "ONCE_OFF";
  invoiceId: string;
  /** First day of the service month ("YYYY-MM-01"); monthly invoices only. */
  serviceMonth: string | null;
  /** The staff member who brought the client in; null = the owner. */
  broughtById: string | null;
  /** The one staff member who earns on owner-brought clients and once-offs. */
  commissionManagerId: string;
  /** The client's agreement was loaded from the spreadsheet, so their first invoice here is not their first. */
  existingClient: boolean;
  /** The client's earliest issued monthly invoice. */
  firstMonthly: { invoiceId: string; month: string } | null;
  rates: {
    managerMonthlyBps: number;
    ownerFirstInvoiceBps: number;
    onceOffBps: number;
    firstYearMonths: number;
  };
};

export type RuleChoice = {
  rule: "MANAGER_MONTHLY" | "OWNER_FIRST_INVOICE" | "ONCE_OFF";
  earnerId: string;
  bps: number;
} | null;

/** Which commission rule applies to one invoice, who earns it and at what rate. Null when it earns nothing. */
export function chooseRule(input: RuleInput): RuleChoice {
  const { rates } = input;
  if (input.invoiceKind === "ONCE_OFF") {
    if (rates.onceOffBps <= 0) return null;
    return {
      rule: "ONCE_OFF",
      earnerId: input.broughtById ?? input.commissionManagerId,
      bps: rates.onceOffBps,
    };
  }
  if (input.serviceMonth === null || input.firstMonthly === null) return null;
  if (input.broughtById !== null) {
    const months = monthsBetween(input.firstMonthly.month, input.serviceMonth);
    if (months < 0 || months >= rates.firstYearMonths || rates.managerMonthlyBps <= 0) return null;
    return { rule: "MANAGER_MONTHLY", earnerId: input.broughtById, bps: rates.managerMonthlyBps };
  }
  if (input.existingClient) return null;
  if (input.invoiceId !== input.firstMonthly.invoiceId || rates.ownerFirstInvoiceBps <= 0)
    return null;
  return {
    rule: "OWNER_FIRST_INVOICE",
    earnerId: input.commissionManagerId,
    bps: rates.ownerFirstInvoiceBps,
  };
}
