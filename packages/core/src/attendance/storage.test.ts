import { describe, expect, it } from "vitest";
import { attendanceKey, isAttendanceKey } from "./storage";

const ID = "3f2a9b6e-1c4d-4e8f-9a7b-0d5c6e7f8a9b";

describe("attendanceKey", () => {
  it("builds the key from a uuid only, in lowercase", () => {
    expect(attendanceKey(ID.toUpperCase())).toBe(`attendance/${ID}.jpg`);
  });
  it("refuses anything that is not a uuid", () => {
    expect(() => attendanceKey("../secret")).toThrow();
    expect(() => attendanceKey("")).toThrow();
  });
  it("recognises only its own keys", () => {
    expect(isAttendanceKey(`attendance/${ID}.jpg`)).toBe(true);
    expect(isAttendanceKey(`visits/${ID}/${ID}.jpg`)).toBe(false);
    expect(isAttendanceKey(`attendance/${ID}.png`)).toBe(false);
    expect(isAttendanceKey(`attendance/../${ID}.jpg`)).toBe(false);
  });
});
