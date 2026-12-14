// Doing a job: a team's day list and one job, from arriving through the work list, unit notes and the two
// sign-offs to completion, plus a correction added in the office afterwards. For signed-in staff (owner,
// manager, crew) and a handed-over phone alike (a `JobActor`). Nothing here returns prices, contacts, quotes,
// invoices or any amount of money.
//
// Every change checks access first (`requireVisitAccess`, mode "write"; it does not look at the visit's
// status, so each change checks that itself), then reads without a lock (a refused or empty change takes no
// lock and writes nothing), then locks the visit (lock order at `lockProperties`), checks access again under
// the lock (`recheckVisitAccess`: the office may have moved the visit to another team or day, or ended the
// hand-over, since the first check), reads again and writes.
// Run each change in a transaction. Once a job is completed nothing here changes it again; `addCorrection`
// only adds a note beside it.

import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString, isValidDateString, toDateString, todaySA } from "../quotes/reference";
import { stepGuidance } from "../routes/guide";
import type { PlanStore } from "../routes/plan-load";
import { windowText } from "../routes/plan-text";
import {
  readLiveFieldSession,
  recheckVisitAccess,
  requireVisitAccess,
  type JobActor,
} from "./access";
import {
  SIGN_OFF_KINDS,
  type NotDoneReasonValue,
  type PhotoPhaseValue,
  type PhotoStateValue,
  type SignOffKindValue,
  type SiteNoSignReasonValue,
  type VisitStatusValue,
} from "./labels";
import { completionPhotoProblems } from "./photo-rules";
import {
  completionSchema,
  correctionSchema,
  itemUpdateSchema,
  notDoneSchema,
  unitNoteSchema,
  type CompletionInput,
  type ItemUpdateInput,
  type NotDoneInput,
} from "./schemas";
import { earlierStopUnfinished, isDone, isTeamActor, JOINT_VISIT } from "./sequence";
import { signatureSchema, type SignatureStrokes } from "./signature";
import { checked, JOB_MESSAGES, lockVisits, logJobEvent, type JobStore } from "./store";
import { syncVisits } from "./sync";
import { addUnitLabels } from "./units";

/**
 * How long a transaction for `getDayList` may run. Its refresh can make visits the first time a day is opened
 * after a quiet spell, which can take longer than the usual 15 seconds on a remote database.
 */
export const DAY_LIST_TIMEOUT_MS = 120_000;

/** A job that cannot be completed yet. `problems` are plain sentences; the message joins them. */
export class JobIncompleteError extends DomainError {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.join("\n"));
    this.name = "JobIncompleteError";
    this.problems = problems;
  }
}

const UNIT_NUMBER_MISSING = "Enter a unit number.";

const isUuid = (value: string) => z.uuid().safeParse(value).success;

const notFound = () => new DomainError(JOB_MESSAGES.jobNotFound);

const naturalOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

// --- addresses --------------------------------------------------------------------------------

const ADDRESS_SELECT = {
  addressLine1: true,
  addressLine2: true,
  suburb: true,
  city: true,
  postalCode: true,
} as const satisfies Prisma.PropertySelect;

type AddressParts = Prisma.PropertyGetPayload<{ select: typeof ADDRESS_SELECT }>;

const joined = (parts: readonly (string | null)[]) =>
  parts
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(", ");

const fullAddress = (p: AddressParts) =>
  joined([p.addressLine1, p.addressLine2, p.suburb, p.city, p.postalCode]);

