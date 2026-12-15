// Pure date maths for commission months. Dates are "YYYY-MM-DD" text. No imports.

export type CommissionMonth = { start: string; end: string; payDate: string };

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

/** The calendar month that holds `date`; its pay date is the 15th of the next month. */
export function monthFor(date: string): CommissionMonth {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const ym = date.slice(0, 7);
  const payYear = month === 12 ? year + 1 : year;
  const payMonth = month === 12 ? 1 : month + 1;
  return {
    start: `${ym}-01`,
    end: `${ym}-${pad(lastDayOfMonth(year, month))}`,
    payDate: `${payYear}-${pad(payMonth)}-15`,
  };
}

export function previousMonth(m: CommissionMonth): CommissionMonth {
  return monthFor(shiftDay(m.start, -1));
}

export function nextMonth(m: CommissionMonth): CommissionMonth {
  return monthFor(shiftDay(m.end, 1));
}

/** True for the 1st of a real month. */
export function isMonthStart(date: string): boolean {
  if (!/^\d{4}-\d{2}-01$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** "March 2099". */
export function monthLabel(month: { start: string }): string {
  return `${MONTHS[Number(month.start.slice(5, 7)) - 1] ?? ""} ${month.start.slice(0, 4)}`;
}

/** Whole months from `from` to `to` (both "YYYY-MM-DD"; only the year and month count). Negative when `to` is earlier. */
export function monthsBetween(from: string, to: string): number {
  return (
    (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
    (Number(to.slice(5, 7)) - Number(from.slice(5, 7)))
  );
}
