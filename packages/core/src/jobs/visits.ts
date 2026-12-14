// The week board and the changes made to single visits: moving, putting a day in order, skipping, extra and
// once-off jobs, and missed visits. Owner and manager only. Changing one visit never changes its round:
// nothing here writes a round, its work or its links to visits.
//
// Every change reads first without a lock (a refused or empty request takes no lock and writes nothing),
// then locks in the usual order (customer, property, team, visits; see `lockProperties`), reads again and
// writes. Run each one that writes in a transaction.

import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { lockCustomer } from "../customers/store";
import type { Prisma } from "../generated/prisma/client";
import { ONCE_OFF_AGREEMENT } from "../quotes/agreement-filters";
import {
  addDays,
  formatQuoteReference,
  fromDateString,
  isValidDateString,
  toDateString,
  todaySA,
} from "../quotes/reference";
import {
  NOT_DONE_REASON_LABELS,
  type NotDoneReasonValue,
  type VisitSourceValue,
  type VisitStatusValue,
} from "./labels";
import { asWorkLine } from "./rounds";
import { mondayOf } from "./schedule";
import {
  extraVisitSchema,
  JOB_ITEMS_MAX,
  notDoneSchema,
  visitMoveSchema,
  type ExtraVisitInput,
  type NotDoneInput,
  type VisitMoveInput,
} from "./schemas";
import {
  checked,
  JOB_MESSAGES,
  lockProperties,
  lockTeam,
  lockVisits,
  logJobEvent,
  type JobStore,
} from "./store";
import { syncVisits } from "./sync";
import { findOpenTeam } from "./teams";

/** Missed visits stay on the Missed list this many days. */
const MISSED_LIST_DAYS = 90;

// --- reading one visit ------------------------------------------------------------------------

const VISIT_SELECT = {
  id: true,
  propertyId: true,
  teamId: true,
  date: true,
  status: true,
  source: true,
  arrivedAt: true,
  rescheduledFromId: true,
  rescheduledTo: { select: { id: true } },
  _count: { select: { photos: true } },
} as const satisfies Prisma.VisitSelect;

type FoundVisit = Omit<Prisma.VisitGetPayload<{ select: typeof VISIT_SELECT }>, "date"> & {
  date: string;
};

async function findVisit(store: Pick<JobStore, "visit">, id: string): Promise<FoundVisit> {
  const visit = await store.visit.findUnique({ where: { id }, select: VISIT_SELECT });
  if (!visit) throw new DomainError(JOB_MESSAGES.visitNotFound);
  return { ...visit, date: toDateString(visit.date) };
}

/** Nobody has started it: planned or skipped, today or later, nobody arrived, no photo (as `unstartedFrom`). */
const isUnstarted = (visit: FoundVisit, today: string): boolean =>
  (visit.status === "PLANNED" || visit.status === "SKIPPED") &&
  visit.date >= today &&
  visit.arrivedAt === null &&
  visit._count.photos === 0;

