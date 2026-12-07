import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { auditFor } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  endFieldSession,
  endFieldSessionByToken,
  listOpenFieldSessions,
  resolveFieldSession,
  startFieldSession,
} from "./field-sessions";
import { JOB_MESSAGES } from "./store";
import { archiveTeam } from "./teams";
import {
  crew,
  makeFieldSession,
  makeMember,
  makeTeam,
  manager,
  owner,
  UNTOUCHED,
} from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
/** The midnight that ends that day in South Africa. */
const MIDNIGHT = new Date("2099-06-15T22:00:00.000Z");
const JUST_BEFORE = new Date(MIDNIGHT.getTime() - 1);
const LATER = new Date("2099-06-15T12:00:00.000Z");

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

async function setUp(tx: Tx) {
  const teamId = await makeTeam(tx);
  const memberId = await makeMember(tx, teamId, { name: "ZZ E2E Sipho" });
  return { teamId, memberId };
}

/** Every audit line written in this transaction that mentions the value anywhere. */
async function auditLinesMentioning(tx: Tx, value: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: bigint }[]>`
    select count(*) as n from audit_log a where a::text like ${`%${value}%`}`;
  return Number(rows[0]?.n ?? 0);
}

describe.skipIf(!dbTestsEnabled)("starting a hand-over", () => {
  it("stores only the token's hash, ends at the next South African midnight and audits ids only", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const started = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      expect(started.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(started.expiresAt).toEqual(MIDNIGHT);

      const rows = await tx.fieldSession.findMany({ where: { teamId } });
      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row).toMatchObject({
        tokenHash: sha256(started.token),
        teamId,
        memberId,
        date: new Date("2099-06-15T00:00:00.000Z"),
        createdById: manager.id,
        createdAt: NOW,
        expiresAt: MIDNIGHT,
        endedAt: null,
      });
      expect(JSON.stringify(row)).not.toContain(started.token);

      expect(await auditFor(tx, "field_session", row.id)).toEqual([
        { action: "field.started", after: { teamId, memberId }, actorId: manager.id },
      ]);
      expect(await auditLinesMentioning(tx, started.token)).toBe(0);
      expect(await auditLinesMentioning(tx, row.tokenHash)).toBe(0);
      expect(await auditLinesMentioning(tx, "ZZ E2E Sipho")).toBe(0);
    });
  });

  it("gives a new token each time", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const a = await startFieldSession(tx, owner, { teamId, memberId }, NOW);
      const b = await startFieldSession(tx, owner, { teamId, memberId }, NOW);
      expect(a.token).not.toBe(b.token);
    });
  });

  it("takes the team lock, so archiving the team then waits and refuses", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
      expect(team.updatedAt).not.toEqual(UNTOUCHED);
      await expect(archiveTeam(tx, manager, teamId, LATER)).rejects.toThrow(JOB_MESSAGES.teamInUse);
    });
  });

  it("is refused to the crew, and for an unknown, archived or mismatched team or member, writing nothing", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const otherTeam = await makeTeam(tx);
      const otherMember = await makeMember(tx, otherTeam);
      const archivedTeam = await makeTeam(tx, { archived: true });
      const memberOfArchived = await makeMember(tx, archivedTeam);
      const archivedMember = await makeMember(tx, teamId, { archived: true });

      await expect(startFieldSession(tx, crew, { teamId, memberId }, NOW)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      const refusals: [{ teamId: string; memberId: string }, string][] = [
        [{ teamId: randomUUID(), memberId }, JOB_MESSAGES.teamNotFound],
        [{ teamId: "not-a-team", memberId }, JOB_MESSAGES.teamNotFound],
        [{ teamId: archivedTeam, memberId: memberOfArchived }, JOB_MESSAGES.teamArchived],
        [{ teamId, memberId: randomUUID() }, JOB_MESSAGES.memberNotFound],
        [{ teamId, memberId: "not-a-member" }, JOB_MESSAGES.memberNotFound],
        [{ teamId, memberId: otherMember }, JOB_MESSAGES.memberNotFound],
        [{ teamId, memberId: archivedMember }, JOB_MESSAGES.memberArchived],
      ];
      for (const [input, message] of refusals) {
        await expect(startFieldSession(tx, manager, input, NOW)).rejects.toThrow(message);
      }
      expect(
        await tx.fieldSession.count({ where: { teamId: { in: [teamId, archivedTeam] } } }),
      ).toBe(0);
      expect((await tx.team.findUniqueOrThrow({ where: { id: teamId } })).updatedAt).toEqual(
        UNTOUCHED,
      );
    });
  });
});

