import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  recheckVisitAccess,
  requireVisitAccess,
  type JobActor,
  type VisitAccessMode,
} from "./access";
import { endFieldSession, resolveFieldSession, startFieldSession } from "./field-sessions";
import { JOB_MESSAGES } from "./store";
import {
  makeJobProperty,
  makeMember,
  makeStaff,
  makeTeam,
  makeVisit,
  manager,
  owner,
} from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** 10:00 on 15 June 2099 in South Africa. */
const NOW = new Date("2099-06-15T08:00:00.000Z");
/** Midnight at the end of that day in South Africa. */
const MIDNIGHT = new Date("2099-06-15T22:00:00.000Z");
const JUST_BEFORE = new Date(MIDNIGHT.getTime() - 1);
const TODAY = "2099-06-15";
const YESTERDAY = "2099-06-14";
const TOMORROW = "2099-06-16";
const MODES: VisitAccessMode[] = ["read", "write"];

const staffActor = (actor: Actor): JobActor => ({ kind: "staff", actor, name: "ZZ E2E Staff" });

/** Expects exactly the one refusal field and crew get, whatever check failed. */
async function expectNotFound(attempt: Promise<unknown>) {
  const error = await attempt.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as Error).message).toBe("That job could not be found.");
}

/** Two teams, one property, and visits yesterday, today and tomorrow for team A, today for team B. */
async function setUp(tx: Tx) {
  const teamA = await makeTeam(tx);
  const teamB = await makeTeam(tx);
  const staff = await makeStaff(tx);
  const member = await makeMember(tx, teamA, { name: "ZZ E2E Thandi", staffUserId: staff.id });
  const { propertyId } = await makeJobProperty(tx);
  const visit = (teamId: string, date: string) => makeVisit(tx, { propertyId, teamId, date });
  return {
    teamA,
    teamB,
    member,
    propertyId,
    crewActor: staffActor({ id: staff.id, role: "CREW" }),
    today: await visit(teamA, TODAY),
    yesterday: await visit(teamA, YESTERDAY),
    tomorrow: await visit(teamA, TOMORROW),
    otherTeam: await visit(teamB, TODAY),
  };
}

/** A phone handed over to the member of team A, as the app would see it. */
async function handOver(tx: Tx, s: Awaited<ReturnType<typeof setUp>>) {
  const { token } = await startFieldSession(
    tx,
    manager,
    { teamId: s.teamA, memberId: s.member },
    NOW,
  );
  const field = await resolveFieldSession(tx, token, NOW);
  if (!field) throw new Error("the hand-over did not resolve");
  return field;
}

describe.skipIf(!dbTestsEnabled)("visit access for a handed-over phone", () => {
  it("opens today's visits of its own team to read and to change", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      for (const mode of MODES) {
        expect(await requireVisitAccess(tx, field, s.today, { mode, now: NOW })).toEqual({
          id: s.today,
          teamId: s.teamA,
          propertyId: s.propertyId,
          date: TODAY,
          status: "PLANNED",
        });
      }
      // One millisecond before midnight is still the same day.
      await requireVisitAccess(tx, field, s.today, { mode: "write", now: JUST_BEFORE });
    });
  });

  it("finds nothing of another team, yesterday, tomorrow, or a visit that does not exist", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      for (const mode of MODES) {
        for (const id of [s.otherTeam, s.yesterday, s.tomorrow, randomUUID(), "not-a-visit"]) {
          await expectNotFound(requireVisitAccess(tx, field, id, { mode, now: NOW }));
        }
      }
    });
  });

  it("finds nothing once the hand-over is ended", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      await endFieldSession(tx, manager, field.sessionId, NOW);
      for (const mode of MODES) {
        await expectNotFound(requireVisitAccess(tx, field, s.today, { mode, now: NOW }));
      }
    });
  });

  it("finds nothing exactly at midnight, even for a visit of that day", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      for (const mode of MODES) {
        await expectNotFound(requireVisitAccess(tx, field, s.today, { mode, now: MIDNIGHT }));
        // At midnight tomorrow's visit is today's, but the hand-over was for the day before.
        await expectNotFound(requireVisitAccess(tx, field, s.tomorrow, { mode, now: MIDNIGHT }));
      }
    });
  });

  it("finds nothing exactly at the session's stored end time, read again from the database", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      const noon = new Date("2099-06-15T10:00:00.000Z");
      await tx.fieldSession.updateMany({ where: { teamId: s.teamA }, data: { expiresAt: noon } });
      const justBeforeNoon = new Date(noon.getTime() - 1);
      await requireVisitAccess(tx, field, s.today, { mode: "write", now: justBeforeNoon });
      await expectNotFound(requireVisitAccess(tx, field, s.today, { mode: "read", now: noon }));
    });
  });

  it("finds nothing once the member or the team is archived, read again from the database", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      // Written straight to the rows, so the session itself is still open.
      await tx.teamMember.update({ where: { id: s.member }, data: { archivedAt: NOW } });
      await expectNotFound(requireVisitAccess(tx, field, s.today, { mode: "read", now: NOW }));
      await tx.teamMember.update({ where: { id: s.member }, data: { archivedAt: null } });
      await requireVisitAccess(tx, field, s.today, { mode: "read", now: NOW });
      await tx.team.update({ where: { id: s.teamA }, data: { archivedAt: NOW } });
      await expectNotFound(requireVisitAccess(tx, field, s.today, { mode: "read", now: NOW }));
    });
  });

  it("goes by the session row, not by what the caller claims", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      if (field.kind !== "field") throw new Error("expected a field actor");
      const otherMember = await makeMember(tx, s.teamB);
      const claims: JobActor[] = [
        { ...field, teamId: s.teamB },
        { ...field, teamId: s.teamB, memberId: otherMember },
        { ...field, date: TOMORROW },
        { ...field, sessionId: randomUUID() },
        { ...field, sessionId: "not-a-session" },
      ];
      for (const claim of claims) {
        await expectNotFound(
          requireVisitAccess(tx, claim, s.otherTeam, { mode: "read", now: NOW }),
        );
        await expectNotFound(requireVisitAccess(tx, claim, s.tomorrow, { mode: "read", now: NOW }));
      }
      // A session row moved by hand to another day no longer matches today.
      await tx.fieldSession.update({
        where: { id: field.sessionId },
        data: { date: new Date(`${YESTERDAY}T00:00:00.000Z`) },
      });
      await expectNotFound(requireVisitAccess(tx, field, s.today, { mode: "read", now: NOW }));
    });
  });
});

