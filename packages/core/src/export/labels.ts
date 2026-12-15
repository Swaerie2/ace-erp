// Plain words for the accountant's export. No imports on purpose: safe anywhere.

/** More rows than this in one file is refused (pick a shorter range) instead of cut short. */
export const MAX_EXPORT_ROWS = 20_000;

/** What each file holds, shown on the export page. */
export const EXPORT_FILES = {
  invoices: {
    title: "Invoices",
    description:
      "Every issued or void invoice with an issue date in the range, with what has been paid on it so far.",
  },
  payments: {
    title: "Payments",
    description:
      "Every payment received in the range, voided ones included and marked, with the invoices each was applied to.",
  },
  wages: {
    title: "Wages",
    description:
      "Each worker's pay on every approved or paid pay sheet with a pay date in the range.",
  },
  commission: {
    title: "Commission",
    description: "Every approved or paid commission statement with a pay date in the range.",
  },
} as const;

export const EXPORT_NOTES = {
  staffPay:
    "The wages and commission files hold staff pay details. Keep them private and share them only with your accountant.",
  statuses: "Paid amounts and statuses are as they stand at the moment you download.",
} as const;

export const INVOICE_COLUMNS = [
  "Reference",
  "Issue date",
  "Due date",
  "Customer number",
  "Customer name",
  "Billed to number",
  "Billed to name",
  "Type",
  "Service month",
  "Status",
  "Total",
  "Paid to date",
  "Balance",
] as const;

export const PAYMENT_COLUMNS = [
  "Date received",
  "Payer number",
  "Payer name",
  "Amount",
  "Reference",
  "Applied to",
  "Unapplied",
  "Status",
] as const;

export const WAGES_COLUMNS = [
  "Pay date",
  "Period start",
  "Period end",
  "Worker",
  "Job title",
  "Days worked",
  "Gross",
  "UIF taken from worker",
  "UIF added by ACE",
  "Other deductions",
  "Net pay",
  "Sheet status",
] as const;

export const COMMISSION_COLUMNS = [
  "Month",
  "Earner",
  "Pay date",
  "Payments counted",
  "Total commission",
  "Status",
] as const;

export const INVOICE_TYPE_WORDS = { MONTHLY: "Monthly", ONCE_OFF: "Once-off" } as const;
export const INVOICE_STATUS_WORDS = { ISSUED: "Issued", VOID: "Void" } as const;
export const PAYMENT_STATUS_WORDS = { received: "Received", voided: "Voided" } as const;
export const PAY_STATUS_WORDS = { APPROVED: "Approved", PAID: "Paid" } as const;
