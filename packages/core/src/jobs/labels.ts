// The values of the Module 6 database enums, with the words people see. Written out here (not imported
// from the generated client) so browser code can use them; labels.test.ts keeps them in step.

export const ROUND_FREQUENCIES = [
  "WEEKLY",
  "FORTNIGHTLY",
  "MONTHLY",
  "QUARTERLY",
  "HALF_YEARLY",
  "YEARLY",
] as const;
export type RoundFrequencyValue = (typeof ROUND_FREQUENCIES)[number];
export const ROUND_FREQUENCY_LABELS: Record<RoundFrequencyValue, string> = {
  WEEKLY: "Weekly",
  FORTNIGHTLY: "Every 2 weeks",
  MONTHLY: "Monthly",
  QUARTERLY: "Every 3 months",
  HALF_YEARLY: "Every 6 months",
  YEARLY: "Yearly",
};

export const VISIT_STATUSES = [
  "PLANNED",
  "IN_PROGRESS",
  "COMPLETED",
  "MISSED",
  "SKIPPED",
  "CANCELLED",
] as const;
export type VisitStatusValue = (typeof VISIT_STATUSES)[number];
export const VISIT_STATUS_LABELS: Record<VisitStatusValue, string> = {
  PLANNED: "Planned",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  MISSED: "Missed",
  SKIPPED: "Skipped",
  CANCELLED: "Cancelled",
};

export const VISIT_SOURCES = ["ROUND", "EXTRA", "RESCHEDULE"] as const;
export type VisitSourceValue = (typeof VISIT_SOURCES)[number];
export const VISIT_SOURCE_LABELS: Record<VisitSourceValue, string> = {
  ROUND: "Regular round",
  EXTRA: "Extra job",
  RESCHEDULE: "Rescheduled",
};

export const PHOTO_PHASES = ["BEFORE", "AFTER", "NOT_DONE"] as const;
export type PhotoPhaseValue = (typeof PHOTO_PHASES)[number];
export const PHOTO_PHASE_LABELS: Record<PhotoPhaseValue, string> = {
  BEFORE: "Before",
  AFTER: "After",
  NOT_DONE: "Not done",
};

export const PHOTO_STATES = ["UPLOADING", "STORED"] as const;
export type PhotoStateValue = (typeof PHOTO_STATES)[number];
export const PHOTO_STATE_LABELS: Record<PhotoStateValue, string> = {
  UPLOADING: "Uploading",
  STORED: "Saved",
};

export const SIGN_OFF_KINDS = ["TEAM", "SITE"] as const;
export type SignOffKindValue = (typeof SIGN_OFF_KINDS)[number];
export const SIGN_OFF_KIND_LABELS: Record<SignOffKindValue, string> = {
  TEAM: "Team sign-off",
  SITE: "Site sign-off",
};

export const SITE_NO_SIGN_REASONS = ["NOBODY", "DECLINED"] as const;
export type SiteNoSignReasonValue = (typeof SITE_NO_SIGN_REASONS)[number];
export const SITE_NO_SIGN_REASON_LABELS: Record<SiteNoSignReasonValue, string> = {
  NOBODY: "Nobody on site",
  DECLINED: "Declined to sign",
};

export const NOT_DONE_REASONS = ["RAIN", "LOCKED_GATE", "TRUCK", "OTHER"] as const;
export type NotDoneReasonValue = (typeof NOT_DONE_REASONS)[number];
export const NOT_DONE_REASON_LABELS: Record<NotDoneReasonValue, string> = {
  RAIN: "Rain",
  LOCKED_GATE: "Locked gate",
  TRUCK: "Truck problem",
  OTHER: "Other",
};

export const REPORT_SEND_STATUSES = ["NOT_SENT", "SENT", "FAILED", "NO_RECIPIENTS"] as const;
export type ReportSendStatusValue = (typeof REPORT_SEND_STATUSES)[number];
export const REPORT_SEND_STATUS_LABELS: Record<ReportSendStatusValue, string> = {
  NOT_SENT: "Report not sent yet",
  SENT: "Report sent",
  FAILED: "Report not sent",
  NO_RECIPIENTS: "No one is ticked to receive job reports",
};
