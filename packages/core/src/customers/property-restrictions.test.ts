import { describe, expect, it } from "vitest";
import { propertyData } from "./mappers";
import { propertySchema } from "./schemas";

const base = { label: "ZZ E2E Main", addressLine1: "12 Made Up Street" };

describe("property restrictions", () => {
  it("collects the ticked weekdays in week order and the window in minutes", () => {
    const parsed = propertySchema.parse({
      ...base,
      allowDayThursday: "on",
      allowDayTuesday: "on",
      windowStart: "14:00",
      windowEnd: "17:00",
    });
    const data = propertyData(parsed);
    expect(data.allowedWeekdays).toEqual(["Tuesday", "Thursday"]);
    expect(data.windowStartMinute).toBe(840);
    expect(data.windowEndMinute).toBe(1020);
  });

  it("means any day and no window when nothing is given", () => {
    const data = propertyData(propertySchema.parse({ ...base, windowStart: "", windowEnd: "" }));
    expect(data.allowedWeekdays).toEqual([]);
    expect(data.windowStartMinute).toBeNull();
    expect(data.windowEndMinute).toBeNull();
  });

  it("asks for both times or neither", () => {
    const one = propertySchema.safeParse({ ...base, windowStart: "14:00" });
    expect(one.success).toBe(false);
    expect(one.error?.issues[0]?.message).toBe("Give both times, or leave both empty.");
    const other = propertySchema.safeParse({ ...base, windowEnd: "17:00" });
    expect(other.success).toBe(false);
  });

  it("refuses a finish at or before the start, and a time that is not a time", () => {
    const backwards = propertySchema.safeParse({
      ...base,
      windowStart: "17:00",
      windowEnd: "14:00",
    });
    expect(backwards.error?.issues[0]?.message).toBe(
      "The finish time must be after the start time.",
    );
    const same = propertySchema.safeParse({ ...base, windowStart: "14:00", windowEnd: "14:00" });
    expect(same.success).toBe(false);
    const bad = propertySchema.safeParse({ ...base, windowStart: "25:00", windowEnd: "26:00" });
    expect(bad.error?.issues[0]?.message).toBe("Enter a time like 14:00.");
  });
});
