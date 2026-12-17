// Loading existing clients' monthly agreements from the spreadsheet. An imported agreement is an accepted
// quote with one monthly line, marked with `importedAt`; nothing is ever sent to the client.

import { randomUUID } from "node:crypto";
import { recordAudit, staffParty } from "../audit";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { activateCustomerInternal } from "../customers/customers";
import { lockCustomer } from "../customers/store";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { firstDayOf } from "../invoices/dates";
import { MONTHLY_AGREEMENT } from "../quotes/agreement-filters";
import { fromDateString, todaySA } from "../quotes/reference";
import { logQuoteEvent, lockQuote, type QuoteStore } from "../quotes/store";
import {
  DEFAULT_AGREEMENT_DESCRIPTION,
  monthAllowed,
  parseAgreementFile,
  parseFirstMonth,
  parsePriceCents,
  type AgreementRawRow,
  type AgreementSheetRow,
} from "./file";

export type AgreementStore = QuoteStore & Pick<Db, "invoiceLine">;

export const AGREEMENT_MESSAGES = {
  month: "Choose a first month from last month to 12 months ahead.",
  unknownCode: "The property code is not one from the downloaded list.",
  notAvailable:
    "This property already has a monthly agreement, or is no longer in use. Download the list again.",
  repeatedCode: "This property is in the file more than once.",
  price: "Type the price in rand, for example 650 or 1,234.50.",
  description: "Keep the description to 300 characters or fewer.",
  rowMonth: "The first month must look like 2027-02 and be from last month to 12 months ahead.",
  nothing: "There is nothing to import from this file.",
  notImported: "Only an imported agreement can be removed.",
  replaced: "A later quote has replaced this agreement, so it cannot be removed.",
  invoiced:
    "An invoice already uses this agreement. Delete the draft invoice first, or change the price with a new quote.",
} as const;

const DESCRIPTION_MAX = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A property that can take an imported agreement: in use, and with no current monthly agreement. */
const IMPORTABLE = {
  archivedAt: null,
  customer: { anonymisedAt: null, status: { not: "ARCHIVED" } },
  quotes: {
    none: { status: "ACCEPTED", agreementEndedAt: null, lines: { some: MONTHLY_AGREEMENT } },
  },
} satisfies Prisma.PropertyWhereInput;

export type AgreementRow = {
  line: number;
  propertyId: string;
  customerId: string;
  customerName: string;
  propertyLabel: string;
  amountCents: number;
  description: string;
  /** "YYYY-MM". */
  billFromMonth: string;
};

export type AgreementPreview = {
  create: AgreementRow[];
  totalCents: number;
  /** Rows with no price, which are left alone. */
  blank: number;
  errors: { line: number; message: string }[];
};

type Found = AgreementSheetRow & { customerId: string };

async function findImportable(store: AgreementStore, ids?: string[]): Promise<Found[]> {
  const rows = await store.property.findMany({
    where: { ...IMPORTABLE, ...(ids ? { id: { in: ids } } : {}) },
    orderBy: [{ customer: { number: "asc" } }, { label: "asc" }, { id: "asc" }],
    select: {
      id: true,
      label: true,
      addressLine1: true,
      suburb: true,
      customer: {
        select: { id: true, number: true, displayName: true, status: true, billingTiming: true },
      },
    },
  });
  return rows.map((p) => ({
    propertyId: p.id,
    propertyLabel: p.label,
    address: [p.addressLine1, p.suburb].filter(Boolean).join(", "),
    customerId: p.customer.id,
    customerNumber: p.customer.number,
    customerName: p.customer.displayName,
    customerStatus: p.customer.status,
    billingTiming: p.customer.billingTiming,
  }));
}

/** The rows of the list the owner downloads and fills in. */
export async function listImportableProperties(
  store: AgreementStore,
  actor: Actor,
): Promise<AgreementSheetRow[]> {
  assertRole(actor, OWNER_ONLY);
  return findImportable(store);
}

