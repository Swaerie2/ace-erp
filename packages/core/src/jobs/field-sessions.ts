// Hand-overs: a phone given to a team member in a locked field mode for the rest of the South African day.
// The token is random and shown once (for the cookie); only its SHA-256 hash is stored. It is never logged,
// audited or put in an error message.

import { createHash } from "node:crypto";
import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { fromDateString, toDateString, todaySA } from "../quotes/reference";
import { generateLinkToken, isLinkTokenShape } from "../quotes/token";
import { readLiveFieldSession, type JobActor } from "./access";
import { nextMidnightSA } from "./schedule";
import { JOB_MESSAGES, lockTeam, logJobEvent, type JobStore } from "./store";

/** The stored form of a hand-over token: SHA-256 as hex. */
export function hashFieldSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

/** A hand-over that can still be used at `now` (exactly at `expiresAt` it has expired). */
const openAt = (now: Date) => ({ endedAt: null, expiresAt: { gt: now } });

/** Throws the plain sentence unless the team and member exist, are unarchived and belong together. */
async function checkTeamAndMember(store: JobStore, teamId: string, memberId: string) {
  const team = isUuid(teamId)
    ? await store.team.findUnique({ where: { id: teamId }, select: { archivedAt: true } })
    : null;
  if (!team) throw new DomainError(JOB_MESSAGES.teamNotFound);
  if (team.archivedAt) throw new DomainError(JOB_MESSAGES.teamArchived);
  const member = isUuid(memberId)
    ? await store.teamMember.findUnique({
        where: { id: memberId },
        select: { teamId: true, archivedAt: true },
      })
    : null;
  if (!member || member.teamId !== teamId) throw new DomainError(JOB_MESSAGES.memberNotFound);
  if (member.archivedAt) throw new DomainError(JOB_MESSAGES.memberArchived);
}

/**
 * Hands a phone over to a team member until the next South African midnight. Owner and manager only. Returns
 * the token once, for the cookie; only its hash is kept. Takes the team lock and checks again under it, so it
 * cannot race `archiveTeam` or `archiveMember`. Run it inside a transaction.
 */
export async function startFieldSession(
  store: JobStore,
  actor: Actor,
  input: { teamId: string; memberId: string },
  now: Date = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  assertRole(actor, MANAGEMENT);
  const { teamId, memberId } = input;
  await checkTeamAndMember(store, teamId, memberId);
  await lockTeam(store, teamId);
  await checkTeamAndMember(store, teamId, memberId);
  const token = generateLinkToken();
  const expiresAt = nextMidnightSA(now);
  const session = await store.fieldSession.create({
    data: {
      tokenHash: hashFieldSessionToken(token),
      teamId,
      memberId,
      date: fromDateString(todaySA(now)),
      createdById: actor.id,
      createdAt: now,
      expiresAt,
    },
    select: { id: true },
  });
  await logJobEvent(store, actor, "field.started", "field_session", session.id, {
    teamId,
    memberId,
  });
  return { token, expiresAt };
}

/**
 * The field actor for a hand-over token, or null. The token is the authority: no staff sign-in is needed.
 * Every way it can fail (no token, wrong shape, never issued, ended, expired, another day, an archived member
 * or team) gives the same null, and it never throws over the token. Writes nothing.
 */
export async function resolveFieldSession(
  store: Pick<JobStore, "fieldSession">,
  token: string | null | undefined,
  now: Date = new Date(),
): Promise<Extract<JobActor, { kind: "field" }> | null> {
  if (typeof token !== "string" || !isLinkTokenShape(token)) return null;
  const session = await readLiveFieldSession(
    store,
    { tokenHash: hashFieldSessionToken(token) },
    now,
  );
  if (!session) return null;
  return {
    kind: "field",
    sessionId: session.id,
    teamId: session.teamId,
    memberId: session.memberId,
    memberName: session.memberName,
    date: session.date,
  };
}

/** Ends one open hand-over, if it is still open; ending one that is over writes nothing. */
async function endOpen(store: JobStore, actor: Actor, id: string, now: Date): Promise<void> {
  const { count } = await store.fieldSession.updateMany({
    where: { id, ...openAt(now) },
    data: { endedAt: now },
  });
  if (count !== 1) return;
  const ended = await store.fieldSession.findUniqueOrThrow({
    where: { id },
    select: { teamId: true, memberId: true },
  });
  await logJobEvent(store, actor, "field.ended", "field_session", id, {
    teamId: ended.teamId,
    memberId: ended.memberId,
  });
}

/**
 * Ends a hand-over from the office. Owner and manager only. One that has already ended or expired is left
 * alone and nothing is written; one that does not exist is refused.
 */
export async function endFieldSession(
  store: JobStore,
  actor: Actor,
  sessionId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const exists =
    isUuid(sessionId) &&
    (await store.fieldSession.findUnique({ where: { id: sessionId }, select: { id: true } }));
  if (!exists) throw new DomainError(JOB_MESSAGES.fieldSessionNotFound);
  await endOpen(store, actor, sessionId, now);
}

/**
 * Ends the hand-over behind a phone's token, when a manager signs in on that phone to leave field mode. Owner
 * and manager only. A token that matches no open hand-over is quietly ignored (nothing to end).
 */
export async function endFieldSessionByToken(
  store: JobStore,
  actor: Actor,
  token: string | null | undefined,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  if (typeof token !== "string" || !isLinkTokenShape(token)) return;
  const session = await store.fieldSession.findUnique({
    where: { tokenHash: hashFieldSessionToken(token) },
    select: { id: true },
  });
  if (session) await endOpen(store, actor, session.id, now);
}

export type OpenFieldSession = {
  id: string;
  teamId: string;
  teamName: string;
  memberId: string;
  memberName: string;
  /** "YYYY-MM-DD". */
  date: string;
  createdAt: Date;
  expiresAt: Date;
};

/** The hand-overs still open at `now`, oldest first. Owner and manager only. Never the token or its hash. */
export async function listOpenFieldSessions(
  store: Pick<JobStore, "fieldSession">,
  actor: Actor,
  now: Date = new Date(),
): Promise<OpenFieldSession[]> {
  assertRole(actor, MANAGEMENT);
  const rows = await store.fieldSession.findMany({
    where: openAt(now),
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      teamId: true,
      memberId: true,
      date: true,
      createdAt: true,
      expiresAt: true,
      team: { select: { name: true } },
      member: { select: { name: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    teamId: row.teamId,
    teamName: row.team.name,
    memberId: row.memberId,
    memberName: row.member.name,
    date: toDateString(row.date),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  }));
}
