import { describe, expect, it } from "vitest";
import {
  LEAVE_FIELD_MODE_WORDS,
  leaveFieldMode,
  pageActorChoice,
  routeActorChoice,
  type LeaveFieldModeSteps,
} from "./job-actor-rules";

const FIELD = { kind: "field", sessionId: "s-1" } as const;
const STAFF = { kind: "staff", name: "ZZ E2E Manager" } as const;

describe("pageActorChoice", () => {
  it("lets a working field cookie win, with or without a staff sign-in", () => {
    expect(pageActorChoice({ present: true, who: FIELD }, false)).toBe("field");
    expect(pageActorChoice({ present: true, who: FIELD }, true)).toBe("field");
  });

  it("shows the ended page for a dead field cookie and no staff sign-in", () => {
    expect(pageActorChoice({ present: true, who: null }, false)).toBe("ended");
  });

  it("uses the staff checks for a dead field cookie when staff are signed in", () => {
    expect(pageActorChoice({ present: true, who: null }, true)).toBe("staff");
  });

  it("uses the staff checks (and their redirect to sign in) with no field cookie", () => {
    expect(pageActorChoice({ present: false, who: null }, false)).toBe("staff");
    expect(pageActorChoice({ present: false, who: null }, true)).toBe("staff");
  });
});

describe("routeActorChoice", () => {
  it("prefers the field session, then staff, else nobody", () => {
    expect(routeActorChoice(FIELD, STAFF)).toEqual({ as: "field", field: FIELD });
    expect(routeActorChoice(FIELD, null)).toEqual({ as: "field", field: FIELD });
    expect(routeActorChoice(null, STAFF)).toEqual({ as: "staff", staff: STAFF });
    expect(routeActorChoice(null, null)).toBeNull();
  });

  it("tags the choice by where it came from, not by the shape of the value", () => {
    // A staff session with a "kind" field of its own is still staff, and a bare field value still field.
    const staffWithKind = { kind: "field", name: "ZZ E2E Odd Staff" };
    expect(routeActorChoice(null, staffWithKind)).toEqual({ as: "staff", staff: staffWithKind });
    const bareField = { sessionId: "s-2" };
    expect(routeActorChoice(bareField, STAFF)).toEqual({ as: "field", field: bareField });
  });
});

function steps(overrides: Partial<LeaveFieldModeSteps> = {}) {
  const calls: string[] = [];
  const logs: string[] = [];
  const all: LeaveFieldModeSteps = {
    readToken: async () => {
      calls.push("read");
      return "made-up-token";
    },
    endByToken: async (token) => {
      calls.push(`end:${token}`);
    },
    clearCookie: async () => {
      calls.push("clear");
    },
    log: (words) => logs.push(words),
    ...overrides,
  };
  return { all, calls, logs };
}

describe("leaveFieldMode", () => {
  it("ends the hand-over behind the cookie and removes the cookie for a manager", async () => {
    const s = steps();
    expect(await leaveFieldMode(true, s.all)).toBe("left");
    expect(s.calls).toEqual(["read", "end:made-up-token", "clear"]);
    expect(s.logs).toEqual([]);
  });

  it("does nothing for crew", async () => {
    const s = steps();
    expect(await leaveFieldMode(false, s.all)).toBe("not management");
    expect(s.calls).toEqual([]);
  });

  it("does nothing when there is no cookie", async () => {
    const s = steps({ readToken: async () => null });
    expect(await leaveFieldMode(true, s.all)).toBe("no cookie");
    expect(s.calls).toEqual([]);
  });

  it("still removes the cookie when ending fails, logging fixed words without the token", async () => {
    const s = steps({
      endByToken: async () => {
        throw new Error("database said something about made-up-token");
      },
    });
    expect(await leaveFieldMode(true, s.all)).toBe("left");
    expect(s.calls).toEqual(["read", "clear"]);
    expect(s.logs).toEqual([LEAVE_FIELD_MODE_WORDS.notEnded]);
    expect(s.logs.join(" ")).not.toContain("made-up-token");
  });

  it("never throws when removing the cookie fails", async () => {
    const s = steps({
      clearCookie: async () => {
        throw new Error("no");
      },
    });
    await expect(leaveFieldMode(true, s.all)).resolves.toBe("left");
    expect(s.logs).toEqual([LEAVE_FIELD_MODE_WORDS.notCleared]);
  });
});