/** Reads the file against the database. Changes nothing; `commitAgreementImport` uses it too. */
export async function previewAgreementImport(
  store: AgreementStore,
  actor: Actor,
  text: string,
  firstMonth: string,
  today: string = todaySA(),
): Promise<AgreementPreview> {
  assertRole(actor, OWNER_ONLY);
  if (!monthAllowed(firstMonth, today)) throw new DomainError(AGREEMENT_MESSAGES.month);
  const parsed = parseAgreementFile(text);
  if ("error" in parsed) throw new DomainError(parsed.error);

  const priced = parsed.rows.filter((r) => r.price !== "");
  const codes = priced.map((r) => r.code.toLowerCase());
  const times = new Map<string, number>();
  for (const code of codes) times.set(code, (times.get(code) ?? 0) + 1);
  const ids = [...new Set(codes.filter((c) => UUID.test(c)))];
  const available = new Map(
    (ids.length > 0 ? await findImportable(store, ids) : []).map((f) => [f.propertyId, f]),
  );
  const known = new Set(
    ids.length > 0
      ? (await store.property.findMany({ where: { id: { in: ids } }, select: { id: true } })).map(
          (p) => p.id,
        )
      : [],
  );

  const preview: AgreementPreview = {
    create: [],
    totalCents: 0,
    blank: parsed.rows.length - priced.length,
    errors: [],
  };
  const check = (row: AgreementRawRow): AgreementRow | string => {
    const code = row.code.toLowerCase();
    if (!known.has(code)) return AGREEMENT_MESSAGES.unknownCode;
    if ((times.get(code) ?? 0) > 1) return AGREEMENT_MESSAGES.repeatedCode;
    const found = available.get(code);
    if (!found) return AGREEMENT_MESSAGES.notAvailable;
    const amountCents = parsePriceCents(row.price);
    if (amountCents === null) return AGREEMENT_MESSAGES.price;
    const description = row.description || DEFAULT_AGREEMENT_DESCRIPTION;
    if (description.length > DESCRIPTION_MAX) return AGREEMENT_MESSAGES.description;
    const billFromMonth = row.month ? parseFirstMonth(row.month) : firstMonth;
    if (billFromMonth === null || !monthAllowed(billFromMonth, today)) {
      return AGREEMENT_MESSAGES.rowMonth;
    }
    return {
      line: row.line,
      propertyId: found.propertyId,
      customerId: found.customerId,
      customerName: found.customerName,
      propertyLabel: found.propertyLabel,
      amountCents,
      description,
      billFromMonth,
    };
  };
  for (const row of priced) {
    const result = check(row);
    if (typeof result === "string") preview.errors.push({ line: row.line, message: result });
    else preview.create.push(result);
  }
  preview.totalCents = preview.create.reduce((total, r) => total + r.amountCents, 0);
  return preview;
}

/** A block of `count` quote numbers for the year, in one statement. Returns the first. */
async function allocateNumbers(store: AgreementStore, year: number, count: number) {
  const rows = await store.$queryRaw<{ lastSeq: number }[]>`
    insert into quote_counters ("year", "lastSeq") values (${year}, ${count}::int)
    on conflict ("year") do update set "lastSeq" = quote_counters."lastSeq" + ${count}::int
    returning "lastSeq"`;
  const last = rows[0]?.lastSeq;
  if (last === undefined) throw new Error("Could not allocate quote numbers.");
  return Number(last) - count + 1;
}

/**
 * Creates every good row as an imported agreement. MUST run inside a transaction (`inTx`, with a long
 * timeout): it is all or nothing. The file is read again after the locks, so a property that got an
 * agreement in the meantime is left out.
 */
