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

export const REPORT_NOTES = {
  drafts:
    "Draft pay sheets and draft commission statements are not counted until they are approved.",
  rough: "A rough guide only: it leaves out other costs such as fuel, tools and the bakkie.",
} as const;
