import { describe, expect, it } from "vitest";
import { EXPENSE_MESSAGES as E } from "./labels";
import {
  amountText,
  fixDateProblem,
  formatLitres,
  litresFor,
  loggedOn,
  parseLitres,
  saDayRange,
  slipProblem,
  spentOnProblem,
} from "./rules";

describe("parseLitres", () => {
  it("reads litres in thousandths, with a dot or a comma", () => {
    expect(parseLitres("45.5")).toBe(45500);
    expect(parseLitres("45,5")).toBe(45500);
    expect(parseLitres(" 40 ")).toBe(40000);
    expect(parseLitres("0.001")).toBe(1);
    expect(parseLitres("2000")).toBe(2_000_000);
  });

  it("gives null for an empty box", () => {
    expect(parseLitres("")).toBeNull();
    expect(parseLitres("   ")).toBeNull();
  });

  it("refuses anything else", () => {
    for (const bad of ["abc", "0", "0.000", "2000.001", "45.1234", "-5", "1e3", "45..5"]) {
      expect(parseLitres(bad), bad).toBeUndefined();
    }
  });
});

describe("formatLitres and amountText", () => {
  it("writes litres without trailing zeros", () => {
    expect(formatLitres(45500)).toBe("45.5");
    expect(formatLitres(40000)).toBe("40");
    expect(formatLitres(45125)).toBe("45.125");
    expect(formatLitres(1)).toBe("0.001");
  });

  it("writes cents as rand for a form box", () => {
    expect(amountText(123450)).toBe("1234.50");
    expect(amountText(5)).toBe("0.05");
    expect(amountText(100)).toBe("1.00");
  });
});

describe("spentOnProblem", () => {
  const today = "2099-03-10";
  it("refuses a date in the future for everyone", () => {
    expect(spentOnProblem("2099-03-11", today, true)).toBe(E.futureDate);
    expect(spentOnProblem("2099-03-11", today, false)).toBe(E.futureDate);
  });
  it("lets the manager go back 60 days, no further", () => {
    expect(spentOnProblem("2099-01-09", today, false)).toBeNull();
    expect(spentOnProblem("2099-01-08", today, false)).toBe(E.tooFarBack);
  });
  it("lets the owner use any past date", () => {
    expect(spentOnProblem("2099-01-08", today, true)).toBeNull();
    expect(spentOnProblem("2090-01-01", today, true)).toBeNull();
  });
  it("refuses a date that does not exist", () => {
    expect(spentOnProblem("2099-02-30", today, true)).toBe(E.dateRule);
  });
});

describe("fixDateProblem", () => {
  const today = "2099-03-10";
  it("keeps the date or moves it to today, nothing else", () => {
    expect(fixDateProblem("2099-03-05", "2099-03-05", today)).toBeNull();
    expect(fixDateProblem("2099-03-10", "2099-03-05", today)).toBeNull();
    expect(fixDateProblem("2099-03-06", "2099-03-05", today)).toBe(E.fixDateRule);
    expect(fixDateProblem("2099-03-11", "2099-03-05", today)).toBe(E.futureDate);
    expect(fixDateProblem("nope", "2099-03-05", today)).toBe(E.dateRule);
  });
});

describe("slipProblem", () => {
  const base = { slipRequired: true, hasSlip: false, owner: false, note: null, monthly: false };
  it("needs a slip from the manager for a slip category", () => {
    expect(slipProblem(base)).toBe(E.slipNeeded);
    expect(slipProblem({ ...base, note: "ZZ E2E lost it" })).toBe(E.slipNeeded);
  });
  it("lets the owner go without one when the note gives the reason", () => {
    expect(slipProblem({ ...base, owner: true })).toBe(E.slipReasonNeeded);
    expect(slipProblem({ ...base, owner: true, note: "   " })).toBe(E.slipReasonNeeded);
    expect(slipProblem({ ...base, owner: true, note: "ZZ E2E slip lost" })).toBeNull();
  });
  it("is happy with a slip, a category that needs none, or a monthly row", () => {
    expect(slipProblem({ ...base, hasSlip: true })).toBeNull();
    expect(slipProblem({ ...base, slipRequired: false })).toBeNull();
    expect(slipProblem({ ...base, monthly: true })).toBeNull();
  });
});

describe("litresFor", () => {
  it("needs litres for a manual entry in a litres category", () => {
    expect(litresFor({ asksLitres: true, litresMilli: null, monthly: false })).toEqual({
      problem: E.litresNeeded,
    });
    expect(litresFor({ asksLitres: true, litresMilli: 45500, monthly: false })).toEqual({
      litresMilli: 45500,
    });
  });
  it("lets a monthly row go without litres", () => {
    expect(litresFor({ asksLitres: true, litresMilli: null, monthly: true })).toEqual({
      litresMilli: null,
    });
  });
  it("drops litres in a category that does not ask for them", () => {
    expect(litresFor({ asksLitres: false, litresMilli: 12000, monthly: false })).toEqual({
      litresMilli: null,
    });
  });
});

describe("loggedOn and saDayRange", () => {
  it("uses the South African day", () => {
    // 00:30 on 10 March in South Africa.
    expect(loggedOn(new Date("2099-03-09T22:30:00.000Z"), "2099-03-10")).toBe(true);
    // 23:59 on 9 March in South Africa.
    expect(loggedOn(new Date("2099-03-09T21:59:00.000Z"), "2099-03-10")).toBe(false);
  });
  it("gives South African midnight to the next midnight", () => {
    expect(saDayRange("2099-03-10")).toEqual({
      from: new Date("2099-03-09T22:00:00.000Z"),
      to: new Date("2099-03-10T22:00:00.000Z"),
    });
  });
});
