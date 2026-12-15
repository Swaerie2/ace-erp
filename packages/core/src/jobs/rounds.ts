// Rounds: the regular work at a property for one team. Owner and manager only. Rounds are ended, never
// deleted. Their visits are kept in step by `syncVisits`.

import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { WEEKDAYS } from "../customers/schemas";
import { changedFields, findEditableCustomer, lockCustomer } from "../customers/store";
import { MONTHLY_AGREEMENT } from "../quotes/agreement-filters";
import { fromDateString, toDateString, todaySA } from "../quotes/reference";
import type { RoundFrequencyValue } from "./labels";
import { mondayOf, nextWeekday } from "./schedule";
import { JOB_ITEM_MAX, roundSchema, type RoundInput } from "./schemas";
import {
  checked,
  JOB_MESSAGES,
  lockProperties,
  lockTeams,
  lockVisits,
  logJobEvent,
  type JobStore,
} from "./store";
import {
  appendRoundWork,
  currentAgreements,
  dormantReason,
  removeRoundsFromVisits,
  ROUND_PROPERTY_SELECT,
  syncVisits,
  unstartedFrom,
} from "./sync";
import { findOpenTeam } from "./teams";

export type RoundState = "RUNNING" | "DORMANT" | "ENDED";

export type RoundFormOptions = {
  /** Whether a round can be made on this property now. */
  eligible: boolean;
  /** Why not, in plain words; null when it can. */
  reasonText: string | null;
  /** The agreed work, ready to pick from: included services first, then the monthly price lines. */
  scopeChoices: string[];
  suggestedFrequency: RoundFrequencyValue | null;
  /** The next day on or after today (and the agreement's start) that is the property's preferred day. */
  suggestedStartDate: string | null;
};

/** What the property's own frequency suggests for a round. Once-off work suggests nothing. */
const SUGGESTED_FREQUENCY: Record<string, RoundFrequencyValue | null> = {
  WEEKLY: "WEEKLY",
  FORTNIGHTLY: "FORTNIGHTLY",
  MONTHLY: "MONTHLY",
  ONCE_OFF: null,
};

/**
 * One line of work as it can be typed into a round or a job: one plain line of at most `JOB_ITEM_MAX`
 * characters. Also used for the once-off work offered for a job (not in the barrel).
 */
export const asWorkLine = (text: string): string =>
  text
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, JOB_ITEM_MAX)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();

async function findRoundProperty(store: Pick<JobStore, "property">, id: string) {
  const property = await store.property.findUnique({
    where: { id },
    select: ROUND_PROPERTY_SELECT,
  });
  if (!property) throw new DomainError(JOB_MESSAGES.propertyNotFound);
  return property;
}

