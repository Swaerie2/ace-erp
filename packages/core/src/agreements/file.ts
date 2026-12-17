// The spreadsheet for importing existing monthly agreements. Pure: no database.
// The system writes one row per property; the owner fills in the last three columns and uploads it.

import Papa from "papaparse";
import { guessDelimiter, MAX_IMPORT_ROWS } from "../customers/csv";
import { formatCustomerNumber } from "../customers/number";
import { buildCsv } from "../export/csv";
import { addMonths, isMonthString } from "../invoices/dates";
import { randToCents } from "../money";
import { MAX_AMOUNT_CENTS } from "../quotes/schemas";

export const DEFAULT_AGREEMENT_DESCRIPTION = "Monthly garden maintenance";

export const AGREEMENT_HEADER = [
  "Property code",
  "Customer number",
  "Customer",
  "Property",
  "Address",
  "Customer status",
  "Pays",
  "Monthly price",
  "Description",
  "First month",
] as const;

export type AgreementSheetRow = {
  propertyId: string;
  customerNumber: number;
  customerName: string;
  propertyLabel: string;
  address: string;
  customerStatus: "LEAD" | "ACTIVE" | "PAUSED" | "ARCHIVED";
  billingTiming: "PRE" | "POST";
};

/** One data row as typed. `line` is the spreadsheet row number (the header is row 1). */
export type AgreementRawRow = {
  line: number;
  code: string;
  price: string;
  description: string;
  month: string;
};

const STATUS_WORDS = { LEAD: "Lead", ACTIVE: "Active", PAUSED: "Paused", ARCHIVED: "Archived" };
const TIMING_WORDS = { PRE: "In advance", POST: "At month end" };

export function buildAgreementSheet(rows: readonly AgreementSheetRow[]): string {
  return buildCsv(
    AGREEMENT_HEADER,
    rows.map((r) => [
      r.propertyId,
      formatCustomerNumber(r.customerNumber),
      r.customerName,
      r.propertyLabel,
      r.address,
      STATUS_WORDS[r.customerStatus],
      TIMING_WORDS[r.billingTiming],
      "",
      "",
      "",
    ]),
  );
}

const NEEDED = ["property code", "monthly price"];

export function parseAgreementFile(text: string): { rows: AgreementRawRow[] } | { error: string } {
  const clean = text.replace(/^﻿/, "");
  const parsed = Papa.parse<Record<string, string | undefined>>(clean, {
    header: true,
    delimiter: guessDelimiter(clean),
    transformHeader: (h) => h.trim().toLowerCase(),
  });
  if (parsed.errors.some((e) => e.type === "Quotes")) {
    return {
      error:
        "The file has a broken quote mark. Open it in a spreadsheet, save it again as CSV and retry.",
    };
  }
  const fields = parsed.meta.fields ?? [];
  if (NEEDED.some((column) => !fields.includes(column))) {
    return {
      error:
        'The file needs the "Property code" and "Monthly price" columns. Download the list again and fill it in.',
    };
  }
  const rows: AgreementRawRow[] = [];
  parsed.data.forEach((r, index) => {
    const blank = Object.values(r).every((v) => (typeof v === "string" ? v : "").trim() === "");
    if (blank) return;
    const cell = (column: string) => (r[column] ?? "").trim();
    rows.push({
      line: index + 2,
      code: cell("property code"),
      price: cell("monthly price"),
      description: cell("description"),
      month: cell("first month"),
    });
  });
  if (rows.length === 0) return { error: "The file has no rows." };
  if (rows.length > MAX_IMPORT_ROWS) {
    return {
      error: `The file has more than ${MAX_IMPORT_ROWS} rows. Split it into smaller files.`,
    };
  }
  return { rows };
}

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/** "2027-02", "2027/02", "Feb 2027", "February 2027" or "Feb-27" (what Excel writes) to "YYYY-MM". */
export function parseFirstMonth(text: string): string | null {
  const value = text.trim().toLowerCase();
  const numbered = /^(\d{4})[-/](\d{2})$/.exec(value);
  if (numbered) {
    const month = `${numbered[1]}-${numbered[2]}`;
    return isMonthString(month) ? month : null;
  }
  const named = /^([a-z]{3,9})[\s-](\d{2}|\d{4})$/.exec(value);
  if (!named) return null;
  const word = named[1] ?? "";
  const index = MONTH_NAMES.findIndex((name) => name === word || name.slice(0, 3) === word);
  if (index < 0) return null;
  const year = named[2] ?? "";
  const month = `${year.length === 2 ? `20${year}` : year}-${String(index + 1).padStart(2, "0")}`;
  return isMonthString(month) ? month : null;
}

/** Rand as typed to whole cents, above zero and within the quote line limit. A decimal comma is refused. */
export function parsePriceCents(text: string): number | null {
  const plain = text.trim().replace(/^R\s*/i, "");
  // A comma is only a thousands separator ("1,234.50"); "12,50" is a decimal comma.
  if (plain.includes(",") && !/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(plain)) return null;
  let cents: number;
  try {
    cents = randToCents(text);
  } catch {
    return null;
  }
  return cents >= 1 && cents <= MAX_AMOUNT_CENTS ? cents : null;
}

/** The first billed month may be anything from last month to 12 months ahead. */
export function monthAllowed(month: string, today: string): boolean {
  if (!isMonthString(month)) return false;
  const current = today.slice(0, 7);
  return month >= addMonths(current, -1) && month <= addMonths(current, 12);
}
