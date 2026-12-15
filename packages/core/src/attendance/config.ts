/** The private storage bucket that holds check-in selfies. */
export const ATTENDANCE_BUCKET = "attendance-photos";
/** A selfie, shrunk on the phone, is at most this big once cleaned. */
export const ATTENDANCE_PHOTO_MAX_BYTES = 600_000;
export const MAX_PIN_FAILURES = 5;
export const PIN_LOCK_MINUTES = 10;
export const DEFAULT_PHOTO_RETENTION_MONTHS = 2;
export const WAGES_SETTINGS_ID = "singleton";
export const PLACE_MAX = 200;
export const REASON_MAX = 500;
export const NOTE_MAX = 500;
/** An added day may not be older than this many days before today. */
export const ADD_DAY_MAX_DAYS_BACK = 400;
/** The most days the days page shows at once. */
export const DAYS_RANGE_MAX = 62;
