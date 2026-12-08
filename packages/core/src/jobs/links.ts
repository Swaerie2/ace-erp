// Private job report links: a random token in the emailed link opens one job report without signing in. Only
// the token's SHA-256 is stored. `mintReportLink` and `hashReportLinkToken` are for sibling modules and the
// portal's link check only (no access check) and are deliberately not exported from a barrel. The staff
// functions (make, cancel, state, WhatsApp contacts) are for owners and managers.

import { createHash } from "node:crypto";
import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { toWhatsAppNumber } from "../invoices/whatsapp";
import { generateLinkToken } from "../quotes/token";
import { JOB_MESSAGES, lockVisits, logJobEvent, type JobAuditActor } from "./store";

/** How long a private report link works. */
export const REPORT_LINK_DAYS = 90;
/** The most links that can be live at once for one visit. */
export const MAX_ACTIVE_REPORT_LINKS = 10;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Sentences the app compares against as well as shows. */
export const REPORT_LINK_MESSAGES = {
  notCompleted: "A link can only be made for a completed job.",
  customerInactive: "This customer is archived or anonymised, so no link can be made.",
} as const;

/**
 * The stored form of a report link token: SHA-256 as hex. Only this is kept; the token itself is never
 * stored, logged or audited. For this module and the portal's link check (not in a barrel).
 */
export function hashReportLinkToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** The staff member behind a link, or null when it was made from a handed-over phone. */
function staffIdOf(who: JobAuditActor): string | null {
  if (!("kind" in who)) return who.id;
  return who.kind === "staff" ? who.actor.id : null;
}

/**
 * Makes a new private link for a visit and returns its token ONCE: the caller puts it in the link it sends
 * and nowhere else (never in the audit trail, a log or an error). It works for REPORT_LINK_DAYS days. Earlier
 * links keep working, but at most MAX_ACTIVE_REPORT_LINKS are active at once: the oldest active ones are
 * revoked so that, with the new one, no more than that remain (one audit line with the count).
 *
 * No access check: the caller has done it. Call it where nothing else makes a link for the same visit at
 * the same moment (the report send claim, or under the visit lock). `now` is also the link's created time.
 */
export async function mintReportLink(
  store: Pick<Db, "reportLink" | "auditLog">,
  who: JobAuditActor,
  visitId: string,
  now: Date = new Date(),
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const active = await store.reportLink.findMany({
    where: { visitId, revokedAt: null, expiresAt: { gt: now } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  const excess = active.length - (MAX_ACTIVE_REPORT_LINKS - 1);
  if (excess > 0) {
    const { count } = await store.reportLink.updateMany({
      where: { id: { in: active.slice(0, excess).map((l) => l.id) }, revokedAt: null },
      data: { revokedAt: now },
    });
    if (count > 0) {
      await logJobEvent(store, who, "visit.report_links_revoked", "visit", visitId, { count });
    }
  }

  const token = generateLinkToken();
  const expiresAt = new Date(now.getTime() + REPORT_LINK_DAYS * DAY_MS);
  const created = await store.reportLink.create({
    data: {
      visitId,
      tokenHash: hashReportLinkToken(token),
      expiresAt,
      createdById: staffIdOf(who),
      createdAt: now,
    },
    select: { id: true },
  });
  return { id: created.id, token, expiresAt };
}

/** What the staff link functions need. Works with the normal connection or a transaction. */
export type ReportLinkStore = Pick<Db, "visit" | "reportLink" | "contact" | "auditLog">;

const isUuid = (value: string) => z.uuid().safeParse(value).success;

/** A link that still works at `now`: not revoked and not yet expired (exactly at expiresAt it has expired). */
const activeWhere = (visitId: string, now: Date) => ({
  visitId,
  revokedAt: null,
  expiresAt: { gt: now },
});

/** The checked, lowercased visit id, or the plain "not found" sentence. */
function visitIdOf(visitId: string): string {
  if (!isUuid(visitId)) throw new DomainError(JOB_MESSAGES.visitNotFound);
  return visitId.toLowerCase();
}

async function readLinkVisit(store: Pick<Db, "visit">, id: string) {
  const visit = await store.visit.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      property: {
        select: { customer: { select: { status: true, archivedAt: true, anonymisedAt: true } } },
      },
    },
  });
  if (!visit) throw new DomainError(JOB_MESSAGES.visitNotFound);
  return visit;
}

/** Throws a plain sentence unless a link may be made for this visit now. */
function checkLinkable(visit: Awaited<ReturnType<typeof readLinkVisit>>): void {
  if (visit.status !== "COMPLETED") throw new DomainError(REPORT_LINK_MESSAGES.notCompleted);
  const { customer } = visit.property;
  if (customer.anonymisedAt || customer.archivedAt || customer.status === "ARCHIVED") {
    throw new DomainError(REPORT_LINK_MESSAGES.customerInactive);
  }
}

