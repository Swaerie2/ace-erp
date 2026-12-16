import type { Db } from "../db";

/** What the accountant's export reads, plus the audit log it writes one line to. */
export type ExportStore = Pick<
  Db,
  | "invoice"
  | "payment"
  | "paymentAllocation"
  | "paySheetLine"
  | "commissionStatement"
  | "commissionLine"
  | "auditLog"
>;
