import { describe, expect, it } from "vitest";
import { ATTENDANCE_MESSAGES as M, PIN_RULE } from "./labels";
import {
  addDaySchema,
  checkInSchema,
  correctDaySchema,
  jobTitleSchema,
  manualSignOutSchema,
  normaliseLocation,
  pinSchema,
} from "./schemas";

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

function firstMessage(result: {
  success: boolean;
  error?: { issues: { message: string }[] };
}): string | undefined {
  return result.error?.issues[0]?.message;
}

describe("pinSchema", () => {
  it("accepts 4 to 6 digits", () => {
    expect(pinSchema.safeParse("1234").success).toBe(true);
    expect(pinSchema.safeParse("123456").success).toBe(true);
  });
  it.each(["123", "1234567", "12a4", ""])("refuses %j with the PIN rule", (value) => {
    const result = pinSchema.safeParse(value);
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toBe(PIN_RULE);
  });
});

describe("jobTitleSchema", () => {
  it("trims and bounds the title", () => {
    expect(jobTitleSchema.parse("  Foreman  ")).toBe("Foreman");
    expect(firstMessage(jobTitleSchema.safeParse("   "))).toBe(M.jobTitleRule);
    expect(jobTitleSchema.safeParse("a".repeat(60)).success).toBe(true);
    expect(firstMessage(jobTitleSchema.safeParse("a".repeat(61)))).toBe(M.jobTitleRule);
  });
});

describe("checkInSchema", () => {
  const good = { memberId: ID, pin: "1234", teamId: ID2, location: null };
  it("accepts a check in with no location", () => {
    expect(checkInSchema.safeParse(good).success).toBe(true);
  });
  it("needs uuids for the worker and the team", () => {
    expect(firstMessage(checkInSchema.safeParse({ ...good, memberId: "x" }))).toBe(
      M.workerNotFound,
    );
    expect(firstMessage(checkInSchema.safeParse({ ...good, teamId: "x" }))).toBe(M.teamNotFound);
  });
  it("refuses a latitude past 90", () => {
    const result = checkInSchema.safeParse({
      ...good,
      location: { lat: 91, lng: 28, accuracyMeters: 10 },
    });
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toBe(M.badLocation);
  });
});

describe("normaliseLocation", () => {
  it("rounds to about a metre and whole metres of accuracy", () => {
    expect(
      normaliseLocation({ lat: -26.123456789, lng: 28.987654321, accuracyMeters: 12.6 }),
    ).toEqual({
      lat: -26.12346,
      lng: 28.98765,
      accuracyMeters: 13,
    });
    expect(normaliseLocation({ lat: 1, lng: 2, accuracyMeters: null }).accuracyMeters).toBeNull();
  });
});

describe("manualSignOutSchema", () => {
  const good = {
    attendanceId: ID,
    at: null,
    place: "  Gate  ",
    reason: "  Sick  ",
    location: null,
  };
  it("trims the place and the reason", () => {
    const parsed = manualSignOutSchema.parse(good);
    expect(parsed.place).toBe("Gate");
    expect(parsed.reason).toBe("Sick");
  });
  it("refuses a blank place and a blank reason", () => {
    expect(firstMessage(manualSignOutSchema.safeParse({ ...good, place: "  " }))).toBe(
      M.placeNeeded,
    );
    expect(firstMessage(manualSignOutSchema.safeParse({ ...good, reason: "" }))).toBe(
      M.reasonNeeded,
    );
  });
});

describe("correctDaySchema", () => {
  const good = { attendanceId: ID, dayPart: "HALF", checkOutAt: null, note: "Left at noon" };
  it("accepts a change of day part", () => {
    expect(correctDaySchema.safeParse(good).success).toBe(true);
  });
  it("needs something to change", () => {
    expect(firstMessage(correctDaySchema.safeParse({ ...good, dayPart: null }))).toBe(
      M.nothingToChange,
    );
  });
  it("needs a note", () => {
    expect(firstMessage(correctDaySchema.safeParse({ ...good, note: "   " }))).toBe(M.noteNeeded);
  });
});

describe("addDaySchema", () => {
  const good = {
    memberId: ID,
    date: "2099-02-27",
    teamId: ID2,
    dayPart: "FULL",
    note: "Forgot to check in",
  };
  it("accepts a real date", () => {
    expect(addDaySchema.safeParse(good).success).toBe(true);
  });
  it("refuses a date that does not exist", () => {
    expect(firstMessage(addDaySchema.safeParse({ ...good, date: "2099-02-30" }))).toBe(M.badDate);
    expect(firstMessage(addDaySchema.safeParse({ ...good, date: "2099-2-3" }))).toBe(M.badDate);
  });
});