describe.skipIf(!dbTestsEnabled)("resolving a hand-over token", () => {
  it("gives the field actor while the hand-over is open, up to one millisecond before midnight", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const { token } = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const row = await tx.fieldSession.findFirstOrThrow({ where: { teamId } });
      const expected = {
        kind: "field",
        sessionId: row.id,
        teamId,
        memberId,
        memberName: "ZZ E2E Sipho",
        date: "2099-06-15",
      };
      expect(await resolveFieldSession(tx, token, NOW)).toEqual(expected);
      expect(await resolveFieldSession(tx, token, JUST_BEFORE)).toEqual(expected);
    });
  });

  it("gives null exactly at midnight and after", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const { token } = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      expect(await resolveFieldSession(tx, token, MIDNIGHT)).toBeNull();
      expect(await resolveFieldSession(tx, token, new Date(MIDNIGHT.getTime() + 1))).toBeNull();
    });
  });

  it("gives null exactly at the stored end time, read from the row, on any hour", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const { token } = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      // Moved earlier by hand, so the day has not changed when it ends.
      await tx.fieldSession.updateMany({ where: { teamId }, data: { expiresAt: LATER } });
      expect(await resolveFieldSession(tx, token, new Date(LATER.getTime() - 1))).not.toBeNull();
      expect(await resolveFieldSession(tx, token, LATER)).toBeNull();
    });
  });

  it("gives null, without throwing, for a token of the wrong shape or one never issued", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const { token } = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const wrong: (string | null | undefined)[] = [
        null,
        undefined,
        "",
        "abc",
        `${token}x`,
        token.slice(1),
        `${token.slice(1)}!`,
        `${token.slice(1)}=`,
        " ".repeat(43),
        sha256(token),
        "A".repeat(43),
      ];
      for (const value of wrong) expect(await resolveFieldSession(tx, value, NOW)).toBeNull();
    });
  });

  it("gives null once ended, or once the member or team is archived", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const ended = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const session = await tx.fieldSession.findFirstOrThrow({ where: { teamId } });
      await endFieldSession(tx, manager, session.id, NOW);
      expect(await resolveFieldSession(tx, ended.token, NOW)).toBeNull();

      const open = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      await tx.teamMember.update({ where: { id: memberId }, data: { archivedAt: NOW } });
      expect(await resolveFieldSession(tx, open.token, NOW)).toBeNull();
      await tx.teamMember.update({ where: { id: memberId }, data: { archivedAt: null } });
      expect(await resolveFieldSession(tx, open.token, NOW)).not.toBeNull();
      await tx.team.update({ where: { id: teamId }, data: { archivedAt: NOW } });
      expect(await resolveFieldSession(tx, open.token, NOW)).toBeNull();
    });
  });

  it("writes nothing", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const { token } = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const before = await tx.fieldSession.findFirstOrThrow({ where: { teamId } });
      const lines = await tx.auditLog.count();
      await resolveFieldSession(tx, token, NOW);
      await resolveFieldSession(tx, "abc", NOW);
      expect(await tx.fieldSession.findFirstOrThrow({ where: { teamId } })).toEqual(before);
      expect(await tx.auditLog.count()).toBe(lines);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("ending a hand-over", () => {
  it("is done by the owner or a manager, once, with ids only in the audit trail", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const { id } = await tx.fieldSession.findFirstOrThrow({ where: { teamId } });

      await endFieldSession(tx, owner, id, LATER);
      expect((await tx.fieldSession.findUniqueOrThrow({ where: { id } })).endedAt).toEqual(LATER);
      await endFieldSession(tx, manager, id, JUST_BEFORE);
      expect((await tx.fieldSession.findUniqueOrThrow({ where: { id } })).endedAt).toEqual(LATER);

      const lines = await auditFor(tx, "field_session", id);
      expect(lines.map((l) => l.action)).toEqual(["field.started", "field.ended"]);
      expect(lines[1]).toEqual({
        action: "field.ended",
        after: { teamId, memberId },
        actorId: owner.id,
      });
    });
  });

  it("writes nothing for one that has already expired", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const id = await makeFieldSession(tx, { teamId, memberId, expiresAt: MIDNIGHT });
      await endFieldSession(tx, manager, id, MIDNIGHT);
      expect((await tx.fieldSession.findUniqueOrThrow({ where: { id } })).endedAt).toBeNull();
      expect(await auditFor(tx, "field_session", id)).toHaveLength(0);
    });
  });

  it("is refused to the crew and for a hand-over that does not exist", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const id = await makeFieldSession(tx, { teamId, memberId, expiresAt: MIDNIGHT });
      await expect(endFieldSession(tx, crew, id, NOW)).rejects.toBeInstanceOf(ForbiddenError);
      for (const missing of [randomUUID(), "not-a-session"]) {
        await expect(endFieldSession(tx, manager, missing, NOW)).rejects.toThrow(
          JOB_MESSAGES.fieldSessionNotFound,
        );
      }
      expect((await tx.fieldSession.findUniqueOrThrow({ where: { id } })).endedAt).toBeNull();
    });
  });

  it("by token ends that hand-over once, and quietly ignores a token that matches nothing", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const { token } = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const other = await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const { id } = await tx.fieldSession.findUniqueOrThrow({
        where: { tokenHash: sha256(token) },
      });

      await expect(endFieldSessionByToken(tx, crew, token, NOW)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      for (const value of [null, undefined, "", "abc", `${token}x`, "A".repeat(43)]) {
        await endFieldSessionByToken(tx, manager, value, NOW);
      }
      expect(await tx.fieldSession.count({ where: { teamId, endedAt: { not: null } } })).toBe(0);

      await endFieldSessionByToken(tx, manager, token, LATER);
      await endFieldSessionByToken(tx, manager, token, LATER);
      expect((await tx.fieldSession.findUniqueOrThrow({ where: { id } })).endedAt).toEqual(LATER);
      expect(await resolveFieldSession(tx, token, LATER)).toBeNull();
      expect(await resolveFieldSession(tx, other.token, LATER)).not.toBeNull();
      const lines = await auditFor(tx, "field_session", id);
      expect(lines.map((l) => l.action)).toEqual(["field.started", "field.ended"]);
      expect(await auditLinesMentioning(tx, token)).toBe(0);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("the open hand-overs", () => {
  it("are listed for the owner and managers, without ended, expired or token details", async () => {
    await withRollback(async (tx) => {
      const { teamId, memberId } = await setUp(tx);
      const team = await tx.team.findUniqueOrThrow({ where: { id: teamId } });
      await startFieldSession(tx, manager, { teamId, memberId }, NOW);
      const open = await tx.fieldSession.findFirstOrThrow({ where: { teamId } });
      const ended = await makeFieldSession(tx, {
        teamId,
        memberId,
        expiresAt: MIDNIGHT,
        endedAt: NOW,
      });
      const expired = await makeFieldSession(tx, { teamId, memberId, expiresAt: NOW });

      const mine = (await listOpenFieldSessions(tx, manager, NOW)).filter(
        (s) => s.teamId === teamId,
      );
      expect(mine).toEqual([
        {
          id: open.id,
          teamId,
          teamName: team.name,
          memberId,
          memberName: "ZZ E2E Sipho",
          date: "2099-06-15",
          createdAt: NOW,
          expiresAt: MIDNIGHT,
        },
      ]);
      expect(JSON.stringify(mine)).not.toContain(open.tokenHash);
      expect(mine.map((s) => s.id)).not.toContain(ended);
      expect(mine.map((s) => s.id)).not.toContain(expired);
      expect(
        (await listOpenFieldSessions(tx, owner, MIDNIGHT)).filter((s) => s.teamId === teamId),
      ).toEqual([]);
      await expect(listOpenFieldSessions(tx, crew, NOW)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
