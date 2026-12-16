// Plain words for the owner's business report. No imports on purpose: safe anywhere.

export const AGEING_WORDS = {
  NOT_DUE: "Not yet due",
  LATE_1_30: "1 to 30 days late",
  LATE_31_60: "31 to 60 days late",
  LATE_61_PLUS: "61 or more days late",
} as const;

export const CLIENT_STATUS_WORDS = {
  LEAD: "Leads",
  ACTIVE: "Active",
  PAUSED: "Paused",
  ARCHIVED: "Archived",
} as const;

/** Shown instead of the name of a customer whose details were removed. */
export const ANONYMISED_CLIENT = "Anonymised client";

/** The headline figures, in the order the Dashboard shows them. */
export const FIGURE_WORDS = {
  billed: "Billed",
  collected: "Collected",
  outstanding: "Still outstanding",
  expenses: "Expenses",
  staffCosts: "Staff costs",
  leftOver: "Left over",
} as const;

/** Shown for a category that cannot be found (not expected: categories are never deleted). */
export const UNNAMED_CATEGORY = "Unnamed category";

export const REPORT_NOTES = {
  drafts:
    "Draft pay sheets and draft commission statements are not counted until they are approved.",
  billed: "Money coming in: invoices issued in the month.",
  outstanding: "Unpaid invoices as at today, whatever month is picked.",
  leftOverSum: "Left over is Collected less Expenses less Staff costs.",
  leftOver:
    "A rough guide to cash left. It does not include tax, assets or money owed to suppliers.",
} as const;
