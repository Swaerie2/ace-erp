import type { z } from "zod";
import { recordAudit, staffParty, type AuditParty } from "../audit";
import { DomainError, type Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { sortedUniqueIds } from "../invoices/store";
import type { JobActor } from "./access";

/** What the job functions need. Works with the normal connection or a transaction. */
export type JobStore = Pick<
  Db,
  | "team"
  | "teamMember"
  | "propertyUnit"
  | "round"
  | "roundItem"
  | "visit"
  | "visitRound"
  | "visitItem"
  | "visitPhoto"
  | "visitUnitNote"
  | "visitSignOff"
  | "visitCorrection"
  | "fieldSession"
  | "property"
  | "customer"
  | "staffUser"
  | "quote"
  | "quoteWording"
  | "auditLog"
  | "$executeRaw"
>;

/** Checks the values again, whoever built them. */
export function checked<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  return parsed.data;
}

/** Messages the app compares against (to choose a fixed notice code) as well as shows. */
export const JOB_MESSAGES = {
  teamNotFound: "That team could not be found.",
  teamArchived: "That team is archived.",
  teamInUse: "Move its rounds and visits to another team first.",
  memberNotFound: "That team member could not be found.",
  memberArchived: "That team member is archived.",
  staffUnavailable: "Choose an active staff account.",
  propertyNotFound: "That property could not be found.",
  propertyArchived: "This property is archived.",
  unitNotFound: "That unit could not be found.",
  tooManyUnits: "A property can have at most 500 units.",
  roundNotFound: "That round could not be found.",
  roundEnded: "That round has ended.",
  customerAnonymised: "This customer has been anonymised.",
  customerArchived: "This customer is archived.",
  customerPaused: "This customer is paused.",
  customerLead: "This customer is not active yet.",
  noMonthlyAgreement: "This property has no accepted monthly agreement.",
  visitNotFound: "That visit could not be found.",
  visitNotOpen:
    "Only a planned or skipped visit from today on that nobody has started can be changed.",
  dayPast: "Only a day from today on can be put in order.",
  dayChanged: "That day has just changed. Refresh the page and try again.",
  notExtraVisit: "Only an extra or rescheduled job can be cancelled.",
  cannotMarkMissed: "Only an unfinished visit from today or earlier can be marked missed.",
  cannotReschedule:
    "Only a missed visit, or a planned one from an earlier day, can be rescheduled.",
  alreadyRescheduled: "That visit has already been rescheduled.",
  quoteNotOnceOff: "Choose an accepted quote for this property that has once-off work.",
  /** The one refusal a crew account or a handed-over phone ever gets for a job, whatever check failed. */
  jobNotFound: "That job could not be found.",
  jobLaterDay: "A job on a later day cannot be changed yet.",
  fieldSessionNotFound: "That hand-over could not be found.",
  chooseTeam: "Choose a team.",
  jobNotArrived: "Press Arrived before working on this job.",
  finishEarlierJob: "Finish the job before this one.",
  jobCompleted: "This job has been completed and can no longer be changed.",
  jobClosed: "This job can no longer be changed.",
  itemNotFound: "That line of work could not be found.",
  noUnits: "This property has no units.",
  notCompleted: "Only a completed job can have a correction.",
} as const;

/**
 * Who a job audit line is about: a staff member (plainly, or as a job actor), or a phone handed over to a
 * team (a field session, which has no staff sign-in). Any `JobActor` fits.
 */
export type JobAuditActor = Actor | { kind: "staff"; actor: Actor } | JobActor;

function auditParty(who: JobAuditActor): AuditParty {
  if (!("kind" in who)) return staffParty(who);
  if (who.kind === "staff") return staffParty(who.actor);
  return {
    actorType: "SYSTEM",
    actorId: who.sessionId,
    ip: who.ip ?? null,
    userAgent: who.userAgent ?? null,
  };
}

