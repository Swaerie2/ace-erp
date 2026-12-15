/** A day rate or one pay line may not be more than R100 000.00. */
export const MAX_DAY_RATE_CENTS = 10_000_000;
export const MAX_ADJUSTMENT_CENTS = 10_000_000;
/** The UIF rates are kept between 0% and 10% (a typing slip guard). */
export const MAX_UIF_BPS = 1000;
export const UIF_REFERENCE_MAX = 40;
export const WAGES_NOTE_MAX = 200;
/** "Open another period" reaches back this many days from today. */
export const OPEN_PERIOD_MAX_DAYS_BACK = 800;
