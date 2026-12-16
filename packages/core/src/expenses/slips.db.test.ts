import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { auditFor, sameTx } from "../invoices/test-helpers";
import { memoryPhotoStorage } from "../jobs/storage";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import type { ExpenseDeps } from "./expenses";
import { voidExpense } from "./expenses";
import { EXPENSE_MESSAGES as E } from "./labels";
import { readExpenseSlip, setExpenseSlip } from "./slips";
import { FIXED_NOW, makeCategory, makeExpenseRow, makeStaffActor, tinyJpeg } from "./test-helpers";

type Tx = Parameters<typeof sameTx>[0];

const TOMORROW = new Date("2099-03-11T08:00:00.000Z");

async function scene(tx: Tx) {
  const owner = await makeStaffActor(tx, "OWNER");
  const manager = await makeStaffActor(tx, "MANAGER");
  const category = await makeCategory(tx);
  const storage = memoryPhotoStorage();
  const deps = (now: Date = FIXED_NOW): ExpenseDeps => ({
    runTx: sameTx(tx),
    storage,
    now: () => now,
  });
  const mine = await makeExpenseRow(tx, {
    categoryId: category.id,
    loggedById: manager.id,
    createdAt: FIXED_NOW,
  });
  return { owner, manager, category, storage, deps, mine };
}

describe.skipIf(!dbTestsEnabled)("expense slips", () => {
  it("adds a slip, then replaces it, keeping the old file", async () => {
    await withRollback(async (tx) => {
      const { manager, storage, deps, mine } = await scene(tx);
      expect(
        await setExpenseSlip(deps(), manager, { expenseId: mine.id, photo: tinyJpeg() }),
      ).toEqual({ replaced: false });
      const first = (await tx.expense.findUniqueOrThrow({ where: { id: mine.id } })).slipKey;
      expect(
        await setExpenseSlip(deps(), manager, { expenseId: mine.id, photo: tinyJpeg() }),
      ).toEqual({ replaced: true });
      const row = await tx.expense.findUniqueOrThrow({ where: { id: mine.id } });
      expect(row.slipKey).not.toBe(first);
      expect(row.slipAddedAt).toEqual(FIXED_NOW);
      expect(storage.files.has(first ?? "")).toBe(true);
      expect(storage.files.has(row.slipKey ?? "")).toBe(true);
      const actions = (await auditFor(tx, "expense", mine.id)).map((l) => l.action);
      // Both rows share one transaction timestamp, so the order is not guaranteed: compare sorted.
      expect([...actions].sort()).toEqual(["expense.slip_added", "expense.slip_replaced"]);
    });
  });

  it("lets the manager add only to his own entry on the day, never a voided one", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, category, deps, mine } = await scene(tx);
      const crew = await makeStaffActor(tx, "CREW");
      await expect(
        setExpenseSlip(deps(TOMORROW), manager, { expenseId: mine.id, photo: tinyJpeg() }),
      ).rejects.toThrow(E.expenseNotFound);
      const others = await makeExpenseRow(tx, {
        categoryId: category.id,
        loggedById: owner.id,
        createdAt: FIXED_NOW,
      });
      await expect(
        setExpenseSlip(deps(), manager, { expenseId: others.id, photo: tinyJpeg() }),
      ).rejects.toThrow(E.expenseNotFound);
      await expect(
        setExpenseSlip(deps(TOMORROW), owner, { expenseId: mine.id, photo: tinyJpeg() }),
      ).resolves.toEqual({ replaced: false });
      await voidExpense(tx, owner, { expenseId: mine.id, reason: "ZZ E2E twice" }, FIXED_NOW);
      await expect(
        setExpenseSlip(deps(), owner, { expenseId: mine.id, photo: tinyJpeg() }),
      ).rejects.toThrow(E.voided);
      await expect(
        setExpenseSlip(deps(), crew, { expenseId: mine.id, photo: tinyJpeg() }),
      ).rejects.toThrow(ForbiddenError);
    });
  });

  it("refuses a file that is not a JPEG and keeps the row when the storage fails", async () => {
    await withRollback(async (tx) => {
      const { manager, storage, deps, mine } = await scene(tx);
      await expect(
        setExpenseSlip(deps(), manager, { expenseId: mine.id, photo: new Uint8Array([1, 2, 3]) }),
      ).rejects.toThrow(DomainError);
      storage.failing.put = true;
      await expect(
        setExpenseSlip(deps(), manager, { expenseId: mine.id, photo: tinyJpeg() }),
      ).rejects.toThrow(E.slipNotSaved);
      expect((await tx.expense.findUniqueOrThrow({ where: { id: mine.id } })).slipKey).toBeNull();
    });
  });

  it("shows a slip only to whoever may open the entry", async () => {
    await withRollback(async (tx) => {
      const { owner, manager, storage, deps, mine } = await scene(tx);
      const other = await makeStaffActor(tx, "MANAGER");
      expect(await readExpenseSlip(tx, storage, owner, mine.id, FIXED_NOW)).toBeNull();
      await setExpenseSlip(deps(), manager, { expenseId: mine.id, photo: tinyJpeg() });
      expect(await readExpenseSlip(tx, storage, owner, mine.id, TOMORROW)).toBeInstanceOf(
        Uint8Array,
      );
      expect(await readExpenseSlip(tx, storage, manager, mine.id, FIXED_NOW)).toBeInstanceOf(
        Uint8Array,
      );
      expect(await readExpenseSlip(tx, storage, manager, mine.id, TOMORROW)).toBeNull();
      expect(await readExpenseSlip(tx, storage, other, mine.id, FIXED_NOW)).toBeNull();
      expect(await readExpenseSlip(tx, storage, owner, randomUUID(), FIXED_NOW)).toBeNull();
      expect(await readExpenseSlip(tx, storage, owner, "not-an-id", FIXED_NOW)).toBeNull();
      const crew = await makeStaffActor(tx, "CREW");
      await expect(readExpenseSlip(tx, storage, crew, mine.id, FIXED_NOW)).rejects.toThrow(
        ForbiddenError,
      );
    });
  });
});
