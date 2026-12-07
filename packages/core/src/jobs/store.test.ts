import { describe, expect, it } from "vitest";
import type { Db } from "../db";
import * as barrel from "./index";
import { JOB_MESSAGES, lockProperties, logJobEvent } from "./store";

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";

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

  it("writes a hand-over phone's line as the system, with the session id", async () => {
    const row = await written({ kind: "field", sessionId: B });
    expect(row).toMatchObject({ actorType: "SYSTEM", actorId: B, ip: null, userAgent: null });
    expect(row).not.toHaveProperty("after");
  });
});

describe("jobs barrel", () => {
  it("offers the checked functions and messages", () => {
    expect(barrel.JOB_MESSAGES).toBe(JOB_MESSAGES);
    expect(JOB_MESSAGES.teamInUse).toBe("Move its rounds and visits to another team first.");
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
    ]) {
      expect(barrel, name).not.toHaveProperty(name);
    }
  });
});
