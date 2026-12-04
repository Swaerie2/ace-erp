// Teams and their members. Owner and manager only. Both are archived, never deleted.

import type { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { changedFields } from "../customers/store";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString, todaySA } from "../quotes/reference";
import { memberSchema, teamSchema, type MemberInput, type TeamInput } from "./schemas";
import { JOB_MESSAGES, lockTeam, logJobEvent, type JobStore } from "./store";

/** Checks the values again, whoever built them. */
function checked<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  return parsed.data;
}

/** A hand-over that can still be used. */
const openSession = (now: Date) =>
  ({ endedAt: null, expiresAt: { gt: now } }) satisfies Prisma.FieldSessionWhereInput;

async function findTeam(store: Pick<JobStore, "team">, id: string) {
  const team = await store.team.findUnique({
    where: { id },
    select: { id: true, name: true, archivedAt: true },
  });
  if (!team) throw new DomainError(JOB_MESSAGES.teamNotFound);
  return team;
}

/** The team, if it may still be changed. */
async function findOpenTeam(store: Pick<JobStore, "team">, id: string) {
  const team = await findTeam(store, id);
  if (team.archivedAt) throw new DomainError(JOB_MESSAGES.teamArchived);
  return team;
}

async function findMember(store: Pick<JobStore, "teamMember">, id: string) {
  const member = await store.teamMember.findUnique({
    where: { id },
    select: { id: true, teamId: true, name: true, staffUserId: true, archivedAt: true },
  });
  if (!member) throw new DomainError(JOB_MESSAGES.memberNotFound);
  return member;
}

/** Teams by name, each with its members by name. Archived teams and members only when asked for. */
export async function listTeams(
  store: Pick<JobStore, "team">,
  actor: Actor,
  opts: { includeArchived?: boolean } = {},
) {
  assertRole(actor, MANAGEMENT);
  const wanted = opts.includeArchived ? {} : { archivedAt: null };
  const byName = [{ name: "asc" as const }, { createdAt: "asc" as const }, { id: "asc" as const }];
  return store.team.findMany({
    where: wanted,
    orderBy: byName,
    select: {
      id: true,
      name: true,
      archivedAt: true,
      members: {
        where: wanted,
        orderBy: byName,
        select: { id: true, name: true, staffUserId: true, archivedAt: true },
      },
    },
  });
}

export type TeamListItem = Awaited<ReturnType<typeof listTeams>>[number];

/** Makes a team (`id` null) or renames one. */
export async function saveTeam(
  store: JobStore,
  actor: Actor,
  id: string | null,
  input: TeamInput,
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const data = checked(teamSchema, input);
  if (id === null) {
    const created = await store.team.create({ data, select: { id: true } });
    await logJobEvent(store, actor, "team.created", "team", created.id);
    return created;
  }
  const changes = async () => changedFields(await findOpenTeam(store, id), data);
  // A save that changes nothing writes nothing.
  if ((await changes()).length === 0) return { id };
  await lockTeam(store, id);
  const changed = await changes();
  if (changed.length === 0) return { id };
  await store.team.update({ where: { id }, data, select: { id: true } });
  await logJobEvent(store, actor, "team.updated", "team", id, { changed });
  return { id };
}

/** True while the team still has work: a running round, an unfinished visit from today on, or a hand-over. */
async function hasWork(store: JobStore, teamId: string, now: Date): Promise<boolean> {
  if ((await store.round.count({ where: { teamId, endedAt: null } })) > 0) return true;
  const visits = await store.visit.count({
    where: {
      teamId,
      status: { in: ["PLANNED", "IN_PROGRESS"] },
      date: { gte: fromDateString(todaySA(now)) },
    },
  });
  if (visits > 0) return true;
  return (await store.fieldSession.count({ where: { teamId, ...openSession(now) } })) > 0;
}

export async function archiveTeam(
  store: JobStore,
  actor: Actor,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  /** False when it is archived already; throws while it has work. */
  const needsArchiving = async () => {
    if ((await findTeam(store, id)).archivedAt) return false;
    if (await hasWork(store, id, now)) throw new DomainError(JOB_MESSAGES.teamInUse);
    return true;
  };
  // A refused or repeated request takes no lock. The same questions are asked again under it.
  if (!(await needsArchiving())) return;
  await lockTeam(store, id);
  if (!(await needsArchiving())) return;
  await store.team.update({ where: { id }, data: { archivedAt: now }, select: { id: true } });
  await logJobEvent(store, actor, "team.archived", "team", id);
}

async function requireActiveStaff(store: Pick<JobStore, "staffUser">, id: string): Promise<void> {
  const staff = await store.staffUser.findUnique({ where: { id }, select: { active: true } });
  if (!staff?.active) throw new DomainError(JOB_MESSAGES.staffUnavailable);
}

/**
 * Adds a member to a team (`memberId` null) or changes one. A staff account must exist and be active when it
 * is linked; one switched off later does not block other changes to the member.
 */
export async function saveMember(
  store: JobStore,
  actor: Actor,
  teamId: string,
  memberId: string | null,
  input: MemberInput,
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const data = checked(memberSchema, input);
  /** Checks everything and names what would change (every field, for a new member). */
  const changes = async () => {
    await findOpenTeam(store, teamId);
    let changed = Object.keys(data);
    if (memberId !== null) {
      const member = await findMember(store, memberId);
      if (member.teamId !== teamId) throw new DomainError(JOB_MESSAGES.memberNotFound);
      if (member.archivedAt) throw new DomainError(JOB_MESSAGES.memberArchived);
      changed = changedFields(member, data);
    }
    if (data.staffUserId && changed.includes("staffUserId")) {
      await requireActiveStaff(store, data.staffUserId);
    }
    return changed;
  };
  const first = await changes();
  if (memberId !== null && first.length === 0) return { id: memberId };
  await lockTeam(store, teamId);
  const changed = await changes();
  if (memberId === null) {
    const created = await store.teamMember.create({
      data: { teamId, ...data },
      select: { id: true },
    });
    await logJobEvent(store, actor, "team.member_added", "team", teamId, { memberId: created.id });
    return created;
  }
  if (changed.length === 0) return { id: memberId };
  await store.teamMember.update({ where: { id: memberId }, data, select: { id: true } });
  await logJobEvent(store, actor, "team.member_updated", "team", teamId, { memberId, changed });
  return { id: memberId };
}

/** Archives a member and ends any phone still handed over to them. */
export async function archiveMember(
  store: JobStore,
  actor: Actor,
  memberId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const first = await findMember(store, memberId);
  if (first.archivedAt) return;
  await lockTeam(store, first.teamId);
  if ((await findMember(store, memberId)).archivedAt) return;
  await store.teamMember.update({
    where: { id: memberId },
    data: { archivedAt: now },
    select: { id: true },
  });
  const ended = await store.fieldSession.updateMany({
    where: { memberId, ...openSession(now) },
    data: { endedAt: now },
  });
  await logJobEvent(store, actor, "team.member_archived", "team", first.teamId, {
    memberId,
    fieldSessionsEnded: ended.count,
  });
}

/** The staff accounts a member can be linked to. Ids and names only. */
export async function listLinkableStaff(
  store: Pick<JobStore, "staffUser">,
  actor: Actor,
): Promise<{ id: string; name: string }[]> {
  assertRole(actor, MANAGEMENT);
  return store.staffUser.findMany({
    where: { active: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
}
