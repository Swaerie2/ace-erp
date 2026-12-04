import { recordAudit, staffParty, type AuditParty } from "../audit";
import { DomainError, type Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { sortedUniqueIds } from "../invoices/store";

/** What the job functions need. Works with the normal connection or a transaction. */
export type JobStore = Pick<
  Db,
  | "team"
  | "teamMember"
  | "propertyUnit"
  | "round"
  | "visit"
  | "fieldSession"
  | "property"
  | "customer"
  | "staffUser"
  | "auditLog"
  | "$executeRaw"
>;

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
} as const;

/**
 * Who a job audit line is about: a staff member (plainly, or as a job actor), or a phone handed over to a
 * team (a field session, which has no staff sign-in).
 */
export type JobAuditActor =
  | Actor
  | { kind: "staff"; actor: Actor }
  | { kind: "field"; sessionId: string; ip?: string | undefined; userAgent?: string | undefined };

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

/** Writes an audit line for a job action. `after` holds fixed words, ids and counts only. */
export async function logJobEvent(
  store: Pick<Db, "auditLog">,
  who: JobAuditActor,
  action: string,
  entityType: string,
  entityId: string,
  after?: Prisma.InputJsonValue,
): Promise<void> {
  const party = auditParty(who);
  await recordAudit(store, {
    actorType: party.actorType,
    ...(party.actorId ? { actorId: party.actorId } : {}),
    action,
    entityType,
    entityId,
    ...(after !== undefined ? { after } : {}),
    ...(party.ip ? { ip: party.ip } : {}),
    ...(party.userAgent ? { userAgent: party.userAgent } : {}),
  });
}

/**
 * Locks several properties for job work until the transaction ends (so call it inside one), smaller id first.
 * These are advisory locks: they only hold back others who ask for them too, and leave the rows alone.
 *
 * Lock order inside jobs: customer locks (when needed), then these, then rounds by id, then visits by id,
 * then photos.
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