/** A Google Maps search for the address. No key is needed; nothing but the address goes in it. */
const mapUrl = (p: AddressParts) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress(p))}`;

// --- the day list -----------------------------------------------------------------------------

export type DayListVisit = {
  id: string;
  position: number;
  status: VisitStatusValue;
  customerName: string;
  propertyLabel: string;
  /** The street lines. */
  address: string;
  suburb: string | null;
  mapUrl: string;
  itemCount: number;
  teamId: string;
  /** LEAD: this team's own joint visit. OTHER: another team's joint visit shown here. */
  joint: "LEAD" | "OTHER" | null;
  leadTeamName: string | null;
  /** Not yet open: an earlier stop is not completed or Not done. Only for crew and handed-over phones. */
  locked: boolean;
  /** "Between 08:00 and 12:00", or null. */
  windowText: string | null;
};

/** The stop to go to now: the first planned stop, once every stop before it is completed or Not done. */
export type NextStop = {
  /** Null for another team's joint visit: this phone cannot open it. */
  visitId: string | null;
  customerName: string;
  propertyLabel: string;
  address: string;
  mapUrl: string;
  windowText: string | null;
  /** How to get there from the stop just finished; null when unknown. */
  how: string | null;
  /** For a joint visit of another team: "All teams work here together. {lead}'s phone records it."; else null. */
  jointNote: string | null;
};

export type DayList = {
  teamName: string;
  /** "YYYY-MM-DD". */
  date: string;
  visits: DayListVisit[];
  /** Null while a job is in progress, or when no stop is left to go to. */
  next: NextStop | null;
};

/** `getDayList` also reads the day's plan (for the line on how to get to the next stop). */
type DayStore = JobStore & PlanStore;

/** Which team and day the job actor may see, from what they asked for. */
async function chooseDay(
  store: JobStore,
  who: JobActor,
  opts: { teamId?: string | undefined; date?: string | undefined },
  now: Date,
): Promise<{ teamId: string; date: string }> {
  const today = todaySA(now);
  if (who.kind === "field") {
    // A handed-over phone sees its own team's day and nothing else, whatever was asked for.
    const session = await readLiveFieldSession(store, { id: who.sessionId }, now);
    if (
      !session ||
      session.teamId !== who.teamId ||
      session.memberId !== who.memberId ||
      session.date !== who.date
    ) {
      throw notFound();
    }
    return { teamId: session.teamId, date: session.date };
  }
  if (MANAGEMENT.includes(who.actor.role)) {
    const teamId = opts.teamId ?? "";
    if (!isUuid(teamId)) throw new DomainError(JOB_MESSAGES.chooseTeam);
    const date = opts.date ?? today;
    if (!isValidDateString(date)) throw new DomainError("Choose a valid date.");
    return { teamId, date };
  }
  // Crew: today, and a team they are an unarchived member of (the first by name unless they chose one).
  if (who.actor.role !== "CREW") throw notFound();
  if (opts.date !== undefined && opts.date !== today) throw notFound();
  const memberships = await store.teamMember.findMany({
    where: { staffUserId: who.actor.id, archivedAt: null, team: { archivedAt: null } },
    orderBy: [{ team: { name: "asc" } }, { teamId: "asc" }],
    select: { teamId: true },
  });
  const teamIds = memberships.map((m) => m.teamId);
  const teamId = opts.teamId === undefined ? teamIds[0] : teamIds.find((id) => id === opts.teamId);
  if (!teamId) throw notFound();
  return { teamId, date: today };
}

/**
 * One team's day, in the order of the day: the team's own stops and every joint visit of the day (a visit
 * every team works together), except cancelled and skipped ones. A handed-over
 * phone always gets its own team's today (the options are ignored). Crew get today for a team they belong to
 * (`teamId` picks one when they are in several; another day is refused). Owner and manager must give a
 * `teamId` and may open any day (default today). Visits of today and later are refreshed first, for the
 * properties this team has rounds or visits on.
 *
 * Run it in a transaction with a longer time limit than the usual one, because the refresh may write rows:
 * `inTx((tx) => getDayList(tx, who, opts), { timeoutMs: DAY_LIST_TIMEOUT_MS })`.
 */
export async function getDayList(
  store: DayStore,
  who: JobActor,
  opts: { teamId?: string | undefined; date?: string | undefined } = {},
  now: Date = new Date(),
): Promise<DayList> {
  const { teamId, date } = await chooseDay(store, who, opts, now);
  const team = await store.team.findUnique({ where: { id: teamId }, select: { name: true } });
  if (!team) throw new DomainError(JOB_MESSAGES.teamNotFound);

  if (date >= todaySA(now)) {
    const rounds = await store.round.findMany({ where: { teamId }, select: { propertyId: true } });
    const visits = await store.visit.findMany({
      where: { teamId, date: fromDateString(date) },
      select: { propertyId: true },
    });
    const propertyIds = [...new Set([...rounds, ...visits].map((row) => row.propertyId))];
    await syncVisits(store, { propertyIds, now });
  }

  const rows = await store.visit.findMany({
    where: {
      date: fromDateString(date),
      status: { notIn: ["CANCELLED", "SKIPPED"] },
      OR: [{ teamId }, JOINT_VISIT],
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      position: true,
      status: true,
      teamId: true,
      team: { select: { name: true } },
      rounds: { select: { round: { select: { allTeams: true } } } },
      property: {
        select: {
          label: true,
          ...ADDRESS_SELECT,
          windowStartMinute: true,
          windowEndMinute: true,
          customer: { select: { displayName: true } },
        },
      },
      _count: { select: { items: true } },
    },
  });
  // The order of the day binds crew and handed-over phones: a stop is locked while an earlier one is unfinished.
  const gated = isTeamActor(who);
  let blocked = false;
  const visits = rows.map((row): DayListVisit => {
    const joint = row.rounds.some((link) => link.round.allTeams);
    const locked = gated && blocked && row.status === "PLANNED";
    if (!isDone(row.status)) blocked = true;
    return {
      id: row.id,
      position: row.position,
      status: row.status,
      customerName: row.property.customer.displayName,
      propertyLabel: row.property.label,
      address: joined([row.property.addressLine1, row.property.addressLine2]),
      suburb: row.property.suburb,
      mapUrl: mapUrl(row.property),
      itemCount: row._count.items,
      teamId: row.teamId,
      joint: !joint ? null : row.teamId === teamId ? "LEAD" : "OTHER",
      leadTeamName: joint ? row.team.name : null,
      locked,
      windowText: windowText(row.property.windowStartMinute, row.property.windowEndMinute),
    };
  });

  // The next stop: the first planned one, once everything before it is completed or Not done.
  let next: NextStop | null = null;
  const at = rows.findIndex((row) => row.status === "PLANNED");
  if (at >= 0 && rows.slice(0, at).every((row) => isDone(row.status))) {
    const row = rows[at]!;
    const mine = visits[at]!;
    const previous = at > 0 ? rows[at - 1]! : null;
    // Never throws; null when the plan cannot say (no base, a stop off the map, stops not in a row).
    const how = previous ? await stepGuidance(store, date, teamId, previous.id, row.id, now) : null;
    next = {
      visitId: mine.joint === "OTHER" ? null : mine.id,
      customerName: mine.customerName,
      propertyLabel: mine.propertyLabel,
      address: mine.address,
      mapUrl: mine.mapUrl,
      windowText: mine.windowText,
      how,
      jointNote:
        mine.joint === "OTHER"
          ? `All teams work here together. ${mine.leadTeamName}'s phone records it.`
          : null,
    };
  }
  return { teamName: team.name, date, visits, next };
}

