// No imports on purpose: browser-safe, and the admin notice mapping compares against these sentences.

export const ADJUSTMENT_KINDS = [
  "BONUS",
  "PAID_TIME_OFF",
  "ADVANCE",
  "LOAN_REPAYMENT",
  "FINE",
] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];

export const ADJUSTMENT_KIND_WORDS: Record<AdjustmentKind, string> = {
  BONUS: "Bonus",
  PAID_TIME_OFF: "Paid time off",
  ADVANCE: "Cash advance",
  LOAN_REPAYMENT: "Loan repayment",
  FINE: "Fine",
};

/** Bonus and paid time off are added to gross; the rest are taken off after UIF. */
export const isAddition = (kind: AdjustmentKind): boolean =>
  kind === "BONUS" || kind === "PAID_TIME_OFF";

export const SHEET_STATUSES = ["DRAFT", "APPROVED", "PAID"] as const;
export type SheetStatus = (typeof SHEET_STATUSES)[number];
export const SHEET_STATUS_WORDS: Record<SheetStatus, string> = {
  DRAFT: "Draft",
  APPROVED: "Approved, waiting to be paid",
  PAID: "Paid",
};

/** Sentences the app compares against (to choose a fixed notice code) as well as shows. */
export const WAGES_MESSAGES = {
  workerNotFound: "That worker could not be found.",
  sheetNotFound: "That pay sheet could not be found.",
  rateNotFound: "That rate could not be found.",
  adjustmentNotFound: "That line could not be found.",
  sheetNotDraft: "This pay sheet is already approved. Reopen it first to change it.",
  sheetNotApproved: "This pay sheet has not been approved yet.",
  sheetPaid: "A paid pay sheet is final and cannot be changed.",
  periodNotEnded: "This pay period has not ended yet.",
  blockedNoRate: "A worker has a day with no day rate. Add the rate first.",
  blockedNegative: "A worker's pay would be below zero. Check the deductions.",
  emptySheet: "There is nothing to pay in this period.",
  badPayDate: "That payment date is not allowed.",
  badDate: "That date is not allowed.",
  amountRule: "Enter an amount from R0.01 to R100,000.00.",
  noteNeeded: "Write a short note (up to 200 characters).",
  reasonNeeded: "Give a reason (up to 200 characters).",
  kindNeeded: "Choose what the line is for.",
  percentRule: "Enter a percentage from 0 to 10.",
  referenceRule: "The UIF reference is at most 40 characters.",
  retentionRule: "Keep photos for 1 to 24 months.",
} as const;

export type WagesMessageKey = keyof typeof WAGES_MESSAGES;
