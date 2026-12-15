import { z } from "zod";
import { isValidDateString } from "../quotes/reference";
import {
  MAX_ADJUSTMENT_CENTS,
  MAX_DAY_RATE_CENTS,
  MAX_UIF_BPS,
  UIF_REFERENCE_MAX,
  WAGES_NOTE_MAX,
} from "./config";
import { ADJUSTMENT_KINDS, WAGES_MESSAGES as W } from "./labels";

const dateText = (message: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, message)
    .refine(isValidDateString, message);

const cents = (max: number) =>
  z.number({ error: W.amountRule }).int(W.amountRule).min(1, W.amountRule).max(max, W.amountRule);

const bps = z
  .number({ error: W.percentRule })
  .int(W.percentRule)
  .min(0, W.percentRule)
  .max(MAX_UIF_BPS, W.percentRule);

export const setRateSchema = z.object({
  memberId: z.uuid({ error: W.workerNotFound }),
  effectiveFrom: dateText(W.badDate),
  dayRateCents: cents(MAX_DAY_RATE_CENTS),
});
export type SetRateInput = z.input<typeof setRateSchema>;

export const adjustmentSchema = z.object({
  sheetId: z.uuid({ error: W.sheetNotFound }),
  memberId: z.uuid({ error: W.workerNotFound }),
  kind: z.enum(ADJUSTMENT_KINDS, { error: W.kindNeeded }),
  amountCents: cents(MAX_ADJUSTMENT_CENTS),
  note: z.string().trim().min(1, W.noteNeeded).max(WAGES_NOTE_MAX, W.noteNeeded),
});
export type AdjustmentInput = z.input<typeof adjustmentSchema>;

export const settingsSchema = z.object({
  uifEmployeeBps: bps,
  uifEmployerBps: bps,
  uifReference: z
    .string()
    .trim()
    .max(UIF_REFERENCE_MAX, W.referenceRule)
    .nullable()
    .transform((value) => (value === null || value === "" ? null : value)),
  photoRetentionMonths: z
    .number({ error: W.retentionRule })
    .int(W.retentionRule)
    .min(1, W.retentionRule)
    .max(24, W.retentionRule),
});
export type SettingsInput = z.input<typeof settingsSchema>;

export const markPaidSchema = z.object({
  sheetId: z.uuid({ error: W.sheetNotFound }),
  paidOn: dateText(W.badPayDate),
});
export type MarkPaidInput = z.input<typeof markPaidSchema>;

export const reopenSchema = z.object({
  sheetId: z.uuid({ error: W.sheetNotFound }),
  reason: z.string().trim().min(1, W.reasonNeeded).max(WAGES_NOTE_MAX, W.reasonNeeded),
});
export type ReopenInput = z.input<typeof reopenSchema>;