/** The pick-list and the suggestions for the form that makes a round, and whether one can be made. */
export async function getRoundFormOptions(
  store: Pick<JobStore, "property" | "quote">,
  actor: Actor,
  propertyId: string,
  now: Date = new Date(),
): Promise<RoundFormOptions> {
  assertRole(actor, MANAGEMENT);
  const property = await store.property.findUnique({
    where: { id: propertyId },
    select: { ...ROUND_PROPERTY_SELECT, frequency: true, preferredDay: true },
  });
  if (!property) throw new DomainError(JOB_MESSAGES.propertyNotFound);
  const agreement = (await currentAgreements(store, [property.id])).get(property.id);

  const choices: string[] = [];
  if (agreement) {
    const quote = await store.quote.findUniqueOrThrow({
      where: { id: agreement.id },
      select: {
        scopeItems: {
          where: { included: true },
          orderBy: { sortOrder: "asc" },
          select: { name: true },
        },
        lines: {
          where: MONTHLY_AGREEMENT,
          orderBy: { sortOrder: "asc" },
          select: { description: true },
        },
      },
    });
    choices.push(...quote.scopeItems.map((s) => s.name), ...quote.lines.map((l) => l.description));
  }
  const seen = new Set<string>();
  const scopeChoices = choices.map(asWorkLine).filter((choice) => {
    const key = choice.toLowerCase();
    if (choice === "" || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const onceOff = property.frequency === "ONCE_OFF";
  const today = todaySA(now);
  const from = agreement?.startDate && agreement.startDate > today ? agreement.startDate : today;
  const day = property.preferredDay;
  const reasonText = dormantReason(property, agreement);
  return {
    eligible: reasonText === null,
    reasonText,
    scopeChoices,
    suggestedFrequency: property.frequency
      ? (SUGGESTED_FREQUENCY[property.frequency] ?? null)
      : null,
    suggestedStartDate:
      !onceOff && day && (WEEKDAYS as readonly string[]).includes(day)
        ? nextWeekday(from, day)
        : null,
  };
}

export type RoundListItem = {
  id: string;
  name: string;
  propertyId: string;
  propertyLabel: string;
  customerId: string;
  customerName: string;
  teamId: string;
  teamName: string;
  frequency: RoundFrequencyValue;
  /** "YYYY-MM-DD". */
  startDate: string;
  dayPosition: number;
  allTeams: boolean;
  bakkieStays: boolean;
  items: string[];
  endedAt: Date | null;
  /** RUNNING makes visits, DORMANT is paused by its customer, property or agreement, ENDED is finished. */
  state: RoundState;
  /** Why it is not running, in plain words; null while RUNNING. */
  reasonText: string | null;
};

/** Rounds by customer, property and name, for one property or all. */
export async function listRounds(
  store: Pick<JobStore, "round" | "quote">,
  actor: Actor,
  opts: { propertyId?: string } = {},
): Promise<RoundListItem[]> {
  assertRole(actor, MANAGEMENT);
  const rounds = await store.round.findMany({
    where: opts.propertyId ? { propertyId: opts.propertyId } : {},
    orderBy: [
      { property: { customer: { displayName: "asc" } } },
      { property: { label: "asc" } },
      { name: "asc" },
      { createdAt: "asc" },
      { id: "asc" },
    ],
    select: {
      id: true,
      name: true,
      propertyId: true,
      teamId: true,
      frequency: true,
      startDate: true,
      dayPosition: true,
      allTeams: true,
      bakkieStays: true,
      endedAt: true,
      items: { orderBy: { sortOrder: "asc" }, select: { description: true } },
      team: { select: { name: true } },
      property: {
        select: {
          ...ROUND_PROPERTY_SELECT,
          label: true,
          customer: { select: { id: true, displayName: true, status: true, anonymisedAt: true } },
        },
      },
    },
  });
  const agreements = await currentAgreements(
    store,
    rounds.map((r) => r.propertyId),
  );
  return rounds.map((round): RoundListItem => {
    const reason = round.endedAt
      ? JOB_MESSAGES.roundEnded
      : dormantReason(round.property, agreements.get(round.propertyId));
    return {
      id: round.id,
      name: round.name,
      propertyId: round.propertyId,
      propertyLabel: round.property.label,
      customerId: round.property.customer.id,
      customerName: round.property.customer.displayName,
      teamId: round.teamId,
      teamName: round.team.name,
      frequency: round.frequency,
      startDate: toDateString(round.startDate),
      dayPosition: round.dayPosition,
      allTeams: round.allTeams,
      bakkieStays: round.bakkieStays,
      items: round.items.map((item) => item.description),
      endedAt: round.endedAt,
      state: round.endedAt ? "ENDED" : reason ? "DORMANT" : "RUNNING",
      reasonText: reason,
    };
  });
}

/**
 * The locks for changing a property's rounds, in the order used everywhere: the customer (refused when
 * anonymised), the property, then the teams. Every team the property's open rounds belong to is locked, along
 * with `teamId`, so the visit refresh that follows needs no team lock it has not already taken, in order.
 */
async function lockForRounds(
  store: JobStore,
  property: { id: string; customerId: string },
  teamId: string,
): Promise<void> {
  await lockCustomer(store, property.customerId);
  await lockProperties(store, [property.id]);
  const open = await store.round.findMany({
    where: { propertyId: property.id, endedAt: null },
    select: { teamId: true },
  });
  await lockTeams(store, [teamId, ...open.map((r) => r.teamId)]);
}

/**
 * Makes a round on a property that has an accepted monthly agreement and an active customer, then makes
 * its visits for the next 28 days. An ineligible property is refused with the reason.
 *
 * Run it in a transaction: it takes the customer, property and team locks and writes several rows.
 */
export async function createRound(
  store: JobStore,
  actor: Actor,
  propertyId: string,
  input: RoundInput,
  now: Date = new Date(),
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const data = checked(roundSchema(todaySA(now)), input);
  const check = async () => {
    const property = await findRoundProperty(store, propertyId);
    const agreement = (await currentAgreements(store, [property.id])).get(property.id);
    const reason = dormantReason(property, agreement);
    if (reason) throw new DomainError(reason);
    await findOpenTeam(store, data.teamId);
    return property;
  };
  const first = await check();
  await lockForRounds(store, first, data.teamId);
  const property = await check();
  const { items, ...fields } = data;
  const created = await store.round.create({
    data: {
      ...fields,
      propertyId: property.id,
      startDate: fromDateString(data.startDate),
      createdById: actor.id,
      items: { create: items.map((description, index) => ({ sortOrder: index + 1, description })) },
    },
    select: { id: true },
  });
  await logJobEvent(store, actor, "round.created", "round", created.id, {
    propertyId: property.id,
    teamId: data.teamId,
  });
  await syncVisits(store, { propertyIds: [property.id], now });
  return created;
}

async function findRound(store: Pick<JobStore, "round">, id: string) {
  const round = await store.round.findUnique({
    where: { id },
    select: {
      id: true,
      propertyId: true,
      teamId: true,
      name: true,
      frequency: true,
      startDate: true,
      dayPosition: true,
      allTeams: true,
      bakkieStays: true,
      endedAt: true,
      items: { orderBy: { sortOrder: "asc" }, select: { description: true } },
      property: { select: ROUND_PROPERTY_SELECT },
    },
  });
  if (!round) throw new DomainError(JOB_MESSAGES.roundNotFound);
  return round;
}

/**
 * Rebuilds a round's unstarted visits from `today` on after an edit (`today` may be a later date, see
 * `updateRound`'s `rebuildFrom`): it comes off the visits nobody moved or
 * skipped (a visit left with no round is deleted, and the refresh makes the new ones), and where the work
 * changed, the work on the moved or skipped ones is replaced. Started visits are never touched.
 */
async function rebuildVisits(
  store: JobStore,
  round: { id: string; propertyId: string },
  items: readonly string[],
  itemsChanged: boolean,
  today: string,
  startDate: string,
): Promise<void> {
  // Every unstarted visit of the property: the refresh that follows may join or remove any of them.
  const open = await store.visit.findMany({
    where: { propertyId: round.propertyId, ...unstartedFrom(today) },
    select: { id: true },
  });
  const locked = new Set(open.map((v) => v.id));
  await lockVisits(store, [...locked]);
  // Read again under the locks, and only for the visits locked.
  const links = (
    await store.visitRound.findMany({
      where: { roundId: round.id, visit: unstartedFrom(today) },
      select: {
        visitId: true,
        roundDate: true,
        visit: { select: { status: true, adjusted: true } },
      },
    })
  ).filter((link) => locked.has(link.visitId));
  // A visit moved by hand, or skipped, is kept (decision 4 of the plan), unless its round date is now before
  // the round's start (the refresh leaves links dated before the start to the edit that moved the start).
  const kept = (link: (typeof links)[number]) =>
    (link.visit.adjusted || link.visit.status === "SKIPPED") &&
    toDateString(link.roundDate) >= startDate;
  await removeRoundsFromVisits(
    store,
    links.filter((l) => !kept(l)).map((l) => ({ visitId: l.visitId, roundId: round.id })),
    today,
  );
  const keptIds = [...new Set(links.filter(kept).map((l) => l.visitId))];
  if (itemsChanged && keptIds.length > 0) {
    await store.visitItem.deleteMany({ where: { roundId: round.id, visitId: { in: keptIds } } });
    await appendRoundWork(
      store,
      keptIds.map((visitId) => ({ visitId, roundId: round.id, items })),
    );
  }
}

/**
 * Checks an edited round's values. A changed start date must be within 2 years of today, like a new round's;
 * the start date it already has is kept even when it is older, so an old round can still be changed.
 */
function checkedEdit(input: RoundInput, today: string, storedStart: string): RoundInput {
  if (input.startDate !== storedStart) return checked(roundSchema(today), input);
  // Every other value is checked as usual; the start date is the stored one.
  return { ...checked(roundSchema(today), { ...input, startDate: today }), startDate: storedStart };
}

/** Changing only these leaves a round's visits as they are. */
const TICKS_ONLY = new Set(["name", "allTeams", "bakkieStays"]);

/**
 * Changes a round that has not ended (also while it is dormant). A save that changes nothing writes nothing,
 * and a change of name or of the two ticks alone leaves the visits as they are. Otherwise its unstarted visits from today on
 * are rebuilt, except ones moved or skipped by hand, which stay (their work is replaced if it changed), and
 * the property's visits are refreshed.
 *
 * `rebuildFrom` ("YYYY-MM-DD", used when a route move is applied) rebuilds from that date instead of today when
 * it is later: the visits before it are left as they are, still linked to the round, on its old team and day.
 *
 * An edit that keeps a start date still in the future rebuilds from the Monday of the start week (or today, if
 * later) unless `rebuildFrom` is later still. A round moved to a new weekday keeps its old-weekday visits up to
 * that week (see `applyMove`); rebuilding those from today would drop them for good, since the refresh never
 * makes visits before a round's start. A round that was never moved has no visits before its start, so for it
 * nothing changes. An edit that changes the start date rebuilds from today, as always.
 *
 * Run it in a transaction: it takes the customer, property, team and visit locks and writes several rows.
 */
export async function updateRound(
  store: JobStore,
  actor: Actor,
  roundId: string,
  input: RoundInput,
  now: Date = new Date(),
  opts: { rebuildFrom?: string } = {},
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const today = todaySA(now);
  const check = async () => {
    const round = await findRound(store, roundId);
    if (round.endedAt) throw new DomainError(JOB_MESSAGES.roundEnded);
    await findEditableCustomer(store, round.property.customerId);
    if (round.property.archivedAt) throw new DomainError(JOB_MESSAGES.propertyArchived);
    // The start date it has is read here, so the check made under the locks uses the locked value.
    const data = checkedEdit(input, today, toDateString(round.startDate));
    await findOpenTeam(store, data.teamId);
    // A form always sends both ticks; a caller that leaves them out keeps what the round has.
    const wanted = {
      ...data,
      allTeams: data.allTeams ?? round.allTeams,
      bakkieStays: data.bakkieStays ?? round.bakkieStays,
    };
    const changed = changedFields(
      {
        name: round.name,
        teamId: round.teamId,
        frequency: round.frequency,
        startDate: toDateString(round.startDate),
        dayPosition: round.dayPosition,
        allTeams: round.allTeams,
        bakkieStays: round.bakkieStays,
        items: round.items.map((item) => item.description).join("\n"),
      },
      { ...wanted, items: wanted.items.join("\n") },
    );
    return { round, changed, data: wanted };
  };
  const first = await check();
  if (first.changed.length === 0) return { id: first.round.id };
  await lockForRounds(store, first.round.property, first.data.teamId);
  const { round, changed, data } = await check();
  if (changed.length === 0) return { id: round.id };

  const storedStart = toDateString(round.startDate);
  const startWeek = mondayOf(storedStart);
  let from = today;
  if (data.startDate === storedStart && storedStart > today && startWeek > from) from = startWeek;
  if (opts.rebuildFrom !== undefined && opts.rebuildFrom > from) from = opts.rebuildFrom;

  const { items, ...fields } = data;
  await store.round.update({
    where: { id: round.id },
    data: { ...fields, startDate: fromDateString(data.startDate) },
    select: { id: true },
  });
  if (changed.includes("items")) {
    await store.roundItem.deleteMany({ where: { roundId: round.id } });
    await store.roundItem.createMany({
      data: items.map((description, index) => ({
        roundId: round.id,
        sortOrder: index + 1,
        description,
      })),
    });
  }
  if (changed.some((field) => !TICKS_ONLY.has(field))) {
    await rebuildVisits(store, round, items, changed.includes("items"), from, data.startDate);
  }
  await logJobEvent(store, actor, "round.updated", "round", round.id, {
    propertyId: round.propertyId,
    changed,
  });
  await syncVisits(store, { propertyIds: [round.propertyId], now });
  return { id: round.id };
}

/**
 * Ends a round for good: it comes off every unstarted visit from today on, moved or skipped ones too, and a
 * round visit left with no round is deleted. Past and started visits stay. Ending a round that has ended
 * does nothing.
 *
 * Run it in a transaction: it takes the property and visit locks and writes several rows.
 */
export async function endRound(
  store: JobStore,
  actor: Actor,
  roundId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const first = await findRound(store, roundId);
  if (first.endedAt) return;
  await lockProperties(store, [first.propertyId]);
  const ended = await store.round.updateMany({
    where: { id: first.id, endedAt: null },
    data: { endedAt: now },
  });
  if (ended.count !== 1) return;

  const today = todaySA(now);
  const linked = () =>
    store.visitRound.findMany({
      where: { roundId: first.id, visit: unstartedFrom(today) },
      select: { visitId: true, roundId: true },
    });
  const locked = new Set((await linked()).map((l) => l.visitId));
  await lockVisits(store, [...locked]);
  // Read again under the locks, and only for the visits locked.
  const links = (await linked()).filter((l) => locked.has(l.visitId));
  const { changed: visits } = await removeRoundsFromVisits(store, links, today);
  await logJobEvent(store, actor, "round.ended", "round", first.id, {
    propertyId: first.propertyId,
    visits,
  });
}
