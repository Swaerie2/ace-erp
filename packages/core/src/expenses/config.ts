import { PHOTO_MAX_BYTES } from "../jobs/photo-rules";

/** The private storage bucket that holds expense slips. */
export const EXPENSE_SLIP_BUCKET = "expense-slips";
/** A slip is shrunk on the phone like a job photo (long side 1600), so it is at most this big. */
export const SLIP_MAX_BYTES = PHOTO_MAX_BYTES;
/** R1,000,000.00. */
export const EXPENSE_MAX_CENTS = 100_000_000;
/** The manager may log an expense dated at most this many days ago. */
export const MANAGER_DAYS_BACK = 60;
export const SUPPLIER_MAX = 120;
export const NOTE_MAX = 500;
export const VOID_REASON_MAX = 200;
export const CATEGORY_NAME_MAX = 60;
export const MONTHLY_NAME_MAX = 80;
/** 2,000 litres in thousandths of a litre (a typing slip guard). */
export const MAX_LITRES_MILLI = 2_000_000;
/** Every month has a 28th. */
export const MAX_DAY_OF_MONTH = 28;
/** A monthly expense may start at most this many months before or after this month. */
export const MONTHLY_START_RANGE = 12;
