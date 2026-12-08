import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { auditFor } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { JOB_MESSAGES } from "./store";
import {
  archiveMember,
  archiveTeam,
  listLinkableStaff,
  listTeams,
  saveMember,
  saveTeam,
} from "./teams";
import {
  crew,
  makeFieldSession,
  makeJobProperty,
  makeMember,
  makeRound,
  makeStaff,
  makeTeam,
  makeVisit,
  manager,
  owner,
  tag,
  UNTOUCHED,
} from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
const TONIGHT = new Date("2099-06-15T22:00:00.000Z");
const EARLIER = new Date("2099-06-15T06:00:00.000Z");

const team = (tx: Tx, id: string) => tx.team.findUniqueOrThrow({ where: { id } });
const member = (tx: Tx, id: string) => tx.teamMember.findUniqueOrThrow({ where: { id } });

describe.skipIf(!dbTestsEnabled)("teams", () => {
  it("are made and renamed by the owner or a manager, with no names in the audit trail", async () => {
    await withRollback(async (tx) => {
      const name = `ZZ E2E Team ${tag()}`;
      const { id } = await saveTeam(tx, manager, null, { name: `  ${name}  ` });
      expect((await team(tx, id)).name).toBe(name);

      await saveTeam(tx, owner, id, { name: `${name} renamed` });
      expect((await team(tx, id)).name).toBe(`${name} renamed`);

      const lines = await auditFor(tx, "team", id);
      expect(lines).toHaveLength(2);
      expect(lines).toContainEqual({ action: "team.created", after: null, actorId: manager.id });
      expect(lines).toContainEqual({
        action: "team.updated",
        after: { changed: ["name"] },
        actorId: owner.id,
      });
      expect(JSON.stringify(lines)).not.toContain("ZZ E2E");
    });
  });

  it("write nothing when a save changes nothing", async () => {
    await withRollback(async (tx) => {
      const id = await makeTeam(tx, { name: "ZZ E2E Same" });
      expect(await saveTeam(tx, manager, id, { name: "ZZ E2E Same " })).toEqual({ id });
      expect((await team(tx, id)).updatedAt).toEqual(UNTOUCHED);
      expect(await auditFor(tx, "team", id)).toHaveLength(0);
    });
  });

  it("refuse a bad name and an unknown or archived team", async () => {
    await withRollback(async (tx) => {
      const id = await makeTeam(tx, { name: "ZZ E2E Keep" });
      await expect(saveTeam(tx, manager, id, { name: "  " })).rejects.toThrow("Enter a team name.");
      await expect(saveTeam(tx, manager, null, { name: "x".repeat(81) })).rejects.toBeInstanceOf(
        DomainError,
      );
      await expect(saveTeam(tx, manager, randomUUID(), { name: "ZZ E2E" })).rejects.toThrow(
        JOB_MESSAGES.teamNotFound,
      );
      await expect(archiveTeam(tx, manager, randomUUID(), NOW)).rejects.toThrow(
        JOB_MESSAGES.teamNotFound,
      );
      const gone = await makeTeam(tx, { archived: true });
      await expect(saveTeam(tx, manager, gone, { name: "ZZ E2E" })).rejects.toThrow(
        JOB_MESSAGES.teamArchived,
      );
      expect((await team(tx, id)).name).toBe("ZZ E2E Keep");
    });
  });

  it("are listed with their members; archived ones only when asked for", async () => {
    await withRollback(async (tx) => {
      const t = tag();
      const staff = await makeStaff(tx);
      const live = await makeTeam(tx, { name: `ZZ E2E ${t} A` });
      const gone = await makeTeam(tx, { name: `ZZ E2E ${t} B`, archived: true });
      const zed = await makeMember(tx, live, { name: "ZZ E2E Zed" });
      const amy = await makeMember(tx, live, { name: "ZZ E2E Amy", staffUserId: staff.id });
      const left = await makeMember(tx, live, { name: "ZZ E2E Left", archived: true });
      const mine = (list: Awaited<ReturnType<typeof listTeams>>) =>
        list.filter((x) => x.id === live || x.id === gone);

      const current = mine(await listTeams(tx, manager));
      expect(current.map((x) => x.id)).toEqual([live]);
      expect(current[0]?.members).toEqual([
        { id: amy, name: "ZZ E2E Amy", staffUserId: staff.id, archivedAt: null },
        { id: zed, name: "ZZ E2E Zed", staffUserId: null, archivedAt: null },
      ]);

      const all = mine(await listTeams(tx, owner, { includeArchived: true }));
      expect(all.map((x) => x.id)).toEqual([live, gone]);
      expect(all[1]?.archivedAt).toBeInstanceOf(Date);
      expect(all[0]?.members.map((m) => m.id)).toEqual([amy, left, zed]);
    });
  });

  it("refuse the crew everything, writing nothing", async () => {
    await withRollback(async (tx) => {
      const id = await makeTeam(tx);
      const memberId = await makeMember(tx, id);
      const members = () => tx.teamMember.count({ where: { teamId: id } });
      for (const attempt of [
        () => listTeams(tx, crew),
        () => saveTeam(tx, crew, null, { name: "ZZ E2E Crew" }),
        () => saveTeam(tx, crew, id, { name: "ZZ E2E Crew" }),
        () => archiveTeam(tx, crew, id, NOW),
        () => saveMember(tx, crew, id, null, { name: "ZZ E2E Crew", staffUserId: null }),
        () => saveMember(tx, crew, id, memberId, { name: "ZZ E2E Crew", staffUserId: null }),
        () => archiveMember(tx, crew, memberId, NOW),
        () => listLinkableStaff(tx, crew),
      ]) {
        await expect(attempt()).rejects.toBeInstanceOf(ForbiddenError);
      }
      expect((await team(tx, id)).updatedAt).toEqual(UNTOUCHED);
      expect((await team(tx, id)).archivedAt).toBeNull();
      expect((await member(tx, memberId)).archivedAt).toBeNull();
      expect(await members()).toBe(1);
      expect(await auditFor(tx, "team", id)).toHaveLength(0);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("archiving a team", () => {
  /** Runs `give` to hang work on a fresh team, then expects the archive to be refused untouched. */
  const refused = (give: (tx: Tx, teamId: string, propertyId: string) => Promise<unknown>) =>
    withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const { propertyId } = await makeJobProperty(tx);
      await give(tx, teamId, propertyId);
      await expect(archiveTeam(tx, manager, teamId, NOW)).rejects.toThrow(
        "Move its rounds and visits to another team first.",
      );
      const after = await team(tx, teamId);
      expect(after.archivedAt).toBeNull();
      expect(after.updatedAt).toEqual(UNTOUCHED);
      expect(await auditFor(tx, "team", teamId)).toHaveLength(0);
    });

  it("is refused while it has a round that has not ended", async () => {
    await refused((tx, teamId, propertyId) => makeRound(tx, { teamId, propertyId }));
  });

  it("is refused while a visit is planned for today", async () => {
    await refused((tx, teamId, propertyId) =>
      makeVisit(tx, { teamId, propertyId, date: "2099-06-15" }),
    );
  });

  it("is refused while a later visit is in progress", async () => {
    await refused((tx, teamId, propertyId) =>
      makeVisit(tx, { teamId, propertyId, date: "2099-07-01", status: "IN_PROGRESS" }),
    );
  });

  it("is refused while a phone is handed over to it", async () => {
    await refused(async (tx, teamId) =>
      makeFieldSession(tx, { teamId, memberId: await makeMember(tx, teamId), expiresAt: TONIGHT }),
    );
  });

  it("goes ahead when all its work is over, and only once", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const memberId = await makeMember(tx, teamId);
      const { propertyId } = await makeJobProperty(tx);
      await makeRound(tx, { teamId, propertyId, ended: true });
      await makeVisit(tx, { teamId, propertyId, date: "2099-06-14" });
      await makeVisit(tx, { teamId, propertyId, date: "2099-06-14", status: "IN_PROGRESS" });
      for (const status of ["COMPLETED", "MISSED", "SKIPPED", "CANCELLED"] as const) {
        await makeVisit(tx, { teamId, propertyId, date: "2099-06-15", status });
      }
      await makeFieldSession(tx, { teamId, memberId, expiresAt: EARLIER });
      await makeFieldSession(tx, { teamId, memberId, expiresAt: TONIGHT, endedAt: EARLIER });
      // Another team's work does not count.
      const other = await makeTeam(tx);
      await makeRound(tx, { teamId: other, propertyId });

      await archiveTeam(tx, manager, teamId, NOW);
      expect((await team(tx, teamId)).archivedAt).toEqual(NOW);
      await archiveTeam(tx, owner, teamId, new Date("2099-06-16T08:00:00.000Z"));
      expect((await team(tx, teamId)).archivedAt).toEqual(NOW);
      expect(await auditFor(tx, "team", teamId)).toEqual([
        { action: "team.archived", after: null, actorId: manager.id },
      ]);
    });
  });

  it("counts today by the South African date", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const { propertyId } = await makeJobProperty(tx);
      await makeVisit(tx, { teamId, propertyId, date: "2099-06-14" });
      // 00:30 on the 15th in South Africa, still the 14th in UTC: the visit was yesterday.
      await archiveTeam(tx, manager, teamId, new Date("2099-06-14T22:30:00.000Z"));
      expect((await team(tx, teamId)).archivedAt).not.toBeNull();
    });
  });
});