export async function commitAgreementImport(
  store: AgreementStore,
  actor: Actor,
  text: string,
  firstMonth: string,
  today: string = todaySA(),
): Promise<{ created: number; totalCents: number }> {
  const first = await previewAgreementImport(store, actor, text, firstMonth, today);
  if (first.create.length === 0) throw new DomainError(AGREEMENT_MESSAGES.nothing);
  // Lock order as everywhere: customers, then properties.
  for (const customerId of [...new Set(first.create.map((r) => r.customerId))].sort()) {
    await lockCustomer(store, customerId);
  }
  await store.property.updateMany({
    where: { id: { in: first.create.map((r) => r.propertyId) } },
    data: { updatedAt: new Date() },
  });
  const plan = await previewAgreementImport(store, actor, text, firstMonth, today);
  if (plan.create.length === 0) throw new DomainError(AGREEMENT_MESSAGES.nothing);

  const year = Number(today.slice(0, 4));
  const firstSeq = await allocateNumbers(store, year, plan.create.length);
  const now = new Date();
  const rows = plan.create.map((row, index) => {
    const billFrom = firstDayOf(row.billFromMonth);
    return {
      id: randomUUID(),
      row,
      numberSeq: firstSeq + index,
      billFrom,
      // Visits may be scheduled from today, even when billing starts later.
      start: billFrom < today ? billFrom : today,
    };
  });
  await store.quote.createMany({
    data: rows.map((r) => ({
      id: r.id,
      customerId: r.row.customerId,
      propertyId: r.row.propertyId,
      status: "ACCEPTED" as const,
      numberYear: year,
      numberSeq: r.numberSeq,
      validUntil: fromDateString(today),
      createdById: actor.id,
      issuedAt: now,
      issuedById: actor.id,
      acceptedAt: now,
      acceptedByStaffId: actor.id,
      acceptedStartDate: fromDateString(r.start),
      importedAt: now,
      billFromMonth: fromDateString(r.billFrom),
    })),
  });
  await store.quoteLine.createMany({
    data: rows.map((r) => ({
      quoteId: r.id,
      sortOrder: 1,
      lineKind: "PRICED" as const,
      billing: "MONTHLY" as const,
      description: r.row.description,
      amountCents: r.row.amountCents,
    })),
  });

  const leads = await store.customer.findMany({
    where: { id: { in: plan.create.map((r) => r.customerId) }, status: "LEAD" },
    select: { id: true },
  });
  for (const lead of leads) await activateCustomerInternal(store, staffParty(actor), lead.id);

  const summary = { created: rows.length, totalCents: plan.totalCents };
  await recordAudit(store, {
    actorType: "STAFF",
    actorId: actor.id,
    action: "agreement.imported",
    entityType: "agreement_import",
    after: summary, // counts and the monthly total only, no personal details
    ...(actor.ip ? { ip: actor.ip } : {}),
    ...(actor.userAgent ? { userAgent: actor.userAgent } : {}),
  });
  return summary;
}

/** Owner only. Undoes a mistake: allowed while no invoice that is not void uses the agreement. */
export async function removeImportedAgreement(
  store: AgreementStore,
  actor: Actor,
  quoteId: string,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const read = async () => {
    const quote = await store.quote.findUnique({
      where: { id: quoteId },
      select: {
        customerId: true,
        propertyId: true,
        status: true,
        importedAt: true,
        agreementEndedAt: true,
        lines: { select: { id: true } },
      },
    });
    if (!quote || !quote.importedAt || quote.status !== "ACCEPTED") {
      throw new DomainError(AGREEMENT_MESSAGES.notImported);
    }
    if (quote.agreementEndedAt) throw new DomainError(AGREEMENT_MESSAGES.replaced);
    return quote;
  };
  const first = await read();
  await lockCustomer(store, first.customerId);
  await store.property.updateMany({
    where: { id: first.propertyId },
    data: { updatedAt: new Date() },
  });
  await lockQuote(store, quoteId);
  const quote = await read();
  const used = await store.invoiceLine.count({
    where: {
      sourceQuoteLineId: { in: quote.lines.map((l) => l.id) },
      invoice: { status: { not: "VOID" } },
    },
  });
  if (used > 0) throw new DomainError(AGREEMENT_MESSAGES.invoiced);
  await store.quote.update({
    where: { id: quoteId },
    data: { status: "WITHDRAWN", withdrawnAt: new Date() },
  });
  await logQuoteEvent(store, actor, "quote.withdrawn", quoteId);
}
