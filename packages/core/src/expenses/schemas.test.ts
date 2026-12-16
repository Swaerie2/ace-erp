import { describe, expect, it } from "vitest";
import { DomainError } from "../customers/access";
import { EXPENSE_MESSAGES as E } from "./labels";
import {
  categorySchema,
  expenseFieldsSchema,
  monthlySchema,
  parseOrRefuse,
  voidExpenseSchema,
} from "./schemas";

const UUID = "11111111-1111-4111-8111-111111111111";
const firstMessage = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? null : (r.error?.issues[0]?.message ?? null);

const GOOD = {
  categoryId: UUID,
  amount: "1,234.50",
  spentOn: "2099-03-10",
  supplier: "  ZZ E2E Fuel Stop ",
  paidWith: "CARD",
  litres: "45.5",
  note: "  ",
};

describe("expenseFieldsSchema", () => {
  it("cleans a good entry", () => {
    expect(expenseFieldsSchema.parse(GOOD)).toEqual({
      categoryId: UUID,
      amount: 123450,
      spentOn: "2099-03-10",
      supplier: "ZZ E2E Fuel Stop",
      paidWith: "CARD",
      litres: 45500,
      note: null,
    });
  });

  it("takes missing litres and note as empty", () => {
    const { categoryId, amount, spentOn, supplier, paidWith } = GOOD;
    expect(
      expenseFieldsSchema.parse({ categoryId, amount, spentOn, supplier, paidWith }),
    ).toMatchObject({ litres: null, note: null });
  });

  it("keeps the amount above zero and at most R1,000,000", () => {
    expect(expenseFieldsSchema.parse({ ...GOOD, amount: "R1,000,000.00" }).amount).toBe(
      100_000_000,
    );
    for (const bad of ["0", "0.00", "1000000.01", "12.345", "abc", ""]) {
      expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, amount: bad })), bad).toBe(
        E.amountRule,
      );
    }
  });

  it("takes a comma only as a thousands separator, never as a decimal mark", () => {
    for (const bad of ["12,50", "450,00", "1,23", "1,2345", "12,345.5,0", ",500"]) {
      expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, amount: bad })), bad).toBe(
        E.amountRule,
      );
    }
    const good: [string, number][] = [
      ["1,234.50", 123450],
      ["1,000", 100000],
      ["999,999", 99999900],
      ["12.50", 1250],
      ["R1,234.5", 123450],
    ];
    for (const [text, cents] of good) {
      expect(expenseFieldsSchema.parse({ ...GOOD, amount: text }).amount, text).toBe(cents);
    }
  });

  it("gives the plain sentence when note or litres is not text", () => {
    expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, note: 5 }))).toBe(E.noteRule);
    expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, litres: 5 }))).toBe(E.litresRule);
  });

  it("names the problem with each other box", () => {
    expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, categoryId: "x" }))).toBe(
      E.categoryNotFound,
    );
    expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, spentOn: "2099-02-30" }))).toBe(
      E.dateRule,
    );
    expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, supplier: "  " }))).toBe(
      E.supplierRule,
    );
    expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, paidWith: "CHEQUE" }))).toBe(
      E.paidWithRule,
    );
    expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, litres: "abc" }))).toBe(
      E.litresRule,
    );
    expect(firstMessage(expenseFieldsSchema.safeParse({ ...GOOD, note: "x".repeat(501) }))).toBe(
      E.noteRule,
    );
  });
});

describe("voidExpenseSchema", () => {
  it("needs a reason of 1 to 200 characters", () => {
    expect(voidExpenseSchema.parse({ expenseId: UUID, reason: "  ZZ E2E typed twice " })).toEqual({
      expenseId: UUID,
      reason: "ZZ E2E typed twice",
    });
    expect(firstMessage(voidExpenseSchema.safeParse({ expenseId: UUID, reason: "  " }))).toBe(
      E.reasonNeeded,
    );
    expect(
      firstMessage(voidExpenseSchema.safeParse({ expenseId: UUID, reason: "x".repeat(201) })),
    ).toBe(E.reasonNeeded);
  });
});

describe("categorySchema", () => {
  it("needs a name of 1 to 60 characters", () => {
    expect(
      categorySchema.parse({ name: " ZZ E2E Fuel ", slipRequired: true, asksLitres: false }),
    ).toEqual({ name: "ZZ E2E Fuel", slipRequired: true, asksLitres: false });
    expect(
      firstMessage(categorySchema.safeParse({ name: "", slipRequired: false, asksLitres: false })),
    ).toBe(E.categoryNameRule);
    expect(
      firstMessage(
        categorySchema.safeParse({ name: "x".repeat(61), slipRequired: false, asksLitres: false }),
      ),
    ).toBe(E.categoryNameRule);
  });
});

describe("monthlySchema", () => {
  const MONTHLY = {
    name: "ZZ E2E Insurance",
    supplier: "ZZ E2E Insurer",
    categoryId: UUID,
    amount: "850.00",
    paidWith: "EFT",
    dayOfMonth: 1,
    startsMonth: "2099-01",
    endsMonth: null,
    note: "",
  };
  it("cleans a good monthly expense", () => {
    expect(monthlySchema.parse(MONTHLY)).toMatchObject({ amount: 85000, note: null });
  });
  it("keeps the day from 1 to 28", () => {
    for (const day of [0, 29, 1.5]) {
      expect(
        firstMessage(monthlySchema.safeParse({ ...MONTHLY, dayOfMonth: day })),
        String(day),
      ).toBe(E.dayRule);
    }
  });
  it("needs real months, the last not before the first", () => {
    expect(firstMessage(monthlySchema.safeParse({ ...MONTHLY, startsMonth: "2099-1" }))).toBe(
      E.monthRule,
    );
    expect(firstMessage(monthlySchema.safeParse({ ...MONTHLY, endsMonth: "2098-12" }))).toBe(
      E.endRule,
    );
    expect(monthlySchema.parse({ ...MONTHLY, endsMonth: "2099-01" }).endsMonth).toBe("2099-01");
  });
});

describe("parseOrRefuse", () => {
  it("gives the clean value or a DomainError with the first sentence", () => {
    expect(parseOrRefuse(voidExpenseSchema, { expenseId: UUID, reason: "ok" }).reason).toBe("ok");
    expect(() => parseOrRefuse(voidExpenseSchema, { expenseId: UUID, reason: "" })).toThrow(
      new DomainError(E.reasonNeeded),
    );
  });
});
