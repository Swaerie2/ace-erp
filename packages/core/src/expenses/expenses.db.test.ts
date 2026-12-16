import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { auditFor, sameTx } from "../invoices/test-helpers";
import { memoryPhotoStorage } from "../jobs/storage";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  createExpense,
  getExpense,
  listExpenses,
  listMyExpensesToday,
  updateExpense,
  voidExpense,
  type ExpenseDeps,
} from "./expenses";
import { EXPENSE_MESSAGES as E } from "./labels";
import {
  FIXED_NOW,
  makeCategory,
  makeExpenseRow,
  makeStaffActor,
  tinyJpeg,
  TODAY,
} from "./test-helpers";

type Tx = Parameters<typeof sameTx>[0];

const TOMORROW = new Date("2099-03-11T08:00:00.000Z");
const YESTERDAY_LOGGED = new Date("2099-03-09T08:00:00.000Z");

function depsFor(tx: Tx) {
  const storage = memoryPhotoStorage();
  const deps: ExpenseDeps = { runTx: sameTx(tx), storage, now: () => FIXED_NOW };
  return { deps, storage };
}

/** The boxes of an expense as typed (R650 by card today). */
const fields = (categoryId: string, over: Record<string, string> = {}) => ({
  categoryId,
  amount: "650.00",
  spentOn: TODAY,
  supplier: "ZZ E2E Fuel Stop",
  paidWith: "CARD",
  litres: "",
  note: "",
  ...over,
});

/** The edit audit lines of one entry, with their before and after values. */
const editLines = (tx: Tx, id: string) =>
  tx.auditLog.findMany({
    where: { entityType: "expense", entityId: id, action: "expense.edited" },
    orderBy: { at: "asc" },
    select: { before: true, after: true },
  });

/** An owner, a manager, a fuel category (slip and litres) and a tools category (neither). */
async function scene(tx: Tx) {
  const owner = await makeStaffActor(tx, "OWNER");
  const manager = await makeStaffActor(tx, "MANAGER");
  const fuel = await makeCategory(tx, { slipRequired: true, asksLitres: true });
  const tools = await makeCategory(tx);
  return { owner, manager, fuel, tools };
}

