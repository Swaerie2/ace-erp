// Pure date maths for half-month pay periods. Dates are "YYYY-MM-DD" text. No imports.

export type PayPeriod = { start: string; end: string; payDate: string };

const pad = (n: number): string => String(n).padStart(2, "0");
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function shiftDay(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The pay period that holds `date`: the 1st to the 15th, or the 16th to the last day of the month. */
export function periodFor(date: string): PayPeriod {
  const month = date.slice(0, 7);
  const day = Number(date.slice(8, 10));
  if (day <= 15) return { start: `${month}-01`, end: `${month}-15`, payDate: `${month}-15` };
  const last = `${month}-${pad(lastDayOfMonth(Number(date.slice(0, 4)), Number(date.slice(5, 7))))}`;
  return { start: `${month}-16`, end: last, payDate: last };
}

export function previousPeriod(period: PayPeriod): PayPeriod {
  return periodFor(shiftDay(period.start, -1));
}

export function nextPeriod(period: PayPeriod): PayPeriod {
  return periodFor(shiftDay(period.end, 1));
}

/** True for the 1st or the 16th of a real month. */
export function isPeriodStart(date: string): boolean {
  if (!/^\d{4}-\d{2}-(01|16)$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** "1 to 15 March 2099". */
export function periodLabel(period: { start: string; end: string }): string {
  const month = MONTHS[Number(period.start.slice(5, 7)) - 1] ?? "";
  return `${Number(period.start.slice(8, 10))} to ${Number(period.end.slice(8, 10))} ${month} ${period.start.slice(0, 4)}`;
}
