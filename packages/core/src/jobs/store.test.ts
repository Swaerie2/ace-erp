import { describe, expect, it } from "vitest";
import type { Db } from "../db";
import * as barrel from "./index";
import { JOB_MESSAGES, lockPhotoKeys, lockProperties, logJobEvent } from "./store";

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const C = "cccccccc-3333-4333-8333-333333333333";

describe("lockProperties", () => {
  it("takes one advisory lock per property, smallest id first, whatever the case typed", async () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const store = {
      $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        calls.push({ sql: strings.join("?"), values });
        return 1;
      },
    } as unknown as Pick<Db, "$executeRaw">;
    await lockProperties(store, [B.toUpperCase(), A, B]);
    expect(calls.map((c) => c.values)).toEqual([[A], [B]]);
    expect(calls[0]?.sql).toBe("select pg_advisory_xact_lock(hashtextextended(?, 6))");
  });
});

describe("lockPhotoKeys", () => {
  const recording = () => {
    const calls: { sql: string; values: unknown[] }[] = [];
    const store = {
      $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        calls.push({ sql: strings.join("?").replace(/\s+/g, " ").trim(), values });
        return 1;
      },
    } as unknown as Pick<Db, "$executeRaw">;
    return { calls, store };
  };

  it("takes every key's lock in one statement, in sorted order, each key once", async () => {
    const { calls, store } = recording();
    const keys = Array.from(
      { length: 600 },
      (_, i) => `visits/v/${String(599 - i).padStart(3, "0")}`,
    );
    await lockPhotoKeys(store, [...keys, keys[0]!]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.sql).toContain("pg_advisory_xact_lock(hashtextextended(k, 7))");
    expect(calls[0]?.values).toEqual([[...keys].sort()]);
  });

  it("asks nothing for no keys", async () => {
    const { calls, store } = recording();
    await lockPhotoKeys(store, []);
    expect(calls).toEqual([]);
  });
});

describe("logJobEvent", () => {
  const written = async (
    who: Parameters<typeof logJobEvent>[1],
    after?: Record<string, number>,
  ) => {
    const rows: Record<string, unknown>[] = [];
    const store = {
      auditLog: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          rows.push(data);
        },
      },
    } as unknown as Pick<Db, "auditLog">;
    await logJobEvent(store, who, "team.updated", "team", A, after);
    return rows[0];
  };

  it("writes a staff member's line, given plainly or as a job actor", async () => {
    const actor = { id: B, role: "MANAGER" as const, ip: "192.0.2.1", userAgent: "ZZ browser" };
    const expected = {
      actorType: "STAFF",
      actorId: B,
      action: "team.updated",
      entityType: "team",
      entityId: A,
      after: { count: 2 },
      ip: "192.0.2.1",
      userAgent: "ZZ browser",
    };
    expect(await written(actor, { count: 2 })).toMatchObject(expected);
    expect(await written({ kind: "staff", actor }, { count: 2 })).toMatchObject(expected);
  });

  it("writes a staff job actor's line as that staff member, without their name", async () => {
    const actor = { id: B, role: "CREW" as const };
    const row = await written({ kind: "staff", actor, name: "ZZ E2E Crew Name" }, { count: 1 });
    expect(row).toMatchObject({ actorType: "STAFF", actorId: B, after: { count: 1 } });
    expect(JSON.stringify(row)).not.toContain("ZZ E2E");
  });

  it("writes a hand-over phone's line as the system, with the session and member ids only", async () => {
    const field = {
      kind: "field" as const,
      sessionId: B,
      teamId: A,
      memberId: C,
      memberName: "ZZ E2E Member Name",
      date: "2099-06-15",
    };
    const row = await written(field);
    expect(row).toMatchObject({
      actorType: "SYSTEM",
      actorId: B,
      after: { fieldMemberId: C },
      ip: null,
      userAgent: null,
    });
    expect(
      await written({ ...field, ip: "192.0.2.9", userAgent: "ZZ phone" }, { count: 3 }),
    ).toMatchObject({
      actorType: "SYSTEM",
      actorId: B,
      after: { count: 3, fieldMemberId: C },
      ip: "192.0.2.9",
      userAgent: "ZZ phone",
    });
    expect(JSON.stringify(row)).not.toContain("ZZ E2E");
  });
});

describe("jobs barrel", () => {
  it("offers the checked functions and messages", () => {
    expect(barrel.JOB_MESSAGES).toBe(JOB_MESSAGES);
    expect(JOB_MESSAGES.teamInUse).toBe("Move its rounds and visits to another team first.");
    expect(JOB_MESSAGES.jobNotFound).toBe("That job could not be found.");
    for (const name of [
      "listTeams",
      "saveTeam",
      "archiveTeam",
      "saveMember",
      "archiveMember",
      "listLinkableStaff",
      "setPropertyComplex",
      "listUnits",
      "addUnits",
      "archiveUnit",
      "getRoundFormOptions",
      "listRounds",
      "createRound",
      "updateRound",
      "endRound",
      "getWeekBoard",
      "WEEK_BOARD_TIMEOUT_MS",
      "moveVisit",
      "reorderVisit",
      "skipVisit",
      "unskipVisit",
      "createExtraVisit",
      "listOnceOffChoices",
      "cancelExtraVisit",
      "listMissed",
      "markMissed",
      "rescheduleVisit",
      "startFieldSession",
      "resolveFieldSession",
      "endFieldSession",
      "endFieldSessionByToken",
      "listOpenFieldSessions",
      "getDayList",
      "DAY_LIST_TIMEOUT_MS",
      "getJob",
      "arrive",
      "setItem",
      "setUnitNote",
      "addUnitOnSite",
      "markNotDone",
      "completeVisit",
      "JobIncompleteError",
      "addCorrection",
      "loadJobReport",
      "buildJobReport",
      "selectPdfPhotos",
      "deliverJobReport",
      "resendJobReport",
      "getJobReportState",
      "REPORT_LINK_DAYS",
      "MAX_ACTIVE_REPORT_LINKS",
      "REPORT_LINK_MESSAGES",
      "createReportLink",
      "revokeReportLinks",
      "getReportLinkStatus",
      "reportWhatsAppContacts",
    ]) {
      expect(barrel, name).toHaveProperty(name);
    }
  });

  it("keeps the functions without an access check to itself", () => {
    for (const name of [
      "logJobEvent",
      "lockProperties",
      "lockTeam",
      "lockTeams",
      "lockVisits",
      "addUnitLabels",
      "syncVisits",
      "removeRoundsFromVisits",
      "appendRoundWork",
      "requireVisitAccess",
      "readLiveFieldSession",
      "hashFieldSessionToken",
      "addJobItem",
      "mintReportLink",
      "hashReportLinkToken",
      "scrubJobsForAnonymise",
      "jobExportFor",
      "jobReportRecipients",
      "readJobReportRows",
      "readBusinessContact",
      "reportPhotoSizes",
      "readPdfPhotos",
    ]) {
      expect(barrel, name).not.toHaveProperty(name);
    }
  });
});