/**
 * Makes a new private link for a completed job and returns its token ONCE (the caller builds the address and
 * shows or sends it; nothing else may keep it). Owner or manager. Refused unless the job is completed and its
 * customer is neither archived nor anonymised. Earlier links keep working, but at most MAX_ACTIVE_REPORT_LINKS
 * are active at once (the oldest are revoked). Run it in a transaction: it takes the visit lock and reads the
 * visit again under it, so it waits for an anonymise in progress and is then refused. `now` is for tests.
 */
export async function createReportLink(
  store: ReportLinkStore,
  actor: Actor,
  visitId: string,
  now: Date = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  assertRole(actor, MANAGEMENT);
  const id = visitIdOf(visitId);
  checkLinkable(await readLinkVisit(store, id));
  await lockVisits(store, [id]);
  checkLinkable(await readLinkVisit(store, id));
  const link = await mintReportLink(store, actor, id, now);
  await logJobEvent(store, actor, "visit.report_link_created", "visit", id, { linkId: link.id });
  return { token: link.token, expiresAt: link.expiresAt };
}

/**
 * Stops every active link of a job working ("Cancel all links"). Owner or manager. Nothing is written when
 * there is no active link; otherwise one audit line with the count. Run it in a transaction (the visit lock,
 * as for making a link, so a link being made at the same moment cannot be missed).
 */
export async function revokeReportLinks(
  store: ReportLinkStore,
  actor: Actor,
  visitId: string,
  now: Date = new Date(),
): Promise<{ revoked: number }> {
  assertRole(actor, MANAGEMENT);
  const id = visitIdOf(visitId);
  await readLinkVisit(store, id);
  await lockVisits(store, [id]);
  if ((await store.reportLink.count({ where: activeWhere(id, now) })) === 0) return { revoked: 0 };
  const { count } = await store.reportLink.updateMany({
    where: activeWhere(id, now),
    data: { revokedAt: now },
  });
  if (count > 0)
    await logJobEvent(store, actor, "visit.report_links_revoked", "visit", id, { count });
  return { revoked: count };
}

export type ReportLinkStatus = {
  /** Links that work now (not revoked, not expired). */
  active: number;
  /** When the newest link (of any state) was made. */
  lastCreatedAt: Date | null;
  /** The earliest first view of any of the job's links. */
  firstViewedAt: Date | null;
  /** The latest view of any of the job's links. */
  lastViewedAt: Date | null;
};

/** The job's link state for the office job page. Owner or manager. */
export async function getReportLinkStatus(
  store: ReportLinkStore,
  actor: Actor,
  visitId: string,
  now: Date = new Date(),
): Promise<ReportLinkStatus> {
  assertRole(actor, MANAGEMENT);
  const id = visitIdOf(visitId);
  const visit = await store.visit.findUnique({ where: { id }, select: { id: true } });
  if (!visit) throw new DomainError(JOB_MESSAGES.visitNotFound);
  const active = await store.reportLink.count({ where: activeWhere(id, now) });
  const agg = await store.reportLink.aggregate({
    where: { visitId: id },
    _max: { createdAt: true, lastViewedAt: true },
    _min: { firstViewedAt: true },
  });
  return {
    active,
    lastCreatedAt: agg._max.createdAt,
    firstViewedAt: agg._min.firstViewedAt,
    lastViewedAt: agg._max.lastViewedAt,
  };
}

export type ReportWhatsAppContact = {
  id: string;
  name: string;
  /** The customer the contact belongs to: the property's customer or its managing agency. */
  customerName: string;
  /** The contact agreed to WhatsApp messages (the tick on the contact). */
  whatsappOk: boolean;
  /** The number for wa.me (digits only), or null when the phone is not a South African mobile. */
  usableNumber: string | null;
};

/**
 * Who "Send on WhatsApp" can go to for a job's report: the contacts with a phone of the property's customer
 * and of its managing agency (the customer's first, then by name), each only while that customer is neither
 * archived nor anonymised. Owner or manager. Nothing is written.
 */
export async function reportWhatsAppContacts(
  store: ReportLinkStore,
  actor: Actor,
  visitId: string,
): Promise<ReportWhatsAppContact[]> {
  assertRole(actor, MANAGEMENT);
  const id = visitIdOf(visitId);
  const visit = await store.visit.findUnique({
    where: { id },
    select: { property: { select: { customer: { select: { id: true, managedById: true } } } } },
  });
  if (!visit) throw new DomainError(JOB_MESSAGES.visitNotFound);
  const { customer } = visit.property;
  const order = [customer.id, ...(customer.managedById ? [customer.managedById] : [])];
  const contacts = await store.contact.findMany({
    where: {
      customerId: { in: order },
      phone: { not: null },
      customer: { archivedAt: null, anonymisedAt: null },
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      phone: true,
      whatsappOk: true,
      customerId: true,
      customer: { select: { displayName: true } },
    },
  });
  return contacts
    .filter((c) => (c.phone ?? "").trim() !== "")
    .sort((a, b) => order.indexOf(a.customerId) - order.indexOf(b.customerId))
    .map((c) => ({
      id: c.id,
      name: c.name,
      customerName: c.customer.displayName,
      whatsappOk: c.whatsappOk,
      usableNumber: toWhatsAppNumber(c.phone),
    }));
}
