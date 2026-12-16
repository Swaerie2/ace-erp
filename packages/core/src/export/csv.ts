// Pure CSV writing for the accountant's files. No database. RFC 4180 quoting, a byte order mark so Excel reads
// the file as UTF-8, CRLF line endings, and text cells guarded against spreadsheet formulas.

import { formatZAR } from "../money";

/** Tells Excel the file is UTF-8. */
export const CSV_BOM = "\uFEFF";

/** A cell: text (always escaped and guarded) or money we write ourselves from whole cents. */
export type CsvCell = string | { cents: number };

/** A spreadsheet runs a cell that starts with one of these as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;
const NEEDS_QUOTES = /[",\r\n]/;

/**
 * One text cell. A leading = + - @ tab or carriage return gets an apostrophe in front, so a spreadsheet shows
 * it as text and never runs it. Then a cell holding a comma, a quote mark or a line break is wrapped in quote
 * marks, with each quote mark doubled.
 */
export function csvText(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value;
  return NEEDS_QUOTES.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** Whole cents as plain rand: 123456 gives "1234.56", -1230 gives "-12.30". No symbol, no separators. */
export function csvMoney(cents: number): string {
  // formatZAR builds the text from whole cents (no floating point) and refuses anything else.
  return formatZAR(cents).replace("R", "").replaceAll(",", "");
}

/** Full and half days as one number of days: 4 full and 1 half gives "4.5". */
export function csvDays(fullDays: number, halfDays: number): string {
  const whole = fullDays + Math.floor(halfDays / 2);
  return halfDays % 2 === 1 ? `${whole}.5` : String(whole);
}

function cell(value: CsvCell): string {
  return typeof value === "string" ? csvText(value) : csvMoney(value.cents);
}

/** The whole file: byte order mark, header row, then one line per row, each ending in CRLF. */
export function buildCsv(header: readonly string[], rows: readonly (readonly CsvCell[])[]): string {
  const lines = [header.map(csvText).join(","), ...rows.map((r) => r.map(cell).join(","))];
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}