describe.skipIf(!dbTestsEnabled)("logging an expense", () => {
  it("saves the manager's diesel with its slip and litres, and logs it", async () => {
    await withRollback(async (tx) => {
      const { manager, fuel } = await scene(tx);
      const { deps, storage } = depsFor(tx);
      const { id } = await createExpense(deps, manager, {
        ...fields(fuel.id, { litres: "45.5" }),
        photo: tinyJpeg(),
      });
      const row = await tx.expense.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({
        amountCents: 65000,
        litresMilli: 45500,
        loggedById: manager.id,
        source: "MANUAL",
        paidWith: "CARD",
        supplier: "ZZ E2E Fuel Stop",
        note: null,
      });
      expect(row.createdAt).toEqual(FIXED_NOW);
      expect(row.slipAddedAt).toEqual(FIXED_NOW);
      expect(row.slipKey).toMatch(new RegExp(`^slips/${id}/`));
      expect(storage.files.has(row.slipKey ?? "")).toBe(true);
      expect(storage.contentTypes.get(row.slipKey ?? "")).toBe("image/jpeg");
      const lines = await auditFor(tx, "expense", id);
      expect(lines.map((l) => l.action)).toEqual(["expense.created"]);
      expect(lines[0]?.after).toEqual({
        categoryId: fuel.id,
        amountCents: 65000,
        spentOn: TODAY,
        paidWith: "CARD",
        hasSlip: true,
      });
    });
  });

  it("needs a slip for diesel: never from the manager, the owner only with a reason", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, fuel } = await scene(tx);
      const { deps, storage } = depsFor(tx);
      const diesel = fields(fuel.id, { litres: "40" });
      await expect(createExpense(deps, manager, { ...diesel, photo: null })).rejects.toThrow(
        E.slipNeeded,
      );
      await expect(createExpense(deps, owner, { ...diesel, photo: null })).rejects.toThrow(
        E.slipReasonNeeded,
      );
      const { id } = await createExpense(deps, owner, {
        ...diesel,
        note: "ZZ E2E slip lost",
        photo: null,
      });
      const row = await tx.expense.findUniqueOrThrow({ where: { id } });
      expect(row.slipKey).toBeNull();
      expect(row.note).toBe("ZZ E2E slip lost");
      expect(storage.putCount).toBe(0);
    });
  });

  it("asks litres only where the category asks for them", async () => {
    await withRollback(async (tx) => {
      const { manager, fuel, tools } = await scene(tx);
      const { deps } = depsFor(tx);
      await expect(
        createExpense(deps, manager, { ...fields(fuel.id), photo: tinyJpeg() }),
      ).rejects.toThrow(E.litresNeeded);
      const { id } = await createExpense(deps, manager, {
        ...fields(tools.id, { litres: "12" }),
        photo: null,
      });
      expect((await tx.expense.findUniqueOrThrow({ where: { id } })).litresMilli).toBeNull();
    });
  });

  it("keeps the date in range: never ahead, the manager at most 60 days back", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, tools } = await scene(tx);
      const { deps } = depsFor(tx);
      const at = (actor: typeof owner, spentOn: string) =>
        createExpense(deps, actor, { ...fields(tools.id, { spentOn }), photo: null });
      await expect(at(manager, "2099-03-11")).rejects.toThrow(E.futureDate);
      await expect(at(manager, "2099-01-08")).rejects.toThrow(E.tooFarBack);
      await expect(at(manager, "2099-01-09")).resolves.toMatchObject({ id: expect.any(String) });
      await expect(at(owner, "2098-01-01")).resolves.toMatchObject({ id: expect.any(String) });
    });
  });

  it("refuses a switched off category and anyone but the owner and the manager", async () => {
    await withRollback(async (tx) => {
      const { manager, tools } = await scene(tx);
      const crew = await makeStaffActor(tx, "CREW");
      const { deps } = depsFor(tx);
      await tx.expenseCategory.update({ where: { id: tools.id }, data: { active: false } });
      await expect(
        createExpense(deps, manager, { ...fields(tools.id), photo: null }),
      ).rejects.toThrow(E.categoryOff);
      await expect(createExpense(deps, crew, { ...fields(tools.id), photo: null })).rejects.toThrow(
        ForbiddenError,
      );
    });
  });

  it("keeps nothing when the slip cannot be stored, and removes it when the row cannot be written", async () => {
    await withRollback(async (tx) => {
      const { manager, tools } = await scene(tx);
      const { deps, storage } = depsFor(tx);
      storage.failing.put = true;
      await expect(
        createExpense(deps, manager, { ...fields(tools.id), photo: tinyJpeg() }),
      ).rejects.toThrow(E.slipNotSaved);
      expect(await tx.expense.count({ where: { loggedById: manager.id } })).toBe(0);
      storage.failing.put = false;
      let calls = 0;
      const failing: ExpenseDeps = {
        ...deps,
        runTx: async (fn) => {
          calls += 1;
          if (calls === 2) throw new Error("ZZ E2E write failed");
          return fn(tx);
        },
      };
      await expect(
        createExpense(failing, manager, { ...fields(tools.id), photo: tinyJpeg() }),
      ).rejects.toThrow("ZZ E2E write failed");
      expect(storage.putCount).toBe(1);
      expect(storage.files.size).toBe(0);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("changing an expense", () => {
  it("lets the manager fix his own entry today, and only that", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, tools } = await scene(tx);
      const { deps } = depsFor(tx);
      const { id } = await createExpense(deps, manager, { ...fields(tools.id), photo: null });
      await updateExpense(
        tx,
        manager,
        { ...fields(tools.id, { amount: "700.00", note: "ZZ E2E typo" }), expenseId: id },
        FIXED_NOW,
      );
      const row = await tx.expense.findUniqueOrThrow({ where: { id } });
      expect(row.amountCents).toBe(70000);
      expect(row.note).toBe("ZZ E2E typo");
      const edited = await editLines(tx, id);
      expect(edited).toHaveLength(1);
      expect(edited[0]?.before).toEqual({ amountCents: 65000 });
      expect(edited[0]?.after).toEqual({ fields: ["amountCents", "note"], amountCents: 70000 });
      // The next day it is locked for him, and looks unknown.
      await expect(
        updateExpense(tx, manager, { ...fields(tools.id), expenseId: id }, TOMORROW),
      ).rejects.toThrow(E.expenseNotFound);
      await expect(getExpense(tx, manager, id, TOMORROW)).rejects.toThrow(E.expenseNotFound);
      // Somebody else's entry is unknown to him.
      const other = await makeExpenseRow(tx, {
        categoryId: tools.id,
        loggedById: owner.id,
        createdAt: FIXED_NOW,
      });
      await expect(getExpense(tx, manager, other.id, FIXED_NOW)).rejects.toThrow(E.expenseNotFound);
    });
  });

  it("lets the manager keep the date or set today, nothing else", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, tools } = await scene(tx);
      const { deps } = depsFor(tx);
      const { id } = await createExpense(deps, manager, {
        ...fields(tools.id, { spentOn: "2099-03-05" }),
        photo: null,
      });
      const at = (actor: typeof owner, spentOn: string) =>
        updateExpense(tx, actor, { ...fields(tools.id, { spentOn }), expenseId: id }, FIXED_NOW);
      await expect(at(manager, "2099-03-06")).rejects.toThrow(E.fixDateRule);
      await at(manager, TODAY);
      expect((await tx.expense.findUniqueOrThrow({ where: { id } })).spentOn).toEqual(
        fromDateString(TODAY),
      );
      await at(owner, "2099-02-01");
      expect((await tx.expense.findUniqueOrThrow({ where: { id } })).spentOn).toEqual(
        fromDateString("2099-02-01"),
      );
    });
  });

  it("keeps the slip rule on an edit into a slip category", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, fuel, tools } = await scene(tx);
      const { deps } = depsFor(tx);
      const { id } = await createExpense(deps, manager, { ...fields(tools.id), photo: null });
      const toFuel = { ...fields(fuel.id, { litres: "30" }), expenseId: id };
      await expect(updateExpense(tx, manager, toFuel, FIXED_NOW)).rejects.toThrow(E.slipNeeded);
      await expect(updateExpense(tx, owner, toFuel, FIXED_NOW)).rejects.toThrow(E.slipReasonNeeded);
      await updateExpense(
        tx,
        owner,
        { ...toFuel, note: "ZZ E2E paid at the pump, no slip" },
        FIXED_NOW,
      );
      expect((await tx.expense.findUniqueOrThrow({ where: { id } })).categoryId).toBe(fuel.id);
    });
  });

  it("lets the owner change any entry, writes nothing when nothing changed, never a voided one", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, tools } = await scene(tx);
      const old = await makeExpenseRow(tx, {
        categoryId: tools.id,
        loggedById: manager.id,
        createdAt: YESTERDAY_LOGGED,
        spentOn: fromDateString("2099-03-09"),
      });
      const same = {
        ...fields(tools.id, {
          amount: "500.00",
          spentOn: "2099-03-09",
          supplier: "ZZ E2E Supplier",
          paidWith: "CASH",
        }),
        expenseId: old.id,
      };
      await updateExpense(tx, owner, same, FIXED_NOW);
      expect(await auditFor(tx, "expense", old.id)).toHaveLength(0);
      await updateExpense(tx, owner, { ...same, supplier: "ZZ E2E Hardware" }, FIXED_NOW);
      expect((await tx.expense.findUniqueOrThrow({ where: { id: old.id } })).supplier).toBe(
        "ZZ E2E Hardware",
      );
      await voidExpense(tx, owner, { expenseId: old.id, reason: "ZZ E2E twice" }, FIXED_NOW);
      await expect(updateExpense(tx, owner, same, FIXED_NOW)).rejects.toThrow(E.voided);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("voiding an expense", () => {
  it("is for the owner only, needs a reason, happens once and keeps the row", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, tools } = await scene(tx);
      const row = await makeExpenseRow(tx, {
        categoryId: tools.id,
        loggedById: manager.id,
        createdAt: FIXED_NOW,
      });
      await expect(
        voidExpense(tx, manager, { expenseId: row.id, reason: "ZZ E2E" }, FIXED_NOW),
      ).rejects.toThrow(ForbiddenError);
      await expect(
        voidExpense(tx, owner, { expenseId: row.id, reason: "  " }, FIXED_NOW),
      ).rejects.toThrow(E.reasonNeeded);
      await voidExpense(
        tx,
        owner,
        { expenseId: row.id, reason: " ZZ E2E typed twice " },
        FIXED_NOW,
      );
      const voided = await tx.expense.findUniqueOrThrow({ where: { id: row.id } });
      expect(voided).toMatchObject({ voidReason: "ZZ E2E typed twice", voidedById: owner.id });
      expect(voided.voidedAt).toEqual(FIXED_NOW);
      await expect(
        voidExpense(tx, owner, { expenseId: row.id, reason: "again" }, FIXED_NOW),
      ).rejects.toThrow(E.voided);
      const lines = await auditFor(tx, "expense", row.id);
      expect(lines.map((l) => l.action)).toEqual(["expense.voided"]);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("seeing expenses", () => {
  it("lists a month with totals by category, largest first, leaving voided rows out", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, fuel, tools } = await scene(tx);
      const by = { loggedById: manager.id, createdAt: FIXED_NOW };
      await makeExpenseRow(tx, {
        ...by,
        categoryId: tools.id,
        amountCents: 10000,
        spentOn: fromDateString("2099-03-02"),
      });
      const gone = await makeExpenseRow(tx, {
        ...by,
        categoryId: tools.id,
        amountCents: 10000,
        spentOn: fromDateString("2099-03-03"),
      });
      await makeExpenseRow(tx, {
        ...by,
        categoryId: fuel.id,
        amountCents: 30000,
        paidWith: "CARD",
        spentOn: fromDateString("2099-03-04"),
      });
      await makeExpenseRow(tx, {
        ...by,
        categoryId: fuel.id,
        amountCents: 99900,
        spentOn: fromDateString("2099-02-28"),
      });
      await voidExpense(tx, owner, { expenseId: gone.id, reason: "ZZ E2E twice" }, FIXED_NOW);

      const march = await listExpenses(tx, owner, { month: "2099-03" }, FIXED_NOW);
      expect(march.month).toBe("2099-03");
      expect(march.monthLabel).toBe("March 2099");
      expect(march.rows.map((r) => r.spentOn)).toEqual(["2099-03-04", "2099-03-03", "2099-03-02"]);
      expect(march.rows.find((r) => r.id === gone.id)?.voided).toBe(true);
      expect(march.totalCents).toBe(40000);
      expect(march.count).toBe(2);
      expect(march.voidedCount).toBe(1);
      expect(march.byCategory).toEqual([
        { categoryId: fuel.id, name: fuel.name, totalCents: 30000, count: 1 },
        { categoryId: tools.id, name: tools.name, totalCents: 10000, count: 1 },
      ]);
      expect(march.monthChoices[0]).toEqual({ value: "2099-03", label: "March 2099" });

      const onlyTools = await listExpenses(
        tx,
        owner,
        { month: "2099-03", categoryId: tools.id },
        FIXED_NOW,
      );
      expect(onlyTools.rows).toHaveLength(2);
      expect(onlyTools.totalCents).toBe(10000);
      const byCard = await listExpenses(
        tx,
        owner,
        { month: "2099-03", paidWith: "CARD" },
        FIXED_NOW,
      );
      expect(byCard.totalCents).toBe(30000);
      const odd = await listExpenses(
        tx,
        owner,
        { month: "nope", categoryId: "x", paidWith: "CHEQUE" },
        FIXED_NOW,
      );
      expect([odd.month, odd.categoryId, odd.paidWith]).toEqual(["2099-03", null, null]);

      await expect(listExpenses(tx, manager, {}, FIXED_NOW)).rejects.toThrow(ForbiddenError);
    });
  });

  it("shows the manager only what he logged today", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, tools } = await scene(tx);
      const mine = await makeExpenseRow(tx, {
        categoryId: tools.id,
        loggedById: manager.id,
        createdAt: FIXED_NOW,
      });
      await makeExpenseRow(tx, {
        categoryId: tools.id,
        loggedById: manager.id,
        createdAt: YESTERDAY_LOGGED,
      });
      await makeExpenseRow(tx, {
        categoryId: tools.id,
        loggedById: owner.id,
        createdAt: FIXED_NOW,
      });
      const rows = await listMyExpensesToday(tx, manager, FIXED_NOW);
      expect(rows.map((r) => r.id)).toEqual([mine.id]);
    });
  });

  it("gives one entry with a plain trail and what this person may do", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, fuel } = await scene(tx);
      const { deps } = depsFor(tx);
      const { id } = await createExpense(deps, manager, {
        ...fields(fuel.id, { litres: "45.5" }),
        photo: tinyJpeg(),
      });
      await updateExpense(
        tx,
        owner,
        { ...fields(fuel.id, { litres: "45.5", amount: "651.00" }), expenseId: id },
        FIXED_NOW,
      );

      const asOwner = await getExpense(tx, owner, id, FIXED_NOW);
      expect(asOwner).toMatchObject({
        id,
        categoryName: fuel.name,
        amountCents: 65100,
        litres: "45.5",
        hasSlip: true,
        monthly: false,
        voided: false,
        canEdit: true,
        canVoid: true,
        managerFix: false,
      });
      expect(asOwner.trail.map((t) => t.words).sort()).toEqual(["Changed: amount", "Logged"]);
      expect(asOwner.trail.every((t) => t.who.startsWith("ZZ E2E"))).toBe(true);

      const asManager = await getExpense(tx, manager, id, FIXED_NOW);
      expect(asManager).toMatchObject({ canEdit: true, canVoid: false, managerFix: true });
    });
  });
});
