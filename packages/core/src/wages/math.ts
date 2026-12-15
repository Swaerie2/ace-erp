import { isAddition, type AdjustmentKind } from "./labels";

// Pure pay maths. Money is whole cents; every halving and percentage rounds half up.

export type DayPart = "FULL" | "HALF";
export type DayRate = { effectiveFrom: string; dayRateCents: number };
export type WorkedDay = { date: string; part: DayPart };
export type DayDetail = { date: string; part: DayPart; rateCents: number };
export type PayAdjustmentInput = { kind: AdjustmentKind; amountCents: number };

/** The rate in force on `date`: the latest `effectiveFrom` on or before it, or null when there is none. */
export function rateForDay(rates: readonly DayRate[], date: string): number | null {
  let best: DayRate | null = null;
  for (const rate of rates) {
    if (rate.effectiveFrom <= date && (best === null || rate.effectiveFrom > best.effectiveFrom)) {
      best = rate;
    }
  }
  return best === null ? null : best.dayRateCents;
}

/** Half a day's pay, rounded half up to the cent. */
export const halfDayPay = (rateCents: number): number => Math.floor((rateCents + 1) / 2);

/** `cents` x `bps` / 10 000, rounded half up to the cent. */
export const percentOf = (cents: number, bps: number): number =>
  Math.floor((cents * bps * 2 + 10_000) / 20_000);

export type WorkerPay = {
  fullDays: number;
  halfDays: number;
  /** Date order. Only days that had a rate. */
  dayDetail: DayDetail[];
  /** Worked days with no rate (date order). Each pays nothing and blocks approval. */
  missingRateDates: string[];
  daysPayCents: number;
  extraGrossCents: number;
  grossCents: number;
  uifEmployeeCents: number;
  uifEmployerCents: number;
  deductionsCents: number;
  netCents: number;
};

export function computePay(input: {
  days: readonly WorkedDay[];
  rates: readonly DayRate[];
  adjustments: readonly PayAdjustmentInput[];
  uifEmployeeBps: number;
  uifEmployerBps: number;
}): WorkerPay {
  const days = [...input.days].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let fullDays = 0;
  let halfDays = 0;
  let daysPay = 0;
  const dayDetail: DayDetail[] = [];
  const missingRateDates: string[] = [];
  for (const day of days) {
    if (day.part === "HALF") halfDays += 1;
    else fullDays += 1;
    const rate = rateForDay(input.rates, day.date);
    if (rate === null) {
      missingRateDates.push(day.date);
      continue;
    }
    dayDetail.push({ date: day.date, part: day.part, rateCents: rate });
    daysPay += day.part === "HALF" ? halfDayPay(rate) : rate;
  }
  let extraGross = 0;
  let deductions = 0;
  for (const adjustment of input.adjustments) {
    if (isAddition(adjustment.kind)) extraGross += adjustment.amountCents;
    else deductions += adjustment.amountCents;
  }
  const gross = daysPay + extraGross;
  const uifEmployee = percentOf(gross, input.uifEmployeeBps);
  const uifEmployer = percentOf(gross, input.uifEmployerBps);
  return {
    fullDays,
    halfDays,
    dayDetail,
    missingRateDates,
    daysPayCents: daysPay,
    extraGrossCents: extraGross,
    grossCents: gross,
    uifEmployeeCents: uifEmployee,
    uifEmployerCents: uifEmployer,
    deductionsCents: deductions,
    netCents: gross - uifEmployee - deductions,
  };
}

/** "1" gives 100, "1.5" gives 150, "0.25" gives 25. Up to two decimals; anything else is null. */
export function percentToBps(text: string): number | null {
  const match = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** 100 gives "1", 150 gives "1.5", 125 gives "1.25". */
export function bpsToPercent(bps: number): string {
  const whole = Math.floor(bps / 100);
  const fraction = bps % 100;
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(2, "0").replace(/0$/, "")}`;
}
