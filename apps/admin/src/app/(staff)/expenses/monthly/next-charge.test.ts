import { describe, expect, it } from "vitest";
import { nextChargeText } from "./next-charge";

const plan = {
  active: true,
  dayOfMonth: 5,
  startsMonth: "2099-01",
  endsMonth: null,
  lastAddedMonth: null,
};

describe("nextChargeText", () => {
  it("is the first month when nothing was added", () => {
    expect(nextChargeText(plan)).toBe("5 Jan 2099");
  });

  it("is the month after the latest added month", () => {
    expect(nextChargeText({ ...plan, lastAddedMonth: "2099-03" })).toBe("5 Apr 2099");
  });

  it("rolls over the year", () => {
    expect(nextChargeText({ ...plan, lastAddedMonth: "2099-12" })).toBe("5 Jan 2100");
  });

  it("is empty once the last month was added", () => {
    expect(nextChargeText({ ...plan, endsMonth: "2099-03", lastAddedMonth: "2099-03" })).toBeNull();
    expect(nextChargeText({ ...plan, endsMonth: "2099-03", lastAddedMonth: "2099-02" })).toBe(
      "5 Mar 2099",
    );
  });

  it("is empty when switched off", () => {
    expect(nextChargeText({ ...plan, active: false })).toBeNull();
  });
});