// --- one job ----------------------------------------------------------------------------------

export type JobView = {
  id: string;
  /** "YYYY-MM-DD". */
  date: string;
  status: VisitStatusValue;
  teamName: string;
  customerName: string;
  propertyLabel: string;
  /** The full address on one line. */
  address: string;
  mapUrl: string;
  accessNotes: string | null;
  isComplex: boolean;
  /** Units to tag photos with, in natural order; an archived one only while this job uses it. */
  units: { id: string; label: string; archived: boolean }[];
  items: { id: string; description: string; done: boolean | null; undoneReason: string | null }[];
  photos: { id: string; unitId: string | null; phase: PhotoPhaseValue; state: PhotoStateValue }[];
  unitNotes: { unitId: string; reason: string }[];
  arrivedAt: Date | null;
  completedAt: Date | null;
  note: string | null;
  notDoneReason: NotDoneReasonValue | null;
  /** What the team wrote when the job was not done. */
  notDoneNote: string | null;
  siteNoSignReason: SiteNoSignReasonValue | null;
  /** Team first. Strokes are null when they were removed or cannot be read. */
  signOffs: { kind: SignOffKindValue; name: string; strokes: SignatureStrokes | null }[];
  corrections: { id: string; text: string; createdAt: Date }[];
  /** Not yet open: an earlier stop of the team's day is not completed or Not done. Crew and phones only. */
  locked: boolean;
};

