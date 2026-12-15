// No imports on purpose: browser-safe, and the admin notice mapping compares against these sentences.

export const COMMISSION_RULES = [
  "MANAGER_MONTHLY",
  "OWNER_FIRST_INVOICE",
  "ONCE_OFF",
  "CLAWBACK",
] as const;
export type CommissionRule = (typeof COMMISSION_RULES)[number];

/** Written for the person reading the statement (the manager). */
export const COMMISSION_RULE_WORDS: Record<CommissionRule, string> = {
  MANAGER_MONTHLY: "Your client, monthly invoice",
  OWNER_FIRST_INVOICE: "First monthly invoice of an ACE client",
  ONCE_OFF: "Once-off invoice",
  CLAWBACK: "Payment taken back",
};

export const COMMISSION_STATUSES = ["DRAFT", "APPROVED", "PAID"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];
export const COMMISSION_STATUS_WORDS: Record<CommissionStatus, string> = {
  DRAFT: "Draft",
  APPROVED: "Approved, waiting to be paid",
  PAID: "Paid",
};

/** Sentences the app compares against (to choose a fixed notice code) as well as shows. */
export const COMMISSION_MESSAGES = {
  statementNotFound: "That commission statement could not be found.",
  customerNotFound: "That customer could not be found.",
  staffNotFound: "That staff member could not be found.",
  notManager: "Choose an active manager.",
  notEnabled: "Choose who earns commission and the start date first.",
  badMonth: "That month is not allowed.",
  monthNotEnded: "This month has not ended yet.",
  earlierDraft: "Approve the earlier month first.",
  laterStatement: "A later month is already approved, so this one cannot be reopened.",
  statementNotDraft: "This statement is already approved. Reopen it first to change it.",
  statementNotApproved: "This statement has not been approved yet.",
  statementPaid: "A paid statement is final and cannot be changed.",
  badPayDate: "That payment date is not allowed.",
  badDate: "That date is not allowed.",
  reasonNeeded: "Give a reason (up to 200 characters).",
  rateRule: "Enter a percentage from 0 to 50.",
  monthsRule: "Enter a number of months from 1 to 60.",
} as const;

export type CommissionMessageKey = keyof typeof COMMISSION_MESSAGES;