describe.skipIf(!dbTestsEnabled)("a handed-over phone's claims about its own visit", () => {
  it("refuses its own team's visit of today when the member, day or session it claims is not the row's", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      if (field.kind !== "field") throw new Error("expected a field actor");
      // Another live hand-over of the same team, to another member, whose id a forged claim could carry.
      const otherMember = await makeMember(tx, s.teamA);
      const { token } = await startFieldSession(
        tx,
        manager,
        { teamId: s.teamA, memberId: otherMember },
        NOW,
      );
      const other = await resolveFieldSession(tx, token, NOW);
      if (other?.kind !== "field") throw new Error("the second hand-over did not resolve");

      // The real claims open it.
      await requireVisitAccess(tx, field, s.today, { mode: "write", now: NOW });
      const forged: JobActor[] = [
        { ...field, memberId: otherMember },
        { ...field, memberId: randomUUID() },
        { ...field, date: TOMORROW },
        { ...field, date: YESTERDAY },
        { ...field, sessionId: randomUUID() },
        // A real session of the same team, but the member it claims is not that session's.
        { ...field, sessionId: other.sessionId },
      ];
      for (const claim of forged) {
        for (const mode of MODES) {
          await expectNotFound(requireVisitAccess(tx, claim, s.today, { mode, now: NOW }));
        }
      }
    });
  });
});

describe.skipIf(!dbTestsEnabled)("visit access checked again under the visit lock", () => {
  it("refuses crew and a phone once the visit was moved to another team or day", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const field = await handOver(tx, s);
      for (const who of [field, s.crewActor]) {
        const approved = await requireVisitAccess(tx, who, s.today, { mode: "write", now: NOW });
        // Unchanged: still allowed.
        expect(await recheckVisitAccess(tx, who, approved, { now: NOW })).toEqual(approved);

        await tx.visit.update({ where: { id: s.today }, data: { teamId: s.teamB } });
        await expectNotFound(recheckVisitAccess(tx, who, approved, { now: NOW }));

        await tx.visit.update({
          where: { id: s.today },
          data: { teamId: s.teamA, date: new Date(`${TOMORROW}T00:00:00.000Z`) },
        });
        await expectNotFound(recheckVisitAccess(tx, who, approved, { now: NOW }));

        await tx.visit.update({
          where: { id: s.today },
          data: { date: new Date(`${TODAY}T00:00:00.000Z`) },
        });
      }
    });
  });

  it("refuses crew when they belong to both teams but the visit moved, and a phone whose hand-over ended", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const approved = await requireVisitAccess(tx, s.crewActor, s.today, {
        mode: "write",
        now: NOW,
      });
      if (s.crewActor.kind !== "staff") throw new Error("expected a staff actor");
      await makeMember(tx, s.teamB, { staffUserId: s.crewActor.actor.id });
      await tx.visit.update({ where: { id: s.today }, data: { teamId: s.teamB } });
      // Crew may open team B's visit, but not as the change approved for team A.
      await requireVisitAccess(tx, s.crewActor, s.today, { mode: "write", now: NOW });
      await expectNotFound(recheckVisitAccess(tx, s.crewActor, approved, { now: NOW }));

      await tx.visit.update({ where: { id: s.today }, data: { teamId: s.teamA } });
      const field = await handOver(tx, s);
      const forPhone = await requireVisitAccess(tx, field, s.today, { mode: "write", now: NOW });
      if (field.kind !== "field") throw new Error("expected a field actor");
      await endFieldSession(tx, manager, field.sessionId, NOW);
      await expectNotFound(recheckVisitAccess(tx, field, forPhone, { now: NOW }));
    });
  });

  it("lets the office carry on with a visit moved to another team or an earlier day", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      for (const who of [staffActor(owner), staffActor(manager)]) {
        const approved = await requireVisitAccess(tx, who, s.today, { mode: "write", now: NOW });
        await tx.visit.update({ where: { id: s.today }, data: { teamId: s.teamB } });
        const again = await recheckVisitAccess(tx, who, approved, { now: NOW });
        expect(again.teamId).toBe(s.teamB);
        // A later day stays closed to changes for them too.
        await tx.visit.update({
          where: { id: s.today },
          data: { teamId: s.teamA, date: new Date(`${TOMORROW}T00:00:00.000Z`) },
        });
        await expect(recheckVisitAccess(tx, who, approved, { now: NOW })).rejects.toThrow(
          JOB_MESSAGES.jobLaterDay,
        );
        await tx.visit.update({
          where: { id: s.today },
          data: { date: new Date(`${TODAY}T00:00:00.000Z`) },
        });
      }
    });
  });
});