const strokesOf = (value: unknown): SignatureStrokes | null => {
  const parsed = signatureSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

/** Everything the job screen shows. Any day for owner and manager; today's own team for crew and field. */
export async function getJob(
  store: JobStore,
  who: JobActor,
  visitId: string,
  now: Date = new Date(),
): Promise<JobView> {
  await requireVisitAccess(store, who, visitId, { mode: "read", now });
  const visit = await store.visit.findUnique({
    where: { id: visitId },
    select: {
      id: true,
      date: true,
      status: true,
      propertyId: true,
      arrivedAt: true,
      completedAt: true,
      note: true,
      notDoneReason: true,
      notDoneNote: true,
      siteNoSignReason: true,
      team: { select: { name: true } },
      property: {
        select: {
          label: true,
          ...ADDRESS_SELECT,
          accessNotes: true,
          isComplex: true,
          customer: { select: { displayName: true } },
        },
      },
      items: {
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: { id: true, description: true, done: true, undoneReason: true },
      },
      photos: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, unitId: true, phase: true, state: true },
      },
      unitNotes: { orderBy: { id: "asc" }, select: { unitId: true, reason: true } },
      signOffs: { select: { kind: true, name: true, strokes: true } },
      corrections: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, text: true, createdAt: true },
      },
    },
  });
  if (!visit) throw notFound();
  const { property } = visit;
  const locked =
    isTeamActor(who) && visit.status === "PLANNED" && (await earlierStopUnfinished(store, visitId));

  const used = [
    ...visit.photos.flatMap((p) => (p.unitId === null ? [] : [p.unitId])),
    ...visit.unitNotes.map((n) => n.unitId),
  ];
  const units = await store.propertyUnit.findMany({
    where: {
      propertyId: visit.propertyId,
      OR: [...(property.isComplex ? [{ archivedAt: null }] : []), { id: { in: used } }],
    },
    select: { id: true, label: true, archivedAt: true },
  });

  return {
    id: visit.id,
    date: toDateString(visit.date),
    status: visit.status,
    teamName: visit.team.name,
    customerName: property.customer.displayName,
    propertyLabel: property.label,
    address: fullAddress(property),
    mapUrl: mapUrl(property),
    accessNotes: property.accessNotes,
    isComplex: property.isComplex,
    units: units
      .sort((a, b) => naturalOrder.compare(a.label, b.label))
      .map((u) => ({ id: u.id, label: u.label, archived: u.archivedAt !== null })),
    items: visit.items,
    photos: visit.photos,
    unitNotes: visit.unitNotes,
    arrivedAt: visit.arrivedAt,
    completedAt: visit.completedAt,
    note: visit.note,
    notDoneReason: visit.notDoneReason,
    notDoneNote: visit.notDoneNote,
    siteNoSignReason: visit.siteNoSignReason,
    signOffs: visit.signOffs
      .sort((a, b) => SIGN_OFF_KINDS.indexOf(a.kind) - SIGN_OFF_KINDS.indexOf(b.kind))
      .map((s) => ({ kind: s.kind, name: s.name, strokes: strokesOf(s.strokes) })),
    corrections: visit.corrections,
    locked,
  };
}