/** The position after the last visit of a team's day (cancelled ones do not count). */
async function lastPosition(
  store: Pick<JobStore, "visit">,
  teamId: string,
  date: string,
  exceptId?: string,
): Promise<number> {
  const { _max } = await store.visit.aggregate({
    where: {
      teamId,
      date: fromDateString(date),
      status: { not: "CANCELLED" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    _max: { position: true },
  });
  return (_max.position ?? 0) + 1;
}

/** A property that may be given a job: it, its customer, not archived; the customer not anonymised. */
async function findBookableProperty(store: Pick<JobStore, "property">, id: string) {
  const property = await store.property.findUnique({
    where: { id },
    select: {
      id: true,
      customerId: true,
      archivedAt: true,
      customer: { select: { status: true, anonymisedAt: true } },
    },
  });
  if (!property) throw new DomainError(JOB_MESSAGES.propertyNotFound);
  if (property.customer.anonymisedAt) throw new DomainError(JOB_MESSAGES.customerAnonymised);
  if (property.customer.status === "ARCHIVED") throw new DomainError(JOB_MESSAGES.customerArchived);
  if (property.archivedAt) throw new DomainError(JOB_MESSAGES.propertyArchived);
  return property;
}

// --- the week board ---------------------------------------------------------------------------

/**
 * How long a transaction for `getWeekBoard` may run. Its refresh can make many visits the first time the
 * board is opened after a quiet spell, which takes longer than the usual 15 seconds on a remote database.
 */
export const WEEK_BOARD_TIMEOUT_MS = 120_000;

export type VisitCard = {
  id: string;
  /** "YYYY-MM-DD". */
  date: string;
  position: number;
  status: VisitStatusValue;
  source: VisitSourceValue;
  /** Moved or skipped by hand. */
  adjusted: boolean;
  propertyLabel: string;
  customerName: string;
  suburb: string | null;
  itemCount: number;
  /** LEAD: the visit's own team column. OTHER: a copy in another team's column. Null: not a joint visit. */
  joint: "LEAD" | "OTHER" | null;
  /** The lead team's name for a joint visit. */
  leadTeamName: string | null;
};

export type WeekBoard = {
  /** Monday to Sunday, "YYYY-MM-DD". */
  days: string[];
  /** Teams by name: every team in use, and an archived one only while it has a visit that week. */
  teams: { id: string; name: string; days: Record<string, VisitCard[]> }[];
};

/**
 * The week (Monday to Sunday) holding `weekStart`, for every team: each day's visits in the order of the day
 * (position, then when they were made). Cancelled visits are left out. The visits are refreshed first.
 * A joint visit (one whose round is for all teams) shows in every active team's column: as LEAD in its own
 * team's column and as an OTHER copy (the same `id`) in each other active team's column.
 *
 * Run it in a transaction with a longer time limit than the usual one, because the refresh may write many
 * rows: `inTx((tx) => getWeekBoard(tx, actor, week), { timeoutMs: WEEK_BOARD_TIMEOUT_MS })`.
 */
export async function getWeekBoard(
  store: JobStore,
  actor: Actor,
  weekStart: string,
  now: Date = new Date(),
): Promise<WeekBoard> {
  assertRole(actor, MANAGEMENT);
  if (!isValidDateString(weekStart)) throw new DomainError("Choose a valid date.");
  const monday = mondayOf(weekStart);
  const days = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  await syncVisits(store, { now });

  const visits = await store.visit.findMany({
    where: {
      date: { gte: fromDateString(days[0]!), lte: fromDateString(days[6]!) },
      status: { not: "CANCELLED" },
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      teamId: true,
      date: true,
      position: true,
      status: true,
      source: true,
      adjusted: true,
      team: { select: { name: true } },
      rounds: { select: { round: { select: { allTeams: true } } } },
      property: {
        select: { label: true, suburb: true, customer: { select: { displayName: true } } },
      },
      _count: { select: { items: true } },
    },
  });
  const teams = await store.team.findMany({
    where: {
      OR: [{ archivedAt: null }, { id: { in: [...new Set(visits.map((v) => v.teamId))] } }],
    },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true, archivedAt: true },
  });
  const activeIds = new Set(
    teams.filter((team) => team.archivedAt === null).map((team) => team.id),
  );
  const board = teams.map((team) => ({
    id: team.id,
    name: team.name,
    days: Object.fromEntries(days.map((day) => [day, [] as VisitCard[]])),
  }));
  const byId = new Map(board.map((team) => [team.id, team]));
  for (const visit of visits) {
    const date = toDateString(visit.date);
    const isJoint = visit.rounds.some((link) => link.round.allTeams);
    const card = {
      id: visit.id,
      date,
      position: visit.position,
      status: visit.status,
      source: visit.source,
      adjusted: visit.adjusted,
      propertyLabel: visit.property.label,
      customerName: visit.property.customer.displayName,
      suburb: visit.property.suburb,
      itemCount: visit._count.items,
    };
    byId.get(visit.teamId)?.days[date]?.push({
      ...card,
      joint: isJoint ? "LEAD" : null,
      leadTeamName: isJoint ? visit.team.name : null,
    });
    if (!isJoint) continue;
    for (const other of board) {
      if (other.id !== visit.teamId && activeIds.has(other.id)) {
        other.days[date]?.push({ ...card, joint: "OTHER", leadTeamName: visit.team.name });
      }
    }
  }
  return { days, teams: board };
}

// --- moving, ordering and skipping ------------------------------------------------------------

/**
 * Moves a planned or skipped visit nobody has started to another day (today or later) or team. It goes last
 * in its new day, keeps its status, and is marked as changed by hand, so editing its round leaves it alone
 * and the refresh does not make its round date again. Moving it to where it is writes nothing.
 */
export async function moveVisit(
  store: JobStore,
  actor: Actor,
  visitId: string,
  input: VisitMoveInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const data = checked(visitMoveSchema(today), input);
  /** The visit, or null when it is already there. */
  const check = async () => {
    const visit = await findVisit(store, visitId);
    if (!isUnstarted(visit, today)) throw new DomainError(JOB_MESSAGES.visitNotOpen);
    await findOpenTeam(store, data.teamId);
    return visit.date === data.date && visit.teamId === data.teamId ? null : visit;
  };
  const first = await check();
  if (!first) return;
  await lockProperties(store, [first.propertyId]);
  await lockTeam(store, data.teamId);
  await lockVisits(store, [first.id]);
  const visit = await check();
  if (!visit) return;

  const position = await lastPosition(store, data.teamId, data.date, visit.id);
  await store.visit.update({
    where: { id: visit.id },
    data: { teamId: data.teamId, date: fromDateString(data.date), position, adjusted: true },
    select: { id: true },
  });
  await logJobEvent(store, actor, "visit.moved", "visit", visit.id, {
    propertyId: visit.propertyId,
    teamId: data.teamId,
  });
}

export type ReorderDirection = "up" | "down";

/**
 * Moves a visit one place up or down in its team's day (today or later) and numbers the day again from 1.
 * Cancelled visits are left out. Already first (up) or last (down) writes nothing.
 */
export async function reorderVisit(
  store: JobStore,
  actor: Actor,
  visitId: string,
  direction: ReorderDirection,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  if (direction !== "up" && direction !== "down") {
    throw new DomainError("Refresh the page and try again.");
  }
  const today = todaySA(now);
  const plan = async () => {
    const visit = await findVisit(store, visitId);
    if (visit.status === "CANCELLED") throw new DomainError(JOB_MESSAGES.visitNotOpen);
    if (visit.date < today) throw new DomainError(JOB_MESSAGES.dayPast);
    const day = await store.visit.findMany({
      where: {
        teamId: visit.teamId,
        date: fromDateString(visit.date),
        status: { not: "CANCELLED" },
      },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: { id: true, propertyId: true, position: true },
    });
    const at = day.findIndex((v) => v.id === visit.id);
    const to = direction === "up" ? at - 1 : at + 1;
    if (at < 0 || to < 0 || to >= day.length) return { visit, day, changes: [] };
    const order = [...day];
    [order[at], order[to]] = [order[to]!, order[at]!];
    const changes = order.flatMap((v, index) =>
      v.position === index + 1 ? [] : [{ id: v.id, position: index + 1 }],
    );
    return { visit, day, changes };
  };
  const first = await plan();
  if (first.changes.length === 0) return;
  const locked = new Set(first.day.map((v) => v.id));
  await lockProperties(
    store,
    first.day.map((v) => v.propertyId),
  );
  // Every way into a team's day takes the team lock, so the day cannot gain a visit from here on.
  await lockTeam(store, first.visit.teamId);
  await lockVisits(store, [...locked]);
  const held = await plan();
  if (held.day.some((v) => !locked.has(v.id))) throw new DomainError(JOB_MESSAGES.dayChanged);
  if (held.changes.length === 0) return;

  for (const change of held.changes) {
    await store.visit.update({
      where: { id: change.id },
      data: { position: change.position },
      select: { id: true },
    });
  }
  await logJobEvent(store, actor, "visit.reordered", "visit", held.visit.id, {
    teamId: held.visit.teamId,
  });
}

/**
 * Skips a planned visit nobody has started (today or later). It stays on the board, is marked as changed by
 * hand, and its round date is not made again. Skipping a skipped visit writes nothing.
 */
export async function skipVisit(
  store: JobStore,
  actor: Actor,
  visitId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const check = async () => {
    const visit = await findVisit(store, visitId);
    if (visit.status === "SKIPPED") return null;
    if (visit.status !== "PLANNED" || !isUnstarted(visit, today)) {
      throw new DomainError(JOB_MESSAGES.visitNotOpen);
    }
    return visit;
  };
  const first = await check();
  if (!first) return;
  await lockProperties(store, [first.propertyId]);
  await lockVisits(store, [first.id]);
  const visit = await check();
  if (!visit) return;
  await store.visit.update({
    where: { id: visit.id },
    data: { status: "SKIPPED", adjusted: true },
    select: { id: true },
  });
  await logJobEvent(store, actor, "visit.skipped", "visit", visit.id, {
    propertyId: visit.propertyId,
  });
}

/** Puts a skipped visit (today or later) back to planned. It stays marked as changed by hand. */
export async function unskipVisit(
  store: JobStore,
  actor: Actor,
  visitId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const check = async () => {
    const visit = await findVisit(store, visitId);
    if (visit.status === "PLANNED") return null;
    if (visit.status !== "SKIPPED" || !isUnstarted(visit, today)) {
      throw new DomainError(JOB_MESSAGES.visitNotOpen);
    }
    return visit;
  };
  const first = await check();
  if (!first) return;
  await lockProperties(store, [first.propertyId]);
  await lockVisits(store, [first.id]);
  const visit = await check();
  if (!visit) return;
  await store.visit.update({
    where: { id: visit.id },
    data: { status: "PLANNED", adjusted: true },
    select: { id: true },
  });
  await logJobEvent(store, actor, "visit.unskipped", "visit", visit.id, {
    propertyId: visit.propertyId,
  });
}

// --- extra and once-off jobs ------------------------------------------------------------------

/** An extra job, optionally for the once-off work of an accepted quote (the work lines are still typed). */
export type ExtraJobInput = ExtraVisitInput & { sourceQuoteId?: string | null };

async function requireOnceOffQuote(
  store: Pick<JobStore, "quote">,
  quoteId: string,
  propertyId: string,
): Promise<void> {
  const quote = await store.quote.findFirst({
    where: { id: quoteId, propertyId, status: "ACCEPTED", lines: { some: ONCE_OFF_AGREEMENT } },
    select: { id: true },
  });
  if (!quote) throw new DomainError(JOB_MESSAGES.quoteNotOnceOff);
}

/**
 * Adds a single job on any day from today and any team in use, last in that team's day. The customer must
 * not be archived or anonymised, nor the property archived. With `sourceQuoteId` the quote must be an
 * accepted one of the same property with once-off work; the work lines are the ones given (the screen fills
 * them in from `listOnceOffChoices`), never replaced.
 *
 * Run it in a transaction: it takes the customer, property and team locks.
 */
export async function createExtraVisit(
  store: JobStore,
  actor: Actor,
  input: ExtraJobInput,
  now: Date = new Date(),
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const data = checked(extraVisitSchema(todaySA(now)), input);
  const quoteId = input.sourceQuoteId ?? null;
  if (quoteId !== null && !z.uuid().safeParse(quoteId).success) {
    throw new DomainError(JOB_MESSAGES.quoteNotOnceOff);
  }
  const check = async () => {
    const property = await findBookableProperty(store, data.propertyId);
    await findOpenTeam(store, data.teamId);
    if (quoteId) await requireOnceOffQuote(store, quoteId, property.id);
    return property;
  };
  const first = await check();
  await lockCustomer(store, first.customerId);
  await lockProperties(store, [first.id]);
  await lockTeam(store, data.teamId);
  const property = await check();

  const created = await store.visit.create({
    data: {
      propertyId: property.id,
      teamId: data.teamId,
      date: fromDateString(data.date),
      position: await lastPosition(store, data.teamId, data.date),
      source: "EXTRA",
      sourceQuoteId: quoteId,
      createdById: actor.id,
      items: {
        create: data.items.map((description, index) => ({ sortOrder: index + 1, description })),
      },
    },
    select: { id: true },
  });
  await logJobEvent(store, actor, "visit.created", "visit", created.id, {
    propertyId: property.id,
    teamId: data.teamId,
    items: data.items.length,
    sourceQuoteId: quoteId,
  });
  return created;
}

export type OnceOffChoice = {
  quoteId: string;
  /** "QUO-2026-0104"; null only for a quote with no number (hand-edited data). */
  reference: string | null;
  acceptedAt: Date | null;
  /** The quote's accepted once-off work, ready to use as work lines (at most `JOB_ITEMS_MAX`). */
  lines: string[];
};

/** The accepted quotes of a property that have once-off work, newest first, with that work. No prices. */
export async function listOnceOffChoices(
  store: Pick<JobStore, "property" | "quote">,
  actor: Actor,
  propertyId: string,
): Promise<OnceOffChoice[]> {
  assertRole(actor, MANAGEMENT);
  const property = await store.property.findUnique({
    where: { id: propertyId },
    select: { id: true },
  });
  if (!property) throw new DomainError(JOB_MESSAGES.propertyNotFound);
  const quotes = await store.quote.findMany({
    where: { propertyId, status: "ACCEPTED", lines: { some: ONCE_OFF_AGREEMENT } },
    orderBy: [{ acceptedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      numberYear: true,
      numberSeq: true,
      revision: true,
      acceptedAt: true,
      lines: {
        where: ONCE_OFF_AGREEMENT,
        orderBy: { sortOrder: "asc" },
        select: { description: true },
      },
    },
  });
  return quotes.map((quote) => {
    const seen = new Set<string>();
    const lines = quote.lines
      .map((line) => asWorkLine(line.description))
      .filter((line) => {
        const key = line.toLowerCase();
        if (line === "" || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, JOB_ITEMS_MAX);
    return {
      quoteId: quote.id,
      reference: formatQuoteReference(quote),
      acceptedAt: quote.acceptedAt,
      lines,
    };
  });
}

/**
 * Cancels an extra or rescheduled job nobody has started (today or later). A cancelled rescheduled job lets
 * go of the missed visit, which goes back on the Missed list and can be rescheduled again. Cancelling a
 * cancelled job writes nothing.
 */
export async function cancelExtraVisit(
  store: JobStore,
  actor: Actor,
  visitId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const check = async () => {
    const visit = await findVisit(store, visitId);
    if (visit.status === "CANCELLED") return null;
    if (visit.source !== "EXTRA" && visit.source !== "RESCHEDULE") {
      throw new DomainError(JOB_MESSAGES.notExtraVisit);
    }
    if (!isUnstarted(visit, today)) throw new DomainError(JOB_MESSAGES.visitNotOpen);
    return visit;
  };
  const first = await check();
  if (!first) return;
  await lockProperties(store, [first.propertyId]);
  await lockVisits(store, [first.id]);
  const visit = await check();
  if (!visit) return;
  await store.visit.update({
    where: { id: visit.id },
    data: { status: "CANCELLED", rescheduledFromId: null },
    select: { id: true },
  });
  await logJobEvent(store, actor, "visit.cancelled", "visit", visit.id, {
    propertyId: visit.propertyId,
    ...(visit.rescheduledFromId ? { rescheduledFromId: visit.rescheduledFromId } : {}),
  });
}

// --- missed visits ----------------------------------------------------------------------------

export type MissedVisit = {
  id: string;
  /** "YYYY-MM-DD". */
  date: string;
  teamId: string;
  teamName: string;
  propertyId: string;
  propertyLabel: string;
  customerName: string;
  suburb: string | null;
  /** MISSED, or PLANNED and IN_PROGRESS for a past visit nobody recorded. */
  status: VisitStatusValue;
  source: VisitSourceValue;
  reason: NotDoneReasonValue | null;
  /** Staff only. */
  note: string | null;
  /** The reason in words, "No reason given", or "Not recorded" for a past visit still open. */
  reasonText: string;
};

/**
 * The Missed list, newest first: missed visits of the last 90 days that have not been rescheduled, and every
 * planned or started visit from before today that was never recorded ("Not recorded").
 */
export async function listMissed(
  store: Pick<JobStore, "visit">,
  actor: Actor,
  opts: { now?: Date } = {},
): Promise<MissedVisit[]> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(opts.now);
  const rows = await store.visit.findMany({
    where: {
      OR: [
        {
          status: "MISSED",
          date: { gte: fromDateString(addDays(today, -MISSED_LIST_DAYS)) },
          rescheduledTo: { is: null },
        },
        { status: { in: ["PLANNED", "IN_PROGRESS"] }, date: { lt: fromDateString(today) } },
      ],
    },
    orderBy: [
      { date: "desc" },
      { team: { name: "asc" } },
      { position: "asc" },
      { createdAt: "asc" },
      { id: "asc" },
    ],
    select: {
      id: true,
      date: true,
      teamId: true,
      propertyId: true,
      status: true,
      source: true,
      notDoneReason: true,
      notDoneNote: true,
      team: { select: { name: true } },
      property: {
        select: { label: true, suburb: true, customer: { select: { displayName: true } } },
      },
    },
  });
  return rows.map((row) => {
    let reasonText = "Not recorded";
    if (row.status === "MISSED") {
      reasonText = row.notDoneReason
        ? NOT_DONE_REASON_LABELS[row.notDoneReason]
        : "No reason given";
    }
    return {
      id: row.id,
      date: toDateString(row.date),
      teamId: row.teamId,
      teamName: row.team.name,
      propertyId: row.propertyId,
      propertyLabel: row.property.label,
      customerName: row.property.customer.displayName,
      suburb: row.property.suburb,
      status: row.status,
      source: row.source,
      reason: row.notDoneReason,
      note: row.notDoneNote,
      reasonText,
    };
  });
}

/**
 * Records that a planned or started visit of today or earlier was missed, with the reason. A visit already
 * missed is left as it is (nothing is written).
 */
export async function markMissed(
  store: JobStore,
  actor: Actor,
  visitId: string,
  input: NotDoneInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const data = checked(notDoneSchema, input);
  const check = async () => {
    const visit = await findVisit(store, visitId);
    if (visit.status === "MISSED") return null;
    if ((visit.status !== "PLANNED" && visit.status !== "IN_PROGRESS") || visit.date > today) {
      throw new DomainError(JOB_MESSAGES.cannotMarkMissed);
    }
    return visit;
  };
  const first = await check();
  if (!first) return;
  await lockProperties(store, [first.propertyId]);
  await lockVisits(store, [first.id]);
  const visit = await check();
  if (!visit) return;
  await store.visit.update({
    where: { id: visit.id },
    data: { status: "MISSED", notDoneReason: data.reason, notDoneNote: data.note },
    select: { id: true },
  });
  await logJobEvent(store, actor, "visit.missed", "visit", visit.id, {
    propertyId: visit.propertyId,
    reason: data.reason,
  });
}

/**
 * Makes a new job for a missed visit, or for a planned visit of an earlier day (which is then recorded as
 * missed, with no reason): source RESCHEDULE, linked to the missed visit, the same work with no ticks, last
 * in the chosen team's day. A visit is rescheduled once (until that job is cancelled). The customer must
 * not be archived or anonymised, nor the property archived.
 *
 * Run it in a transaction: it takes the customer, property, team and visit locks.
 */
export async function rescheduleVisit(
  store: JobStore,
  actor: Actor,
  visitId: string,
  input: VisitMoveInput,
  now: Date = new Date(),
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const data = checked(visitMoveSchema(today), input);
  const check = async () => {
    const visit = await findVisit(store, visitId);
    const open = visit.status === "MISSED" || (visit.status === "PLANNED" && visit.date < today);
    if (!open) throw new DomainError(JOB_MESSAGES.cannotReschedule);
    if (visit.rescheduledTo) throw new DomainError(JOB_MESSAGES.alreadyRescheduled);
    const property = await findBookableProperty(store, visit.propertyId);
    await findOpenTeam(store, data.teamId);
    return { visit, property };
  };
  const first = await check();
  await lockCustomer(store, first.property.customerId);
  await lockProperties(store, [first.visit.propertyId]);
  await lockTeam(store, data.teamId);
  await lockVisits(store, [first.visit.id]);
  const { visit } = await check();

  if (visit.status === "PLANNED") {
    await store.visit.update({
      where: { id: visit.id },
      data: { status: "MISSED" },
      select: { id: true },
    });
  }
  const items = await store.visitItem.findMany({
    where: { visitId: visit.id },
    orderBy: { sortOrder: "asc" },
    select: { description: true },
  });
  const created = await store.visit.create({
    data: {
      propertyId: visit.propertyId,
      teamId: data.teamId,
      date: fromDateString(data.date),
      position: await lastPosition(store, data.teamId, data.date),
      source: "RESCHEDULE",
      rescheduledFromId: visit.id,
      createdById: actor.id,
      items: {
        create: items.map((item, index) => ({
          sortOrder: index + 1,
          description: item.description,
        })),
      },
    },
    select: { id: true },
  });
  await logJobEvent(store, actor, "visit.rescheduled", "visit", visit.id, {
    propertyId: visit.propertyId,
    newVisitId: created.id,
    teamId: data.teamId,
  });
  return created;
}