describe.skipIf(!dbTestsEnabled)("visit access for a crew account", () => {
  it("opens today's visits of a team with a member linked to them, to read and to change", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      for (const mode of MODES) {
        const visit = await requireVisitAccess(tx, s.crewActor, s.today, { mode, now: NOW });
        expect(visit.id).toBe(s.today);
      }
    });
  });

  it("finds nothing of another day, another team or a visit that does not exist", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      for (const mode of MODES) {
        for (const id of [s.otherTeam, s.yesterday, s.tomorrow, randomUUID(), "not-a-visit"]) {
          await expectNotFound(requireVisitAccess(tx, s.crewActor, id, { mode, now: NOW }));
        }
      }
    });
  });

  it("finds nothing for a crew account not linked, or linked only through an archived member", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      const stranger = staffActor({ id: randomUUID(), role: "CREW" });
      await expectNotFound(requireVisitAccess(tx, stranger, s.today, { mode: "read", now: NOW }));
      await tx.teamMember.update({ where: { id: s.member }, data: { archivedAt: NOW } });
      for (const mode of MODES) {
        await expectNotFound(requireVisitAccess(tx, s.crewActor, s.today, { mode, now: NOW }));
      }
    });
  });

  it("finds nothing of an archived team", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await tx.team.update({ where: { id: s.teamA }, data: { archivedAt: NOW } });
      await expectNotFound(
        requireVisitAccess(tx, s.crewActor, s.today, { mode: "read", now: NOW }),
      );
    });
  });

  it("follows the South African day: at midnight today's visit is yesterday's", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      await requireVisitAccess(tx, s.crewActor, s.today, { mode: "write", now: JUST_BEFORE });
      await expectNotFound(
        requireVisitAccess(tx, s.crewActor, s.today, { mode: "write", now: MIDNIGHT }),
      );
      await requireVisitAccess(tx, s.crewActor, s.tomorrow, { mode: "write", now: MIDNIGHT });
    });
  });
});

describe.skipIf(!dbTestsEnabled)("visit access for the owner and managers", () => {
  it("reads a visit of any day", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      for (const who of [staffActor(owner), staffActor(manager)]) {
        for (const id of [s.yesterday, s.today, s.tomorrow, s.otherTeam]) {
          const visit = await requireVisitAccess(tx, who, id, { mode: "read", now: NOW });
          expect(visit.id).toBe(id);
        }
      }
    });
  });

  it("changes a visit of today or earlier, not of a later day", async () => {
    await withRollback(async (tx) => {
      const s = await setUp(tx);
      for (const who of [staffActor(owner), staffActor(manager)]) {
        for (const id of [s.yesterday, s.today, s.otherTeam]) {
          await requireVisitAccess(tx, who, id, { mode: "write", now: NOW });
        }
        await expect(
          requireVisitAccess(tx, who, s.tomorrow, { mode: "write", now: NOW }),
        ).rejects.toThrow(JOB_MESSAGES.jobLaterDay);
        // From midnight, tomorrow's visit is today's.
        await requireVisitAccess(tx, who, s.tomorrow, { mode: "write", now: MIDNIGHT });
      }
    });
  });

  it("are told a visit that does not exist could not be found", async () => {
    await withRollback(async (tx) => {
      for (const mode of MODES) {
        for (const id of [randomUUID(), "not-a-visit"]) {
          await expectNotFound(requireVisitAccess(tx, staffActor(manager), id, { mode, now: NOW }));
        }
      }
    });
  });
});
