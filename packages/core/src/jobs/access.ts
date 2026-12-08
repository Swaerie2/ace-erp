// Who may see and change a job (a visit). Internal: sibling modules import `requireVisitAccess` from here;
// it is never exported from a barrel. Only the `JobActor` type is offered to the app.

import { z } from "zod";
import { DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { toDateString, todaySA } from "../quotes/reference";
import type { VisitStatusValue } from "./labels";
import { JOB_MESSAGES, type JobStore } from "./store";

/**
 * Who is working on a job: a signed-in staff member (owner, manager or crew), or a phone handed over to a team
 * member (a field session; the app builds this only from `resolveFieldSession`). `name` and `memberName` are
 * for the screens and the team sign-off; they never go into the audit trail.
 */
export type JobActor =
  | { kind: "staff"; actor: Actor; name: string }
  | {
      kind: "field";
      sessionId: string;
      teamId: string;
      memberId: string;
      memberName: string;
      /** The South African day the hand-over is for, "YYYY-MM-DD". */
      date: string;
      ip?: string;
      userAgent?: string;
    };

/** "read": look at a job. "write": change it (arrive, photos, work list, sign-offs, complete). */
export type VisitAccessMode = "read" | "write";

/** The visit a job actor may work on, as `requireVisitAccess` found it. */
export type AccessibleVisit = {
  id: string;
  teamId: string;
  propertyId: string;
  /** "YYYY-MM-DD". */
  date: string;
  status: VisitStatusValue;
};

const isUuid = (value: string) => z.uuid().safeParse(value).success;

const notFound = () => new DomainError(JOB_MESSAGES.jobNotFound);

/** A field session that can still be used, as stored. */
export type LiveFieldSession = {
  id: string;
  teamId: string;
  memberId: string;
  memberName: string;
  date: string;
};

/**
 * The field session as the database holds it now, or null unless it can still be used at `now`: not ended,
 * not expired (exactly at `expiresAt` it has expired), for today in South Africa, and its member and team are
 * both unarchived and still belong together. No access check (the caller is the check), so not in a barrel.
 */
export async function readLiveFieldSession(
  store: Pick<JobStore, "fieldSession">,
  where: { id: string } | { tokenHash: string },
  now: Date,
): Promise<LiveFieldSession | null> {
  if ("id" in where && !isUuid(where.id)) return null;
  const session = await store.fieldSession.findUnique({
    where,
    select: {
      id: true,
      teamId: true,
      memberId: true,
      date: true,
      expiresAt: true,
      endedAt: true,
      team: { select: { archivedAt: true } },
      member: { select: { teamId: true, name: true, archivedAt: true } },
    },
  });
  if (!session) return null;
  if (session.endedAt !== null) return null;
  if (now.getTime() >= session.expiresAt.getTime()) return null;
  const date = toDateString(session.date);
  if (date !== todaySA(now)) return null;
  if (session.team.archivedAt !== null || session.member.archivedAt !== null) return null;
  if (session.member.teamId !== session.teamId) return null;
  return {
    id: session.id,
    teamId: session.teamId,
    memberId: session.memberId,
    memberName: session.member.name,
    date,
  };
}

/**
 * Throws unless the job actor may read or change this visit at `now`; returns the visit.
 *
 * - Owner and manager: read a visit of any day; change one dated today or earlier (a later one is refused
 *   with `JOB_MESSAGES.jobLaterDay`).
 * - Crew (both modes): only a visit dated today whose team is unarchived and has an unarchived member linked
 *   to their staff account.
 * - Handed-over phone (both modes): the session is read again from the database (not ended, not expired, its
 *   member and team unarchived), and the visit's team and date must equal the session's and today. What the
 *   caller's `JobActor` claims about team, member and day must match that row too.
 *
 * Every refusal for crew and a handed-over phone (and a visit that does not exist, for anyone) is the same
 * `JOB_MESSAGES.jobNotFound`, so the answer never tells which check failed. Days are South African.
 * Run it in the same transaction as the change it guards.
 */
export async function requireVisitAccess(
  store: Pick<JobStore, "visit" | "teamMember" | "fieldSession">,
  who: JobActor,
  visitId: string,
  opts: { mode: VisitAccessMode; now?: Date },
): Promise<AccessibleVisit> {
  const now = opts.now ?? new Date();
  const today = todaySA(now);
  if (!isUuid(visitId)) throw notFound();
  const found = await store.visit.findUnique({
    where: { id: visitId },
    select: {
      id: true,
      teamId: true,
      propertyId: true,
      date: true,
      status: true,
      team: { select: { archivedAt: true } },
    },
  });
  if (!found) throw notFound();
  const visit: AccessibleVisit = {
    id: found.id,
    teamId: found.teamId,
    propertyId: found.propertyId,
    date: toDateString(found.date),
    status: found.status,
  };

  if (who.kind === "staff" && MANAGEMENT.includes(who.actor.role)) {
    if (opts.mode === "write" && visit.date > today) {
      throw new DomainError(JOB_MESSAGES.jobLaterDay);
    }
    return visit;
  }

  // Crew and handed-over phones: today only, their own team only, and the same answer for every refusal.
  if (visit.date !== today || found.team.archivedAt !== null) throw notFound();

  if (who.kind === "staff") {
    if (who.actor.role !== "CREW") throw notFound();
    const linked = await store.teamMember.count({
      where: { teamId: visit.teamId, staffUserId: who.actor.id, archivedAt: null },
    });
    if (linked === 0) throw notFound();
    return visit;
  }

  const session = await readLiveFieldSession(store, { id: who.sessionId }, now);
  if (
    !session ||
    session.teamId !== who.teamId ||
    session.memberId !== who.memberId ||
    session.date !== who.date ||
    session.teamId !== visit.teamId ||
    session.date !== visit.date
  ) {
    throw notFound();
  }
  return visit;
}

/**
 * Checks access again once the visit lock is taken, for a change that `requireVisitAccess` (mode "write")
 * approved before the lock. Meanwhile the office may have moved the visit to another team or day, or ended
 * the hand-over: the visit, the session and the crew link are read again by the same rules, and for crew and
 * a handed-over phone the visit must still be on the team and the day the first check approved. Owner and
 * manager may still change a visit moved to another team or to another day up to today. Every refusal for
 * crew and a phone is the same `JOB_MESSAGES.jobNotFound`. Takes no lock (call it right after `lockVisits`,
 * with the same `now` as the first check). No access check of its own beyond this, so not in a barrel.
 */
export async function recheckVisitAccess(
  store: Pick<JobStore, "visit" | "teamMember" | "fieldSession">,
  who: JobActor,
  approved: AccessibleVisit,
  opts: { now: Date },
): Promise<AccessibleVisit> {
  const visit = await requireVisitAccess(store, who, approved.id, { mode: "write", now: opts.now });
  const management = who.kind === "staff" && MANAGEMENT.includes(who.actor.role);
  if (!management && (visit.teamId !== approved.teamId || visit.date !== approved.date)) {
    throw notFound();
  }
  return visit;
}