// --- the visit's state, for changes -----------------------------------------------------------

const WORK_SELECT = {
  id: true,
  propertyId: true,
  status: true,
  property: { select: { isComplex: true, customer: { select: { anonymisedAt: true } } } },
} as const satisfies Prisma.VisitSelect;

type WorkVisit = Prisma.VisitGetPayload<{ select: typeof WORK_SELECT }>;

async function readWork(store: Pick<JobStore, "visit">, visitId: string): Promise<WorkVisit> {
  const visit = await store.visit.findUnique({ where: { id: visitId }, select: WORK_SELECT });
  // Deleted since the access check (the refresh removes visits nobody started).
  if (!visit) throw notFound();
  return visit;
}

/** Why a visit in this state cannot take the change. Also used by photos.ts (not in the barrel). */
export function stateError(status: VisitStatusValue): DomainError {
  if (status === "COMPLETED") return new DomainError(JOB_MESSAGES.jobCompleted);
  if (status === "PLANNED") return new DomainError(JOB_MESSAGES.jobNotArrived);
  return new DomainError(JOB_MESSAGES.jobClosed);
}

function requireNotAnonymised(visit: WorkVisit): void {
  if (visit.property.customer.anonymisedAt) {
    throw new DomainError(JOB_MESSAGES.customerAnonymised);
  }
}

/** The visit, if work may be recorded on it: someone arrived and it is not finished. */
async function readStarted(store: Pick<JobStore, "visit">, visitId: string): Promise<WorkVisit> {
  const visit = await readWork(store, visitId);
  if (visit.status !== "IN_PROGRESS") throw stateError(visit.status);
  requireNotAnonymised(visit);
  return visit;
}

// --- arriving and the work list ---------------------------------------------------------------

/**
 * Records the arrival: a planned job becomes in progress with `arrivedAt`. Pressing it again keeps the first
 * time and writes nothing. A job of a later day is refused by the access check, and so is one moved to another
 * team or day (for crew and a handed-over phone) while the visit lock was awaited. For crew and a handed-over
 * phone, a job cannot be started while an earlier stop of the team's day is unfinished (the office is not bound).
 */
export async function arrive(
  store: JobStore,
  who: JobActor,
  visitId: string,
  now: Date = new Date(),
): Promise<void> {
  const approved = await requireVisitAccess(store, who, visitId, { mode: "write", now });
  /** The visit, or null when someone already arrived. */
  const check = async () => {
    const visit = await readWork(store, visitId);
    if (visit.status === "IN_PROGRESS") return null;
    if (visit.status !== "PLANNED") throw stateError(visit.status);
    requireNotAnonymised(visit);
    if (isTeamActor(who) && (await earlierStopUnfinished(store, visitId))) {
      throw new DomainError(JOB_MESSAGES.finishEarlierJob);
    }
    return visit;
  };
  if (!(await check())) return;
  // Under the visit lock, so whoever moves, cancels or refreshes the visit goes first (and is seen here) or
  // waits and sees the arrival.
  await lockVisits(store, [visitId]);
  await recheckVisitAccess(store, who, approved, { now });
  const visit = await check();
  if (!visit) return;
  const { count } = await store.visit.updateMany({
    where: { id: visitId, status: "PLANNED", arrivedAt: null },
    data: { status: "IN_PROGRESS", arrivedAt: now },
  });
  if (count === 0) {
    if (!(await check())) return;
    throw new DomainError(JOB_MESSAGES.jobClosed);
  }
  await logJobEvent(store, who, "visit.arrived", "visit", visitId, {
    propertyId: visit.propertyId,
  });
}

/**
 * Ticks a line of the work list done, leaves it undone with a reason (1 to 200 characters of plain text), or
 * clears the tick (`done: null`). Only while the job is in progress. The same answer again writes nothing.
 */
