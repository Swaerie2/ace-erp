// The visit refresh: keeps each team's visits for the next 28 days in step with the rounds, the customer and
// the agreement. Internal: it has no access check, so sibling job modules import it directly and no barrel
// exports it.

import { randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/client";
import { agreementStartDate, MONTHLY_AGREEMENT } from "../quotes/agreement-filters";
import { addDays, fromDateString, toDateString, todaySA } from "../quotes/reference";
import { occurrences, VISIT_HORIZON_DAYS } from "./schedule";
import { JOB_MESSAGES, lockProperties, lockTeams, lockVisits, type JobStore } from "./store";

// --- who may have a round --------------------------------------------------------------------

/** What decides whether a property's rounds run. */
export const ROUND_PROPERTY_SELECT = {
  id: true,
  customerId: true,
  archivedAt: true,
  customer: { select: { status: true, anonymisedAt: true } },
} as const satisfies Prisma.PropertySelect;

export type RoundProperty = Prisma.PropertyGetPayload<{ select: typeof ROUND_PROPERTY_SELECT }>;

/**
 * The current accepted monthly agreement of a property, and the first day its rounds may have visits. That is
 * the agreement's start, or the start of an earlier agreement it replaced, which stays in force until its
 * replacement starts ("old price until the new start month", the same rule the invoice run bills by). Null
 * when the agreement has no start at all (hand-edited data only): then it sets no limit.
 */
export type CurrentAgreement = { id: string; startDate: string | null };

type AgreementRow = {
  id: string;
  acceptedAt: Date | null;
  acceptedStartDate: Date | null;
};

/**
 * The earliest start along the chain of agreements `current` replaced, directly or through others. An
 * agreement counts only if it starts before the one that replaced it (one replaced before it ever started is
 * superseded altogether), and one with no start ends the chain, as in the invoice run.
 */
function firstStart(current: AgreementRow, replacedBy: Map<string, AgreementRow[]>): string | null {
  const own = agreementStartDate(current);
  if (own === null) return null;
  let earliest = own;
  const seen = new Set([current.id]);
  const walk = (replacerId: string, replacerStart: string) => {
    for (const old of replacedBy.get(replacerId) ?? []) {
      if (seen.has(old.id)) continue;
      seen.add(old.id);
      const start = agreementStartDate(old);
      if (start === null) continue;
      if (start < replacerStart && start < earliest) earliest = start;
      walk(old.id, start);
    }
  };
  walk(current.id, own);
  return earliest;
}

/**
 * The current accepted monthly agreement of each property (accepted, not ended, with a monthly line), with
 * its first day as described at `CurrentAgreement`. If a property somehow has several, the most recently
 * accepted one counts.
 */
export async function currentAgreements(
  store: Pick<JobStore, "quote">,
  propertyIds: readonly string[],
): Promise<Map<string, CurrentAgreement>> {
  const found = new Map<string, CurrentAgreement>();
  if (propertyIds.length === 0) return found;
  const quotes = await store.quote.findMany({
    where: {
      propertyId: { in: [...new Set(propertyIds)] },
      status: "ACCEPTED",
      // Current ones, and ones a later accepted quote replaced.
      OR: [{ agreementEndedAt: null }, { agreementReplacedById: { not: null } }],
      lines: { some: MONTHLY_AGREEMENT },
    },
    orderBy: [{ acceptedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      propertyId: true,
      acceptedAt: true,
      acceptedStartDate: true,
      agreementEndedAt: true,
      agreementReplacedById: true,
    },
  });
  const replacedBy = new Map<string, AgreementRow[]>();
  for (const quote of quotes) {
    if (quote.agreementEndedAt === null || quote.agreementReplacedById === null) continue;
    replacedBy.set(quote.agreementReplacedById, [
      ...(replacedBy.get(quote.agreementReplacedById) ?? []),
      quote,
    ]);
  }
  for (const quote of quotes) {
    if (quote.agreementEndedAt !== null || found.has(quote.propertyId)) continue;
    found.set(quote.propertyId, { id: quote.id, startDate: firstStart(quote, replacedBy) });
  }
  return found;
}

/**
 * Why rounds on this property do not run (plain words), or null when they can. A round also needs not to
 * have ended, which is the round's own business.
 */
export function dormantReason(
  property: Pick<RoundProperty, "archivedAt" | "customer">,
  agreement: CurrentAgreement | undefined,
): string | null {
  const { status, anonymisedAt } = property.customer;
  if (anonymisedAt) return JOB_MESSAGES.customerAnonymised;
  if (status === "ARCHIVED") return JOB_MESSAGES.customerArchived;
  if (status === "PAUSED") return JOB_MESSAGES.customerPaused;
  if (status !== "ACTIVE") return JOB_MESSAGES.customerLead;
  if (property.archivedAt) return JOB_MESSAGES.propertyArchived;
  if (!agreement) return JOB_MESSAGES.noMonthlyAgreement;
  return null;
}

/** The first day a round may have a visit: its start date or the agreement's start, whichever is later. Null while it does not run. */
function runsFrom(
  round: {
    endedAt: Date | null;
    startDate: Date;
    property: Pick<RoundProperty, "archivedAt" | "customer">;
  },
  agreement: CurrentAgreement | undefined,
): string | null {
  if (round.endedAt || dormantReason(round.property, agreement)) return null;
  const start = toDateString(round.startDate);
  return agreement?.startDate && agreement.startDate > start ? agreement.startDate : start;
}

// --- visits that nobody has started ----------------------------------------------------------

/** A visit nobody has started: planned or skipped, today or later, nobody arrived and no photo was taken. */
export const unstartedFrom = (today: string) =>
  ({
    status: { in: ["PLANNED", "SKIPPED"] },
    date: { gte: fromDateString(today) },
    arrivedAt: null,
    photos: { none: {} },
  }) satisfies Prisma.VisitWhereInput;

/** A round visit another round of the same property, team and date may join: planned, unstarted, not moved. */
const joinableFrom = (today: string) =>
  ({
    ...unstartedFrom(today),
    status: "PLANNED",
    adjusted: false,
    source: "ROUND",
  }) satisfies Prisma.VisitWhereInput;

type Link = { visitId: string; roundId: string };

/**
 * Takes rounds off visits: their links and their lines of work go, and a round visit left with no round at
 * all is deleted. Only visits still unstarted from `today` on (read again here) are changed; others are left
 * as they are. The caller holds the locks on the visits. Returns how many visits were changed and the ids of
 * the ones deleted. Needs a transaction.
 */
export async function removeRoundsFromVisits(
  store: Pick<JobStore, "visitRound" | "visitItem" | "visit">,
  links: readonly Link[],
  today: string,
): Promise<{ changed: number; deleted: string[] }> {
  const none = { changed: 0, deleted: [] };
  if (links.length === 0) return none;
  const unstarted = await store.visit.findMany({
    where: { id: { in: [...new Set(links.map((l) => l.visitId))] }, ...unstartedFrom(today) },
    select: { id: true },
  });
  const safe = new Set(unstarted.map((v) => v.id));
  const pairs = links
    .filter((l) => safe.has(l.visitId))
    .map(({ visitId, roundId }) => ({ visitId, roundId }));
  if (pairs.length === 0) return none;
  await store.visitRound.deleteMany({ where: { OR: pairs } });
  await store.visitItem.deleteMany({ where: { OR: pairs } });
  const emptied = await store.visit.findMany({
    where: {
      id: { in: [...safe] },
      source: "ROUND",
      rounds: { none: {} },
      ...unstartedFrom(today),
    },
    select: { id: true },
  });
  const deleted = emptied.map((v) => v.id);
  if (deleted.length > 0) await store.visit.deleteMany({ where: { id: { in: deleted } } });
  return { changed: safe.size, deleted };
}

/** Copies each round's work onto its visit, after the lines already there. Needs a transaction. */
export async function appendRoundWork(
  store: Pick<JobStore, "visitItem">,
  copies: readonly { visitId: string; roundId: string; items: readonly string[] }[],
): Promise<void> {
  if (copies.length === 0) return;
  const ends = await store.visitItem.groupBy({
    by: ["visitId"],
    where: { visitId: { in: [...new Set(copies.map((c) => c.visitId))] } },
    _max: { sortOrder: true },
  });
  const last = new Map(ends.map((end) => [end.visitId, end._max.sortOrder ?? 0]));
  const data = copies.flatMap(({ visitId, roundId, items }) => {
    const from = last.get(visitId) ?? 0;
    last.set(visitId, from + items.length);
    return items.map((description, index) => ({
      visitId,
      roundId,
      sortOrder: from + index + 1,
      description,
    }));
  });
  await store.visitItem.createMany({ data });
}

// --- the refresh ------------------------------------------------------------------------------

type Addition = {
  roundId: string;
  propertyId: string;
  teamId: string;
  date: string;
  dayPosition: number;
  items: string[];
};

type Plan = {
  /** Round links to take off unstarted visits from today on. */
  removals: (Link & { propertyId: string })[];
  /** Unstarted extra and rescheduled visits of archived customers. */
  cancels: { id: string; propertyId: string }[];
  /** Round dates in the window that have no visit yet. */
  additions: Addition[];
  /** Visits an addition may join, oldest first, with the property, team and date they are for. */
  targets: { id: string; slot: string }[];
};

const slotKey = (a: { propertyId: string; teamId: string; date: string }) =>
  `${a.propertyId} ${a.teamId} ${a.date}`;

/** Works out what must change. Reads only, takes no lock. */
async function readPlan(
  store: JobStore,
  propertyIds: readonly string[] | undefined,
  today: string,
): Promise<Plan> {
  const scope = propertyIds ? { propertyId: { in: [...propertyIds] } } : {};
  const unstarted = unstartedFrom(today);
  const until = addDays(today, VISIT_HORIZON_DAYS - 1);
  const rounds = await store.round.findMany({
    where: { ...scope, OR: [{ endedAt: null }, { visitRounds: { some: { visit: unstarted } } }] },
    orderBy: [{ dayPosition: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      propertyId: true,
      teamId: true,
      frequency: true,
      startDate: true,
      dayPosition: true,
      endedAt: true,
      items: { orderBy: { sortOrder: "asc" }, select: { description: true } },
      team: { select: { archivedAt: true } },
      property: { select: ROUND_PROPERTY_SELECT },
    },
  });
  const agreements = await currentAgreements(
    store,
    rounds.map((r) => r.propertyId),
  );
  const from = new Map(rounds.map((r) => [r.id, runsFrom(r, agreements.get(r.propertyId))]));
  const propertyOf = new Map(rounds.map((r) => [r.id, r.propertyId]));

  // Round visits to take the round off: it does not run, or the visit's round date is before the agreement's
  // start. A link dated before the round's own start date is left alone: only `updateRound` moves a start date
  // (and it takes the round off the visits before the new start itself), except when a route move is applied
  // from a later date, whose visits before that date must stay.
  const linked =
    rounds.length === 0
      ? []
      : await store.visitRound.findMany({
          where: { roundId: { in: rounds.map((r) => r.id) }, visit: unstarted },
          select: { visitId: true, roundId: true, roundDate: true },
        });
  const agreementStart = (roundId: string) =>
    agreements.get(propertyOf.get(roundId)!)?.startDate ?? null;
  const removals = linked.flatMap((link) => {
    const runs = from.get(link.roundId) ?? null;
    const begins = agreementStart(link.roundId);
    if (runs !== null && (begins === null || toDateString(link.roundDate) >= begins)) return [];
    return [
      { visitId: link.visitId, roundId: link.roundId, propertyId: propertyOf.get(link.roundId)! },
    ];
  });

  const cancels = await store.visit.findMany({
    where: {
      ...scope,
      ...unstarted,
      source: { in: ["EXTRA", "RESCHEDULE"] },
      property: { customer: { status: "ARCHIVED" } },
    },
    select: { id: true, propertyId: true },
  });

  // Dates in the window that a running round has no visit for.
  const due = rounds.flatMap((round) => {
    const first = from.get(round.id);
    if (!first || round.team.archivedAt) return [];
    const dates = occurrences(
      toDateString(round.startDate),
      round.frequency,
      first > today ? first : today,
      until,
    );
    return dates.map((date) => ({
      roundId: round.id,
      propertyId: round.propertyId,
      teamId: round.teamId,
      date,
      dayPosition: round.dayPosition,
      items: round.items.map((item) => item.description),
    }));
  });
  const made =
    due.length === 0
      ? []
      : await store.visitRound.findMany({
          where: {
            roundId: { in: [...new Set(due.map((d) => d.roundId))] },
            roundDate: { gte: fromDateString(today), lte: fromDateString(until) },
          },
          select: { roundId: true, roundDate: true },
        });
  const madeKeys = new Set(made.map((m) => `${m.roundId} ${toDateString(m.roundDate)}`));
  const additions = due.filter((d) => !madeKeys.has(`${d.roundId} ${d.date}`));

  let targets: Plan["targets"] = [];
  if (additions.length > 0) {
    const slots = new Set(additions.map(slotKey));
    const candidates = await store.visit.findMany({
      where: {
        ...joinableFrom(today),
        propertyId: { in: [...new Set(additions.map((a) => a.propertyId))] },
        date: { in: [...new Set(additions.map((a) => fromDateString(a.date)))] },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, propertyId: true, teamId: true, date: true },
    });
    targets = candidates
      .map((v) => ({ id: v.id, slot: slotKey({ ...v, date: toDateString(v.date) }) }))
      .filter((v) => slots.has(v.slot));
  }
  return { removals, cancels, additions, targets };
}

/**
 * The part of a plan read under the locks that touches only what was locked: visits locked by id, and
 * teams locked for new visits. A date whose joinable visit was not locked is left out too, so it is never
 * given a second visit. Whatever is left out is picked up by the next refresh.
 */
function withinLocks(
  plan: Plan,
  visitIds: ReadonlySet<string>,
  teamIds: ReadonlySet<string>,
): Plan {
  const targets = plan.targets.filter((t) => visitIds.has(t.id));
  const lockedSlots = new Set(targets.map((t) => t.slot));
  const unlockedSlots = new Set(plan.targets.filter((t) => !visitIds.has(t.id)).map((t) => t.slot));
  return {
    removals: plan.removals.filter((r) => visitIds.has(r.visitId)),
    cancels: plan.cancels.filter((c) => visitIds.has(c.id)),
    additions: plan.additions.filter((a) => {
      const slot = slotKey(a);
      return teamIds.has(a.teamId) && (lockedSlots.has(slot) || !unlockedSlots.has(slot));
    }),
    targets,
  };
}

const propertiesOf = (plan: Plan): string[] => [
  ...new Set([
    ...plan.removals.map((r) => r.propertyId),
    ...plan.cancels.map((c) => c.propertyId),
    ...plan.additions.map((a) => a.propertyId),
  ]),
];

/**
 * Makes the visits the plan asks for: each joins the oldest locked visit of the same property, team and date
 * (`targets`), or starts one.
 */
async function addVisits(
  store: JobStore,
  additions: readonly Addition[],
  targets: Plan["targets"],
): Promise<void> {
  if (additions.length === 0) return;
  const slots = new Map<string, string>();
  for (const target of targets) {
    if (!slots.has(target.slot)) slots.set(target.slot, target.id);
  }
  const visits: Prisma.VisitCreateManyInput[] = [];
  const links: Prisma.VisitRoundCreateManyInput[] = [];
  const copies: { visitId: string; roundId: string; items: string[] }[] = [];
  for (const a of additions) {
    const key = slotKey(a);
    let visitId = slots.get(key);
    if (!visitId) {
      visitId = randomUUID();
      slots.set(key, visitId);
      visits.push({
        id: visitId,
        propertyId: a.propertyId,
        teamId: a.teamId,
        date: fromDateString(a.date),
        position: a.dayPosition,
        source: "ROUND",
      });
    }
    links.push({ visitId, roundId: a.roundId, roundDate: fromDateString(a.date) });
    copies.push({ visitId, roundId: a.roundId, items: a.items });
  }
  if (visits.length > 0) await store.visit.createMany({ data: visits });
  await store.visitRound.createMany({ data: links });
  await appendRoundWork(store, copies);
}

/**
 * Brings the visits in step with the rounds: a round that does not run (ended, or its property or customer
 * is not in use, or there is no accepted monthly agreement) comes off its unstarted visits from today on, an
 * archived customer's unstarted extra visits are cancelled, and every date of a running round in the 28 days
 * from today gets its visit (rounds of one property, team and date share one). Started, finished and past
 * visits are never touched. Dates already made are never made again.
 *
 * Run it in a transaction: it locks properties, teams and visits and writes several rows. It works out
 * first, without any lock, whether anything must change, and writes nothing (not even a lock) if not.
 * `propertyIds` limits it to those properties (an empty list means none); leave it out for all properties.
 * Anyone who changes the visits of a property takes `lockProperties` for it first.
 */
export async function syncVisits(
  store: JobStore,
  opts: { propertyIds?: readonly string[] | undefined; now?: Date | undefined } = {},
): Promise<void> {
  const today = todaySA(opts.now);
  const properties = propertiesOf(await readPlan(store, opts.propertyIds, today));
  if (properties.length === 0) return;

  await lockProperties(store, properties);
  const held = await readPlan(store, properties, today);
  // Teams that are to be given visits, then the visits to be changed or joined.
  const teamIds = new Set(held.additions.map((a) => a.teamId));
  const visitIds = new Set([
    ...held.removals.map((r) => r.visitId),
    ...held.cancels.map((c) => c.id),
    ...held.targets.map((t) => t.id),
  ]);
  await lockTeams(store, [...teamIds]);
  await lockVisits(store, [...visitIds]);

  // Read once more under every lock (a customer, agreement or property may have changed meanwhile, as those
  // do not take the property lock), and do only what is still true and was locked.
  const plan = withinLocks(await readPlan(store, properties, today), visitIds, teamIds);
  const { deleted } = await removeRoundsFromVisits(store, plan.removals, today);
  if (plan.cancels.length > 0) {
    await store.visit.updateMany({
      where: { id: { in: plan.cancels.map((c) => c.id) }, ...unstartedFrom(today) },
      data: { status: "CANCELLED" },
    });
  }
  // A visit just deleted (its only round stopped) cannot be joined: that date gets a new visit instead.
  const gone = new Set(deleted);
  await addVisits(
    store,
    plan.additions,
    plan.targets.filter((t) => !gone.has(t.id)),
  );
}
