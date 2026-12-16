import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { makeCategory, makeExpenseRow, makeMonthlyRow, makeStaffActor } from "./test-helpers";

// Database protections for stage 10a. These need the 20261218120000_expenses migration applied.

type Tx = Prisma.TransactionClient;

/** The write is refused by the database rule with this name (or matching text). */
async function refusedBy(name: string | RegExp, run: (tx: Tx) => Promise<unknown>) {
  await expect(
    withRollback(async (tx) => {
      await run(tx);
    }),
  ).rejects.toThrow(name);
}

/** An owner, a category and one expense row. */
async function setup(tx: Tx) {
  const owner = await makeStaffActor(tx, "OWNER");
  const category = await makeCategory(tx);
  const expense = await makeExpenseRow(tx, { categoryId: category.id, loggedById: owner.id });
  return { owner, category, expense };
}

const TABLES = ["expense_categories", "expenses", "monthly_expenses"];

const slipKey = () => `slips/${randomUUID()}/${randomUUID()}.jpg`;

describe.skipIf(!dbTestsEnabled)("expense protections", () => {
  it("turns row level security on for the three tables", async () => {
    await withRollback(async (tx) => {
      const rows = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>(
        Prisma.sql`select relname, relrowsecurity from pg_class
          where relnamespace = 'public'::regnamespace and relname in (${Prisma.join(TABLES)})`,
      );
      expect(rows.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
      for (const row of rows) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("gives the public roles and the portal login nothing on the tables", async () => {
    await withRollback(async (tx) => {
      for (const role of ["anon", "authenticated", "ace_portal"]) {
        const [exists] = await tx.$queryRaw<{ found: boolean }[]>(
          Prisma.sql`select exists (select 1 from pg_roles where rolname = ${role}) as found`,
        );
        if (!exists?.found) continue;
        for (const table of TABLES) {
          for (const p of ["select", "insert", "update", "delete"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>(
              Prisma.sql`select has_table_privilege(${role}, ${table}, ${p}) as allowed`,
            );
            expect(row?.allowed, `${role} ${p} on ${table}`).toBe(false);
          }
          for (const p of ["select", "insert", "update"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>(
              Prisma.sql`select has_any_column_privilege(${role}, ${table}, ${p}) as allowed`,
            );
            expect(row?.allowed, `${role} ${p} on a column of ${table}`).toBe(false);
          }
        }
      }
    });
  });

  it("seeds the nine starting categories, with slips and litres for fuel only", async () => {
    await withRollback(async (tx) => {
      const names = [
        "Diesel",
        "Petrol",
        "Vehicle repairs and service",
        "Tools and equipment",
        "Materials and plants",
        "Chemicals",
        "Insurance",
        "Phone and data",
        "Other",
      ];
      const rows = await tx.expenseCategory.findMany({
        where: { name: { in: names }, active: true },
        select: { name: true, slipRequired: true, asksLitres: true },
      });
      expect(rows.map((r) => r.name).sort()).toEqual([...names].sort());
      for (const row of rows) {
        const fuel = row.name === "Diesel" || row.name === "Petrol";
        expect(row.slipRequired, row.name).toBe(fuel);
        expect(row.asksLitres, row.name).toBe(fuel);
      }
    });
  });

  it("keeps category names unique among switched on categories, ignoring case", async () => {
    const name = `ZZ E2E Same ${randomUUID().slice(0, 6)}`;
    await refusedBy(/expense_categories_active_name_key|Unique constraint/, async (tx) => {
      await makeCategory(tx, { name });
      await makeCategory(tx, { name: ` ${name.toUpperCase()} ` });
    });
    await withRollback(async (tx) => {
      await makeCategory(tx, { name, active: false });
      await makeCategory(tx, { name });
    });
    await refusedBy("expense_categories_name", async (tx) => {
      await makeCategory(tx, { name: "   " });
    });
  });

  it("never deletes a category", async () => {
    await refusedBy("cannot be deleted", async (tx) => {
      const category = await makeCategory(tx);
      await tx.expenseCategory.delete({ where: { id: category.id }, select: { id: true } });
    });
  });

  it("keeps the amount, litres, supplier and note in range", async () => {
    for (const amountCents of [0, 100_000_001]) {
      await refusedBy("expenses_amount", async (tx) => {
        const { expense } = await setup(tx);
        await tx.expense.update({
          where: { id: expense.id },
          data: { amountCents },
          select: { id: true },
        });
      });
    }
    await refusedBy("expenses_litres", async (tx) => {
      const { expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { litresMilli: 0 },
        select: { id: true },
      });
    });
    await refusedBy("expenses_supplier", async (tx) => {
      const { expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { supplier: " " },
        select: { id: true },
      });
    });
    await refusedBy("expenses_note", async (tx) => {
      const { expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { note: "x".repeat(501) },
        select: { id: true },
      });
    });
  });

  it("needs a reason and a person on a void", async () => {
    await refusedBy("expenses_void_shape", async (tx) => {
      const { owner, expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { voidedAt: new Date(), voidedById: owner.id },
        select: { id: true },
      });
    });
  });

  it("keeps a slip key and its time together, in the slip key shape", async () => {
    await refusedBy("expenses_slip_shape", async (tx) => {
      const { expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { slipKey: slipKey() },
        select: { id: true },
      });
    });
    await refusedBy("expenses_slip_key", async (tx) => {
      const { expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { slipKey: "attendance/x.jpg", slipAddedAt: new Date() },
        select: { id: true },
      });
    });
  });

  it("never removes a kept slip, but lets it be replaced", async () => {
    await refusedBy("A slip cannot be removed once it is kept", async (tx) => {
      const { expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { slipKey: slipKey(), slipAddedAt: new Date() },
        select: { id: true },
      });
      await tx.expense.update({
        where: { id: expense.id },
        data: { slipKey: null, slipAddedAt: null },
        select: { id: true },
      });
    });
    await withRollback(async (tx) => {
      const { expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { slipKey: slipKey(), slipAddedAt: new Date() },
        select: { id: true },
      });
      const next = slipKey();
      await tx.expense.update({
        where: { id: expense.id },
        data: { slipKey: next, slipAddedAt: new Date() },
        select: { id: true },
      });
      const row = await tx.expense.findUniqueOrThrow({ where: { id: expense.id } });
      expect(row.slipKey).toBe(next);
    });
  });

  it("ties a monthly row to its monthly expense and the 1st of a month, once per month", async () => {
    await refusedBy("expenses_source_shape", async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const category = await makeCategory(tx);
      await makeExpenseRow(tx, {
        categoryId: category.id,
        loggedById: owner.id,
        source: "MONTHLY",
      });
    });
    await refusedBy("expenses_source_shape", async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const category = await makeCategory(tx);
      const monthly = await makeMonthlyRow(tx, { categoryId: category.id, createdById: owner.id });
      await makeExpenseRow(tx, {
        categoryId: category.id,
        loggedById: owner.id,
        source: "MONTHLY",
        monthlyExpenseId: monthly.id,
        forMonth: fromDateString("2099-03-02"),
      });
    });
    await refusedBy(/expenses_monthlyExpenseId_forMonth_key|Unique constraint/, async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const category = await makeCategory(tx);
      const monthly = await makeMonthlyRow(tx, { categoryId: category.id, createdById: owner.id });
      const row = {
        categoryId: category.id,
        loggedById: owner.id,
        source: "MONTHLY" as const,
        monthlyExpenseId: monthly.id,
        forMonth: fromDateString("2099-03-01"),
      };
      await makeExpenseRow(tx, row);
      await makeExpenseRow(tx, row);
    });
  });

  it("never deletes an expense and never changes who logged it", async () => {
    await refusedBy("cannot be deleted", async (tx) => {
      const { expense } = await setup(tx);
      await tx.expense.delete({ where: { id: expense.id }, select: { id: true } });
    });
    await refusedBy("where it came from cannot change", async (tx) => {
      const { expense } = await setup(tx);
      const other = await makeStaffActor(tx, "MANAGER");
      await tx.expense.update({
        where: { id: expense.id },
        data: { loggedById: other.id },
        select: { id: true },
      });
    });
  });

  it("keeps a voided expense voided, with its amount and category", async () => {
    const voidData = (by: string) => ({
      voidedAt: new Date(),
      voidedById: by,
      voidReason: "ZZ E2E twice",
    });
    await refusedBy("stays voided", async (tx) => {
      const { owner, expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: voidData(owner.id),
        select: { id: true },
      });
      await tx.expense.update({
        where: { id: expense.id },
        data: { voidedAt: null, voidedById: null, voidReason: null },
        select: { id: true },
      });
    });
    await refusedBy("of a voided expense cannot change", async (tx) => {
      const { owner, expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: voidData(owner.id),
        select: { id: true },
      });
      await tx.expense.update({
        where: { id: expense.id },
        data: { amountCents: 1 },
        select: { id: true },
      });
    });
    await refusedBy("of a voided expense cannot change", async (tx) => {
      const { owner, expense } = await setup(tx);
      const other = await makeCategory(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: { ...voidData(owner.id), categoryId: other.id },
        select: { id: true },
      });
    });
    await withRollback(async (tx) => {
      const { owner, expense } = await setup(tx);
      await tx.expense.update({
        where: { id: expense.id },
        data: voidData(owner.id),
        select: { id: true },
      });
      const row = await tx.expense.findUniqueOrThrow({ where: { id: expense.id } });
      expect(row.voidReason).toBe("ZZ E2E twice");
    });
  });

  it("keeps a monthly expense's day, months, amount and text in range", async () => {
    const cases: [string, Partial<Prisma.MonthlyExpenseUncheckedCreateInput>][] = [
      ["monthly_expenses_day", { dayOfMonth: 29 }],
      ["monthly_expenses_day", { dayOfMonth: 0 }],
      ["monthly_expenses_months", { startsMonth: fromDateString("2099-01-02") }],
      ["monthly_expenses_months", { endsMonth: fromDateString("2098-12-01") }],
      ["monthly_expenses_amount", { amountCents: 0 }],
      ["monthly_expenses_text", { name: " " }],
    ];
    for (const [name, over] of cases) {
      await refusedBy(name, async (tx) => {
        const owner = await makeStaffActor(tx, "OWNER");
        const category = await makeCategory(tx);
        await makeMonthlyRow(tx, { categoryId: category.id, createdById: owner.id, ...over });
      });
    }
  });

  it("never deletes a monthly expense and never switches one on again", async () => {
    await refusedBy("cannot be deleted", async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const category = await makeCategory(tx);
      const monthly = await makeMonthlyRow(tx, { categoryId: category.id, createdById: owner.id });
      await tx.monthlyExpense.delete({ where: { id: monthly.id }, select: { id: true } });
    });
    await refusedBy("cannot be switched on again", async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const category = await makeCategory(tx);
      const monthly = await makeMonthlyRow(tx, { categoryId: category.id, createdById: owner.id });
      await tx.monthlyExpense.update({
        where: { id: monthly.id },
        data: { active: false },
        select: { id: true },
      });
      await tx.monthlyExpense.update({
        where: { id: monthly.id },
        data: { active: true },
        select: { id: true },
      });
    });
  });
});
