import { z } from "zod";
import { isValidDateString } from "../quotes/reference";
import { COMMISSION_NOTE_MAX, MAX_COMMISSION_BPS, MAX_FIRST_YEAR_MONTHS } from "./config";
import { COMMISSION_MESSAGES as C } from "./labels";

const dateText = (message: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, message)
    .refine(isValidDateString, message);

const rate = z
  .number({ error: C.rateRule })
  .int(C.rateRule)
  .min(0, C.rateRule)
  .max(MAX_COMMISSION_BPS, C.rateRule);

export const commissionSettingsSchema = z.object({
  managerMonthlyBps: rate,
  ownerFirstInvoiceBps: rate,
  onceOffBps: rate,
  firstYearMonths: z
    .number({ error: C.monthsRule })
    .int(C.monthsRule)
    .min(1, C.monthsRule)
    .max(MAX_FIRST_YEAR_MONTHS, C.monthsRule),
  commissionManagerId: z.uuid({ error: C.staffNotFound }).nullable(),
  commissionStartsOn: dateText(C.badDate).nullable(),
});
export type CommissionSettingsInput = z.input<typeof commissionSettingsSchema>;

export const markPaidSchema = z.object({
  statementId: z.uuid({ error: C.statementNotFound }),
  paidOn: dateText(C.badPayDate),
});
export type MarkPaidInput = z.input<typeof markPaidSchema>;

export const reopenSchema = z.object({
  statementId: z.uuid({ error: C.statementNotFound }),
  reason: z.string().trim().min(1, C.reasonNeeded).max(COMMISSION_NOTE_MAX, C.reasonNeeded),
});
export type ReopenInput = z.input<typeof reopenSchema>;

export const setBroughtBySchema = z.object({
  customerId: z.uuid({ error: C.customerNotFound }),
  staffUserId: z.uuid({ error: C.staffNotFound }).nullable(),
});
export type SetBroughtByInput = z.input<typeof setBroughtBySchema>;