/**
 * Writes an audit line for a job action. `after` holds fixed words, ids and counts only. A staff member is
 * written as themselves (never their name). A handed-over phone is written as the system with the session id,
 * and the member's id is added to `after` as `fieldMemberId` (never the member's name).
 */
export async function logJobEvent(
  store: Pick<Db, "auditLog">,
  who: JobAuditActor,
  action: string,
  entityType: string,
  entityId: string,
  after?: Prisma.InputJsonObject,
): Promise<void> {
  const party = auditParty(who);
  const written =
    "kind" in who && who.kind === "field" ? { ...after, fieldMemberId: who.memberId } : after;
  await recordAudit(store, {
    actorType: party.actorType,
    ...(party.actorId ? { actorId: party.actorId } : {}),
    action,
    entityType,
    entityId,
    ...(written !== undefined ? { after: written } : {}),
    ...(party.ip ? { ip: party.ip } : {}),
    ...(party.userAgent ? { userAgent: party.userAgent } : {}),
  });
}

/**
 * Locks several properties for job work until the transaction ends (so call it inside one), smaller id first.
 * These are advisory locks: they only hold back others who ask for them too, and leave the rows alone.
 *
 * Lock order inside jobs: customer locks (when needed), then these, then team rows (`lockTeam`, smaller id
 * first), then rounds by id, then visits by id, then photos, then photo storage keys (`lockPhotoKeys`). Anything that gives a team a round, a visit or a
 * hand-over (field session) takes `lockTeam` and then reads the team again to check it is not archived: the
 * foreign key alone does not make that insert wait for `archiveTeam`.
 */
export async function lockProperties(
  store: Pick<Db, "$executeRaw">,
  ids: readonly string[],
): Promise<void> {
  for (const id of sortedUniqueIds(ids)) {
    // $executeRaw, because the function returns void, which a query cannot read back.
    await store.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${id}, 6))`;
  }
}

/**
 * Locks one team row until the transaction ends, by touching it, so that archiving a team and giving it
 * something new take turns. Read the team again afterwards.
 */
export async function lockTeam(store: Pick<Db, "team">, id: string): Promise<void> {
  const { count } = await store.team.updateMany({ where: { id }, data: { updatedAt: new Date() } });
  if (count !== 1) throw new DomainError(JOB_MESSAGES.teamNotFound);
}

/** Locks several team rows, smaller id first (see `lockTeam`; the lock order is described at `lockProperties`). */
export async function lockTeams(store: Pick<Db, "team">, ids: readonly string[]): Promise<void> {
  for (const id of sortedUniqueIds(ids)) await lockTeam(store, id);
}

/**
 * Locks visit rows until the transaction ends, smaller id first, by touching them, so that whoever changes
 * a visit and whoever rebuilds the visits of its property take turns. A visit that is already gone is not an
 * error. Read the visits again afterwards.
 */
export async function lockVisits(store: Pick<Db, "visit">, ids: readonly string[]): Promise<void> {
  for (const id of sortedUniqueIds(ids)) {
    await store.visit.updateMany({ where: { id }, data: { updatedAt: new Date() } });
  }
}

/**
 * Locks storage keys of photo files until the transaction ends, in key order (advisory locks, like
 * `lockProperties`; they come last in the lock order). An upload that takes a key back from the deletion
 * queue and the step that deletes queued files both take it, so a file is never deleted after an upload
 * has claimed its key again.
 *
 * One statement for all the keys: the sorted array is read in its own order (a function scan of `unnest`,
 * with no sort or join that could reorder it), so the locks are taken one after another in key order, as
 * separate calls would.
 */
export async function lockPhotoKeys(
  store: Pick<Db, "$executeRaw">,
  keys: readonly string[],
): Promise<void> {
  const sorted = [...new Set(keys)].sort();
  if (sorted.length === 0) return;
  await store.$executeRaw`
    select count(pg_advisory_xact_lock(hashtextextended(k, 7)))
      from unnest(${sorted}::text[]) as k`;
}