describe.skipIf(!dbTestsEnabled)("team members", () => {
  it("are added and changed, with or without a staff account, with ids only in the audit trail", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const staff = await makeStaff(tx);
      const { id } = await saveMember(tx, manager, teamId, null, {
        name: "ZZ E2E Sipho",
        staffUserId: null,
      });
      expect(await member(tx, id)).toMatchObject({ teamId, name: "ZZ E2E Sipho" });

      await saveMember(tx, owner, teamId, id, { name: "ZZ E2E Sipho M", staffUserId: staff.id });
      expect(await member(tx, id)).toMatchObject({
        name: "ZZ E2E Sipho M",
        staffUserId: staff.id,
      });
      await saveMember(tx, owner, teamId, id, { name: "ZZ E2E Sipho M", staffUserId: null });
      expect((await member(tx, id)).staffUserId).toBeNull();

      const lines = await auditFor(tx, "team", teamId);
      expect(lines).toHaveLength(3);
      expect(lines).toContainEqual({
        action: "team.member_added",
        after: { memberId: id },
        actorId: manager.id,
      });
      expect(lines).toContainEqual({
        action: "team.member_updated",
        after: { memberId: id, changed: ["name", "staffUserId"] },
        actorId: owner.id,
      });
      expect(lines).toContainEqual({
        action: "team.member_updated",
        after: { memberId: id, changed: ["staffUserId"] },
        actorId: owner.id,
      });
      expect(JSON.stringify(lines)).not.toContain("Sipho");
    });
  });

  it("write nothing when a save changes nothing", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const id = await makeMember(tx, teamId, { name: "ZZ E2E Same" });
      expect(
        await saveMember(tx, manager, teamId, id, { name: "ZZ E2E Same", staffUserId: null }),
      ).toEqual({ id });
      expect((await team(tx, teamId)).updatedAt).toEqual(UNTOUCHED);
      expect(await auditFor(tx, "team", teamId)).toHaveLength(0);
    });
  });

  it("can only be linked to a staff account that exists and is active", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const off = await makeStaff(tx, { active: false });
      const id = await makeMember(tx, teamId, { name: "ZZ E2E Plain" });
      for (const staffUserId of [off.id, randomUUID()]) {
        await expect(
          saveMember(tx, manager, teamId, null, { name: "ZZ E2E New", staffUserId }),
        ).rejects.toThrow(JOB_MESSAGES.staffUnavailable);
        await expect(
          saveMember(tx, manager, teamId, id, { name: "ZZ E2E Plain", staffUserId }),
        ).rejects.toThrow(JOB_MESSAGES.staffUnavailable);
      }
      expect(await tx.teamMember.count({ where: { teamId } })).toBe(1);
      expect((await member(tx, id)).staffUserId).toBeNull();
      expect((await team(tx, teamId)).updatedAt).toEqual(UNTOUCHED);

      // A link made earlier does not stop a rename after the account was switched off.
      const linked = await makeMember(tx, teamId, { name: "ZZ E2E Old", staffUserId: off.id });
      await saveMember(tx, manager, teamId, linked, { name: "ZZ E2E New", staffUserId: off.id });
      expect((await member(tx, linked)).name).toBe("ZZ E2E New");
    });
  });

  it("refuse a bad name, the wrong team, an archived team and an archived member", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const other = await makeTeam(tx);
      const gone = await makeTeam(tx, { archived: true });
      const id = await makeMember(tx, teamId, { name: "ZZ E2E Keep" });
      const left = await makeMember(tx, teamId, { archived: true });
      const input = { name: "ZZ E2E Changed", staffUserId: null };
      await expect(
        saveMember(tx, manager, teamId, null, { name: " ", staffUserId: null }),
      ).rejects.toThrow("Enter a name.");
      await expect(saveMember(tx, manager, other, id, input)).rejects.toThrow(
        JOB_MESSAGES.memberNotFound,
      );
      await expect(saveMember(tx, manager, teamId, randomUUID(), input)).rejects.toThrow(
        JOB_MESSAGES.memberNotFound,
      );
      await expect(saveMember(tx, manager, randomUUID(), null, input)).rejects.toThrow(
        JOB_MESSAGES.teamNotFound,
      );
      await expect(saveMember(tx, manager, gone, null, input)).rejects.toThrow(
        JOB_MESSAGES.teamArchived,
      );
      await expect(saveMember(tx, manager, teamId, left, input)).rejects.toThrow(
        JOB_MESSAGES.memberArchived,
      );
      await expect(archiveMember(tx, manager, randomUUID(), NOW)).rejects.toThrow(
        JOB_MESSAGES.memberNotFound,
      );
      expect((await member(tx, id)).name).toBe("ZZ E2E Keep");
      expect(await tx.teamMember.count({ where: { teamId: { in: [other, gone] } } })).toBe(0);
    });
  });

  it("lose their open hand-overs when archived, and only theirs", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const id = await makeMember(tx, teamId);
      const colleague = await makeMember(tx, teamId);
      const open = await makeFieldSession(tx, { teamId, memberId: id, expiresAt: TONIGHT });
      const expired = await makeFieldSession(tx, { teamId, memberId: id, expiresAt: EARLIER });
      const before = new Date("2099-06-15T07:00:00.000Z");
      const ended = await makeFieldSession(tx, {
        teamId,
        memberId: id,
        expiresAt: TONIGHT,
        endedAt: before,
      });
      const theirs = await makeFieldSession(tx, {
        teamId,
        memberId: colleague,
        expiresAt: TONIGHT,
      });
      const endedAt = async (sessionId: string) =>
        (await tx.fieldSession.findUniqueOrThrow({ where: { id: sessionId } })).endedAt;

      await archiveMember(tx, manager, id, NOW);
      expect((await member(tx, id)).archivedAt).toEqual(NOW);
      expect((await member(tx, colleague)).archivedAt).toBeNull();
      expect(await endedAt(open)).toEqual(NOW);
      expect(await endedAt(expired)).toBeNull();
      expect(await endedAt(ended)).toEqual(before);
      expect(await endedAt(theirs)).toBeNull();

      await archiveMember(tx, owner, id, new Date("2099-06-16T08:00:00.000Z"));
      expect((await member(tx, id)).archivedAt).toEqual(NOW);
      expect(await auditFor(tx, "team", teamId)).toEqual([
        {
          action: "team.member_archived",
          after: { memberId: id, fieldSessionsEnded: 1 },
          actorId: manager.id,
        },
      ]);
    });
  });

  it("can be linked to active staff, offered by id and name only", async () => {
    await withRollback(async (tx) => {
      const on = await makeStaff(tx);
      const off = await makeStaff(tx, { active: false });
      const offered = await listLinkableStaff(tx, manager);
      expect(offered.find((s) => s.id === on.id)).toStrictEqual({ id: on.id, name: on.name });
      expect(offered.some((s) => s.id === off.id)).toBe(false);
    });
  });
});
