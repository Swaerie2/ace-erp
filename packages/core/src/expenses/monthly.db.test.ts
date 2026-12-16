import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { toDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { EXPENSE_MESSAGES as E } from "./labels";
import {
  createMonthlyExpense,
  generateDueMonthlyExpenses,
  getMonthlyExpense,
  listMonthlyExpenses,
  switchOffMonthlyExpense,
  updateMonthlyExpense,
} from "./monthly";
import { FIXED_NOW, makeCategory, makeStaffActor } from "./test-helpers";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

const APRIL_NOW = new Date("2099-04-10T08:00:00.000Z");
const MAY_NOW = new Date("2099-05-10T08:00:00.000Z");

/** The boxes of a monthly expense as typed (R850 by EFT on the 1st, from January 2099). */
const monthly = (categoryId: string, over: Record<string, unknown> = {}) => ({
  name: "ZZ E2E Insurance",
  supplier: "ZZ E2E Insurer",
  categoryId,
  amount: "850.00",
  paidWith: "EFT",
  dayOfMonth: 1,
  startsMonth: "2099-01",
  endsMonth: null,
  note: "",
  ...over,
});

/** Switches off every other monthly expense inside this rolled-back test, so only ours are generated. */
async function onlyOurs(tx: Tx) {
  await tx.monthlyExpense.updateMany({ where: { active: true }, data: { active: false } });
}

async function scene(tx: Tx) {
  await onlyOurs(tx);
  const owner = await makeStaffActor(tx, "OWNER");
  const category = await makeCategory(tx);
  return { owner, category };
}

/** The rows a monthly expense added, oldest month first. */
const rowsOf = async (tx: Tx, monthlyExpenseId: string) =>
  (
    await tx.expense.findMany({
      where: { monthlyExpenseId },
      orderBy: { forMonth: "asc" },
      select: {
        id: true,
        forMonth: true,
        spentOn: true,
        amountCents: true,
        source: true,
        loggedById: true,
        supplier: true,
        paidWith: true,
      },
    })
  ).map((r) => ({
    ...r,
    forMonth: r.forMonth ? toDateString(r.forMonth) : null,
    spentOn: toDateString(r.spentOn),
  }));

describe.skipIf(!dbTestsEnabled)("monthly expenses", () => {
  it("adds every month that is due once, and never twice", async () => {
    await withRollback(async (tx) => {
      const { owner, category } = await scene(tx);
      const { id } = await createMonthlyExpense(tx, owner, monthly(category.id), FIXED_NOW);
      expect(await rowsOf(tx, id)).toEqual([]);

      expect(await generateDueMonthlyExpenses(tx, owner, FIXED_NOW)).toEqual({ added: 3 });
      const rows = await rowsOf(tx, id);
      expect(rows.map((r) => [r.forMonth, r.spentOn])).toEqual([
        ["2099-01-01", "2099-01-01"],
        ["2099-02-01", "2099-02-01"],
        ["2099-03-01", "2099-03-01"],
      ]);
      for (const row of rows) {
        expect(row).toMatchObject({
          amountCents: 85000,
          source: "MONTHLY",
          loggedById: owner.id,
          supplier: "ZZ E2E Insurer",
          paidWith: "EFT",
        });
      }
      const lines = await auditFor(tx, "expense", rows[0]!.id);
      expect(lines.map((l) => l.action)).toEqual(["expense.generated"]);
      expect(await auditFor(tx, "expense_monthly", id)).toHaveLength(1);

      expect(await generateDueMonthlyExpenses(tx, owner, FIXED_NOW)).toEqual({ added: 0 });
      expect(await rowsOf(tx, id)).toHaveLength(3);
    });
  });

  it("waits for the charge day in this month", async () => {
    await withRollback(async (tx) => {
      const { owner, category } = await scene(tx);
      const { id } = await createMonthlyExpense(
        tx,
        owner,
        monthly(category.id, { dayOfMonth: 15 }),
        FIXED_NOW,
      );
      await generateDueMonthlyExpenses(tx, owner, FIXED_NOW);
      expect((await rowsOf(tx, id)).map((r) => r.spentOn)).toEqual(["2099-01-15", "2099-02-15"]);
    });
  });

  it("applies a new amount from the next month not yet added, never to past rows", async () => {
    await withRollback(async (tx) => {
      const { owner, category } = await scene(tx);
      const { id } = await createMonthlyExpense(tx, owner, monthly(category.id), FIXED_NOW);
      // Nobody opened the page in March: the change itself adds January to March at the old amount first.
      await updateMonthlyExpense(
        tx,
        owner,
        { ...monthly(category.id, { amount: "900.00" }), monthlyExpenseId: id },
        FIXED_NOW,
      );
      await generateDueMonthlyExpenses(tx, owner, APRIL_NOW);
      expect((await rowsOf(tx, id)).map((r) => [r.forMonth, r.amountCents])).toEqual([
        ["2099-01-01", 85000],
        ["2099-02-01", 85000],
        ["2099-03-01", 85000],
        ["2099-04-01", 90000],
      ]);
      const changed = await tx.auditLog.findMany({
        where: { entityType: "expense_monthly", entityId: id, action: "expense_monthly.changed" },
        select: { before: true, after: true },
      });
      expect(changed).toEqual([
        { before: { amountCents: 85000 }, after: { fields: ["amountCents"], amountCents: 90000 } },
      ]);
    });
  });

  it("stops at the last month", async () => {
    await withRollback(async (tx) => {
      const { owner, category } = await scene(tx);
      const { id } = await createMonthlyExpense(
        tx,
        owner,
        monthly(category.id, { endsMonth: "2099-02" }),
        FIXED_NOW,
      );
      await generateDueMonthlyExpenses(tx, owner, MAY_NOW);
      expect((await rowsOf(tx, id)).map((r) => r.forMonth)).toEqual(["2099-01-01", "2099-02-01"]);
    });
  });

  it("adds what is due, then stops for good when switched off", async () => {
    await withRollback(async (tx) => {
      const { owner, category } = await scene(tx);
      const { id } = await createMonthlyExpense(tx, owner, monthly(category.id), FIXED_NOW);
      await switchOffMonthlyExpense(tx, owner, id, FIXED_NOW);
      expect(await rowsOf(tx, id)).toHaveLength(3);
      await generateDueMonthlyExpenses(tx, owner, MAY_NOW);
      expect(await rowsOf(tx, id)).toHaveLength(3);
      await expect(switchOffMonthlyExpense(tx, owner, id, MAY_NOW)).rejects.toThrow(E.monthlyOff);
      await expect(
        updateMonthlyExpense(tx, owner, { ...monthly(category.id), monthlyExpenseId: id }, MAY_NOW),
      ).rejects.toThrow(E.monthlyOff);
      expect((await getMonthlyExpense(tx, owner, id)).active).toBe(false);
      const actions = (await auditFor(tx, "expense_monthly", id)).map((l) => l.action);
      expect(actions).toEqual(["expense_monthly.created", "expense_monthly.switched_off"]);
    });
  });

  it("keeps the first and last months honest", async () => {
    await withRollback(async (tx) => {
      const { owner, category } = await scene(tx);
      await expect(
        createMonthlyExpense(
          tx,
          owner,
          monthly(category.id, { startsMonth: "2098-02" }),
          FIXED_NOW,
        ),
      ).rejects.toThrow(E.startRule);
      await expect(
        createMonthlyExpense(
          tx,
          owner,
          monthly(category.id, { startsMonth: "2100-04" }),
          FIXED_NOW,
        ),
      ).rejects.toThrow(E.startRule);
      const { id } = await createMonthlyExpense(tx, owner, monthly(category.id), FIXED_NOW);
      await generateDueMonthlyExpenses(tx, owner, FIXED_NOW);
      await expect(
        updateMonthlyExpense(
          tx,
          owner,
          { ...monthly(category.id, { startsMonth: "2099-02" }), monthlyExpenseId: id },
          FIXED_NOW,
        ),
      ).rejects.toThrow(E.startLocked);
      await expect(
        updateMonthlyExpense(
          tx,
          owner,
          { ...monthly(category.id, { endsMonth: "2099-02" }), monthlyExpenseId: id },
          FIXED_NOW,
        ),
      ).rejects.toThrow(E.endBeforeAdded);
      await updateMonthlyExpense(
        tx,
        owner,
        { ...monthly(category.id, { endsMonth: "2099-03" }), monthlyExpenseId: id },
        FIXED_NOW,
      );
      const view = await getMonthlyExpense(tx, owner, id);
      expect(view).toMatchObject({
        endsMonth: "2099-03",
        endsLabel: "March 2099",
        addedCount: 3,
        lastAddedMonth: "2099-03",
      });
    });
  });

  it("keeps generating with a category that was switched off later", async () => {
    await withRollback(async (tx) => {
      const { owner, category } = await scene(tx);
      const { id } = await createMonthlyExpense(tx, owner, monthly(category.id), FIXED_NOW);
      await tx.expenseCategory.update({ where: { id: category.id }, data: { active: false } });
      await generateDueMonthlyExpenses(tx, owner, FIXED_NOW);
      expect(await rowsOf(tx, id)).toHaveLength(3);
      await expect(
        createMonthlyExpense(tx, owner, monthly(category.id), FIXED_NOW),
      ).rejects.toThrow(E.categoryOff);
    });
  });

  it("lists switched on ones first and refuses anyone but the owner", async () => {
    await withRollback(async (tx) => {
      const { owner, category } = await scene(tx);
      const manager = await makeStaffActor(tx, "MANAGER");
      const off = await createMonthlyExpense(
        tx,
        owner,
        monthly(category.id, { name: "ZZ E2E A off" }),
        FIXED_NOW,
      );
      await switchOffMonthlyExpense(tx, owner, off.id, FIXED_NOW);
      const on = await createMonthlyExpense(
        tx,
        owner,
        monthly(category.id, { name: "ZZ E2E B on" }),
        FIXED_NOW,
      );
      const ours = (await listMonthlyExpenses(tx, owner)).filter((m) =>
        [on.id, off.id].includes(m.id),
      );
      expect(ours.map((m) => m.id)).toEqual([on.id, off.id]);
      await expect(getMonthlyExpense(tx, owner, randomUUID())).rejects.toThrow(E.monthlyNotFound);

      await expect(listMonthlyExpenses(tx, manager)).rejects.toThrow(ForbiddenError);
      await expect(getMonthlyExpense(tx, manager, on.id)).rejects.toThrow(ForbiddenError);
      await expect(
        createMonthlyExpense(tx, manager, monthly(category.id), FIXED_NOW),
      ).rejects.toThrow(ForbiddenError);
      await expect(
        updateMonthlyExpense(
          tx,
          manager,
          { ...monthly(category.id), monthlyExpenseId: on.id },
          FIXED_NOW,
        ),
      ).rejects.toThrow(ForbiddenError);
      await expect(switchOffMonthlyExpense(tx, manager, on.id, FIXED_NOW)).rejects.toThrow(
        ForbiddenError,
      );
      await expect(generateDueMonthlyExpenses(tx, manager, FIXED_NOW)).rejects.toThrow(
        ForbiddenError,
      );
    });
  });
});