export async function setItem(
  store: JobStore,
  who: JobActor,
  visitId: string,
  itemId: string,
  input: ItemUpdateInput,
  now: Date = new Date(),
): Promise<void> {
  const approved = await requireVisitAccess(store, who, visitId, { mode: "write", now });
  const data = checked(itemUpdateSchema, input);
  const reason = data.done === false ? data.reason : null;
  /** True when the line must change. */
  const check = async () => {
    await readStarted(store, visitId);
    if (!isUuid(itemId)) throw new DomainError(JOB_MESSAGES.itemNotFound);
    const item = await store.visitItem.findFirst({
      where: { id: itemId, visitId },
      select: { done: true, undoneReason: true },
    });
    if (!item) throw new DomainError(JOB_MESSAGES.itemNotFound);
    return item.done !== data.done || item.undoneReason !== reason;
  };
  if (!(await check())) return;
  await lockVisits(store, [visitId]);
  await recheckVisitAccess(store, who, approved, { now });
  if (!(await check())) return;
  await store.visitItem.update({
    where: { id: itemId },
    data: { done: data.done, undoneReason: reason },
    select: { id: true },
  });
  await logJobEvent(store, who, "visit.item_set", "visit", visitId, { itemId, done: data.done });
}

/**
 * Notes why a unit of a complex has no full set of photos, or removes the note when `reason` is "" (what the
 * unit note form gives for an empty box). The unit must belong to the visit's property; an archived one is
 * allowed, as this job's photos may use it. Only while the job is in progress. No change writes nothing.
 */
export async function setUnitNote(
  store: JobStore,
  who: JobActor,
  visitId: string,
  unitId: string,
  reason: string,
  now: Date = new Date(),
): Promise<void> {
  const approved = await requireVisitAccess(store, who, visitId, { mode: "write", now });
  const wanted = reason === "" ? null : checked(unitNoteSchema, { reason }).reason;
  /** The visit, or null when the note is already as wanted. */
  const check = async () => {
    const visit = await readStarted(store, visitId);
    if (!visit.property.isComplex) throw new DomainError(JOB_MESSAGES.noUnits);
    if (!isUuid(unitId)) throw new DomainError(JOB_MESSAGES.unitNotFound);
    const unit = await store.propertyUnit.findFirst({
      where: { id: unitId, propertyId: visit.propertyId },
      select: { id: true },
    });
    if (!unit) throw new DomainError(JOB_MESSAGES.unitNotFound);
    const note = await store.visitUnitNote.findUnique({
      where: { visitId_unitId: { visitId, unitId } },
      select: { reason: true },
    });
    return (note?.reason ?? null) === wanted ? null : visit;
  };
  if (!(await check())) return;
  await lockVisits(store, [visitId]);
  await recheckVisitAccess(store, who, approved, { now });
  if (!(await check())) return;
  if (wanted === null) {
    await store.visitUnitNote.deleteMany({ where: { visitId, unitId } });
    await logJobEvent(store, who, "visit.unit_note_removed", "visit", visitId, { unitId });
    return;
  }
  await store.visitUnitNote.upsert({
    where: { visitId_unitId: { visitId, unitId } },
    create: { visitId, unitId, reason: wanted },
    update: { reason: wanted },
    select: { id: true },
  });
  await logJobEvent(store, who, "visit.unit_note_set", "visit", visitId, { unitId });
}

/**
 * Adds a unit number to the complex on site, by the same rules as `addUnits` (a leading "Unit" is left off,
 * case does not matter, an archived one is brought back), but one label at a time: commas are part of it.
 * Only for a complex, while the job is in progress. A number that is already there writes nothing.
 * Returns the unit, so the phone can keep it selected.
 */
