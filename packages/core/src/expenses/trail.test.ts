import { describe, expect, it } from "vitest";
import { expenseTrailWords } from "./trail";

describe("expenseTrailWords", () => {
  it("names each kind of change in plain words", () => {
    expect(expenseTrailWords("expense.created", {})).toBe("Logged");
    expect(expenseTrailWords("expense.generated", {})).toBe("Added by a monthly expense");
    expect(expenseTrailWords("expense.voided", {})).toBe("Voided");
    expect(expenseTrailWords("expense.slip_added", null)).toBe("Slip added");
    expect(expenseTrailWords("expense.slip_replaced", null)).toBe("Slip replaced");
  });

  it("lists the changed fields by name only", () => {
    expect(
      expenseTrailWords("expense.edited", { fields: ["amountCents", "note", "supplier"] }),
    ).toBe("Changed: amount, note, supplier");
  });

  it("falls back to Changed for anything it cannot read", () => {
    expect(expenseTrailWords("expense.edited", { fields: ["nope"] })).toBe("Changed");
    expect(expenseTrailWords("expense.edited", null)).toBe("Changed");
    expect(expenseTrailWords("something.else", {})).toBe("Changed");
  });
});
