import type { Db } from "../db";

/** What the business report reads. Read only. Works with the normal connection or a transaction. */
export type ReportsStore = Pick<
  Db,
  | "invoice"
  | "payment"
  | "paymentAllocation"
  | "customer"
  | "visit"
  | "paySheet"
  | "paySheetLine"
  | "commissionStatement"
  | "commissionLine"
  | "expense"
  | "expenseCategory"
>;