export async function addUnitOnSite(
  store: JobStore,
  who: JobActor,
  visitId: string,
  label: string,
  now: Date = new Date(),
): Promise<{ unitId: string }> {
  const approved = await requireVisitAccess(store, who, visitId, { mode: "write", now });
  const check = async () => {
    const visit = await readStarted(store, visitId);
    if (!visit.property.isComplex) throw new DomainError(JOB_MESSAGES.noUnits);
    return visit;
  };
  const first = await check();
  // It takes the customer and property locks when it adds, so it goes before the visit lock.
  const result = await addUnitLabels(store, who, first.propertyId, [label]);
  const unitId = result.unitIds[0];
  if (!unitId) throw new DomainError(UNIT_NUMBER_MISSING);
  if (result.added + result.restored > 0) {
    // Something was written: make sure the job was still open and still this actor's (if not, the
    // transaction undoes the unit).
    await lockVisits(store, [visitId]);
    await recheckVisitAccess(store, who, approved, { now });
    await check();
  }
  return { unitId };
}

/**
 * Records that a planned or started job was not done: it becomes missed with the reason and goes to the
 * Missed list. No email is sent. A photo of why, if any, is uploaded before. Already missed writes nothing.
 * A planned job is held to the order of the day like `arrive` (crew and a handed-over phone only).
 */
export async function markNotDone(
  store: JobStore,
  who: JobActor,
  visitId: string,
  input: NotDoneInput,
  now: Date = new Date(),
): Promise<void> {
  const approved = await requireVisitAccess(store, who, visitId, { mode: "write", now });
  const data = checked(notDoneSchema, input);
  /** The visit, or null when it is already missed. */
  const check = async () => {
    const visit = await readWork(store, visitId);
    if (visit.status === "MISSED") return null;
    if (visit.status !== "PLANNED" && visit.status !== "IN_PROGRESS") {
      throw stateError(visit.status);
    }
    requireNotAnonymised(visit);
    if (
      visit.status === "PLANNED" &&
      isTeamActor(who) &&
      (await earlierStopUnfinished(store, visitId))
    ) {
      throw new DomainError(JOB_MESSAGES.finishEarlierJob);
    }
    return visit;
  };
  if (!(await check())) return;
  await lockVisits(store, [visitId]);
  await recheckVisitAccess(store, who, approved, { now });
  const visit = await check();
  if (!visit) return;
  await store.visit.update({
    where: { id: visitId },
    data: { status: "MISSED", notDoneReason: data.reason, notDoneNote: data.note },
    select: { id: true },
  });
  await logJobEvent(store, who, "visit.not_done", "visit", visitId, {
    propertyId: visit.propertyId,
    reason: data.reason,
  });
}

// --- completing -------------------------------------------------------------------------------

const quoted = (text: string) => `"${text}"`;

/** Everything still missing before the job can be completed, in plain words. */
async function completionProblems(
  store: Pick<JobStore, "visitItem" | "visitPhoto" | "visitUnitNote" | "propertyUnit">,
  visit: WorkVisit,
): Promise<{ problems: string[]; itemsDone: number; itemsNotDone: number; photos: number }> {
  const items = await store.visitItem.findMany({
    where: { visitId: visit.id },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: { description: true, done: true, undoneReason: true },
  });
  const photos = await store.visitPhoto.findMany({
    where: { visitId: visit.id },
    select: { unitId: true, phase: true, state: true },
  });
  const notes = await store.visitUnitNote.findMany({
    where: { visitId: visit.id },
    select: { unitId: true },
  });
  const problems: string[] = [];
  for (const item of items) {
    if (item.done === true || (item.done === false && item.undoneReason)) continue;
    problems.push(`Tick ${quoted(item.description)} as done, or say why it was not done.`);
  }
  const uploading = photos.filter((p) => p.state === "UPLOADING").length;
  if (uploading === 1) problems.push("Wait for 1 photo to finish uploading.");
  if (uploading > 1) problems.push(`Wait for ${uploading} photos to finish uploading.`);

  const unitIds = [...new Set(photos.flatMap((p) => (p.unitId === null ? [] : [p.unitId])))];
  const units =
    unitIds.length === 0
      ? []
      : await store.propertyUnit.findMany({
          where: { id: { in: unitIds } },
          select: { id: true, label: true },
        });
  const labels = new Map(units.map((u) => [u.id, u.label]));
  problems.push(
    ...completionPhotoProblems(
      photos,
      visit.property.isComplex,
      new Set(notes.map((n) => n.unitId)),
      (id) => labels.get(id) ?? "",
    ),
  );
  return {
    problems,
    itemsDone: items.filter((i) => i.done === true).length,
    itemsNotDone: items.filter((i) => i.done === false).length,
    photos: photos.length,
  };
}

