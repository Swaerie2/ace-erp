import { describe, expect, it } from "vitest";
import { isDone, isTeamActor } from "./sequence";

describe("isDone", () => {
  it("counts completed and Not done jobs as done", () => {
    expect(isDone("COMPLETED")).toBe(true);
    expect(isDone("MISSED")).toBe(true);
    expect(isDone("PLANNED")).toBe(false);
    expect(isDone("IN_PROGRESS")).toBe(false);
  });
});

describe("isTeamActor", () => {
  it("is true for a handed-over phone and for crew, false for owner and manager", () => {
    const field = {
      kind: "field",
      sessionId: "s",
      teamId: "t",
      memberId: "m",
      memberName: "n",
      date: "2099-06-16",
    } as const;
    const staff = (role: "OWNER" | "MANAGER" | "CREW") =>
      ({ kind: "staff", actor: { id: "a", role }, name: "n" }) as const;
    expect(isTeamActor(field)).toBe(true);
    expect(isTeamActor(staff("CREW"))).toBe(true);
    expect(isTeamActor(staff("OWNER"))).toBe(false);
    expect(isTeamActor(staff("MANAGER"))).toBe(false);
  });
});