/**
 * Completes a job in progress: every line ticked or left undone with a reason, no photo still uploading, the
 * photo rules met. Everything missing is refused together as a `JobIncompleteError`. Stores the team sign-off
 * (the name of the member holding the phone, or of the staff member) and the site sign-off or the reason
 * there is none, the note, and `completedAt`. A completed job is refused and left as it is.
 */
export async function completeVisit(
  store: JobStore,
  who: JobActor,
  visitId: string,
  input: CompletionInput,
  now: Date = new Date(),
): Promise<void> {
  const approved = await requireVisitAccess(store, who, visitId, { mode: "write", now });
  const data = checked(completionSchema, input);
  const check = async () => {
    const visit = await readStarted(store, visitId);
    const found = await completionProblems(store, visit);
    if (found.problems.length > 0) throw new JobIncompleteError(found.problems);
    return { visit, ...found };
  };
  await check();
  await lockVisits(store, [visitId]);
  await recheckVisitAccess(store, who, approved, { now });
  const { visit, itemsDone, itemsNotDone, photos } = await check();

  const teamName = who.kind === "field" ? who.memberName : who.name;
  await store.visitSignOff.createMany({
    data: [
      { visitId, kind: "TEAM", name: teamName, strokes: data.teamSignature },
      ...(data.site.signed
        ? [{ visitId, kind: "SITE" as const, name: data.site.name, strokes: data.site.strokes }]
        : []),
    ],
  });
  const { count } = await store.visit.updateMany({
    where: { id: visitId, status: "IN_PROGRESS" },
    data: {
      status: "COMPLETED",
      completedAt: now,
      note: data.note,
      siteNoSignReason: data.site.signed ? null : data.site.reason,
    },
  });
  // Cannot happen under the visit lock; refuse rather than leave sign-offs on an open job.
  if (count !== 1) throw new DomainError(JOB_MESSAGES.jobClosed);
  await logJobEvent(store, who, "visit.completed", "visit", visitId, {
    propertyId: visit.propertyId,
    itemsDone,
    itemsNotDone,
    photos,
    siteSigned: data.site.signed,
    ...(data.site.signed ? {} : { siteNoSignReason: data.site.reason }),
  });
}

// --- corrections ------------------------------------------------------------------------------

/**
 * Adds a correction note to a completed job (owner or manager, from the office). The job record itself is
 * never changed.
 */
export async function addCorrection(
  store: JobStore,
  actor: Actor,
  visitId: string,
  text: string,
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const data = checked(correctionSchema, { text });
  const check = async () => {
    if (!isUuid(visitId)) throw new DomainError(JOB_MESSAGES.visitNotFound);
    const visit = await store.visit.findUnique({ where: { id: visitId }, select: WORK_SELECT });
    if (!visit) throw new DomainError(JOB_MESSAGES.visitNotFound);
    if (visit.status !== "COMPLETED") throw new DomainError(JOB_MESSAGES.notCompleted);
    requireNotAnonymised(visit);
  };
  await check();
  await lockVisits(store, [visitId]);
  await check();
  const created = await store.visitCorrection.create({
    data: { visitId, text: data.text, createdById: actor.id },
    select: { id: true },
  });
  await logJobEvent(store, actor, "visit.correction_added", "visit", visitId, {
    correctionId: created.id,
  });
  return created;
}
