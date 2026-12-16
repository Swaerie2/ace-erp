import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { auditFor } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  createExpenseCategory,
  listActiveExpenseCategories,
  listAllExpenseCategories,
  updateExpenseCategory,
} from "./categories";
import { EXPENSE_MESSAGES as E } from "./labels";
import { makeCategory, makeStaffActor } from "./test-helpers";

const unique = () => `ZZ E2E Cat ${randomUUID().slice(0, 8)}`;

describe.skipIf(!dbTestsEnabled)("expense categories", () => {
  it("adds a category at the end of the list and logs it", async () => {
    await withRollback(async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const name = unique();
      const { id } = await createExpenseCategory(tx, owner, {
        name: ` ${name} `,
        slipRequired: true,
        asksLitres: false,
      });
      const all = await listAllExpenseCategories(tx, owner);
      const mine = all.find((c) => c.id === id);
      expect(mine).toMatchObject({ name, slipRequired: true, asksLitres: false, active: true });
      expect(mine?.sortOrder).toBe(Math.max(...all.map((c) => c.sortOrder)));
      const lines = await auditFor(tx, "expense_category", id);
      expect(lines.map((l) => l.action)).toEqual(["expense_category.created"]);
    });
  });

  it("refuses a name a switched on category already has, ignoring case", async () => {
    await withRollback(async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const name = unique();
      await makeCategory(tx, { name });
      await expect(
        createExpenseCategory(tx, owner, {
          name: name.toUpperCase(),
          slipRequired: false,
          asksLitres: false,
        }),
      ).rejects.toThrow(E.categoryNameTaken);
    });
  });

  it("renames, ticks and switches off, logging field names; nothing changed logs nothing", async () => {
    await withRollback(async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const { id } = await makeCategory(tx);
      const name = unique();
      const change = { categoryId: id, name, slipRequired: true, asksLitres: true, active: false };
      await updateExpenseCategory(tx, owner, change);
      await updateExpenseCategory(tx, owner, change);
      const row = await tx.expenseCategory.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ name, slipRequired: true, asksLitres: true, active: false });
      const lines = (await auditFor(tx, "expense_category", id)).filter(
        (l) => l.action === "expense_category.changed",
      );
      expect(lines).toHaveLength(1);
      expect((lines[0]?.after as { fields: string[] }).fields).toEqual([
        "name",
        "slipRequired",
        "asksLitres",
        "active",
      ]);
      const active = await listActiveExpenseCategories(tx, owner);
      expect(active.some((c) => c.id === id)).toBe(false);
    });
  });

  it("will not switch a category back on while a switched on one has its name", async () => {
    await withRollback(async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      const name = unique();
      const off = await makeCategory(tx, { name, active: false });
      await makeCategory(tx, { name });
      await expect(
        updateExpenseCategory(tx, owner, {
          categoryId: off.id,
          name,
          slipRequired: false,
          asksLitres: false,
          active: true,
        }),
      ).rejects.toThrow(E.categoryNameTaken);
    });
  });

  it("says when the category is unknown", async () => {
    await withRollback(async (tx) => {
      const owner = await makeStaffActor(tx, "OWNER");
      await expect(
        updateExpenseCategory(tx, owner, {
          categoryId: randomUUID(),
          name: unique(),
          slipRequired: false,
          asksLitres: false,
          active: true,
        }),
      ).rejects.toThrow(E.categoryNotFound);
    });
  });

  it("lets the manager read only the switched on list, and nothing else", async () => {
    await withRollback(async (tx) => {
      const manager = await makeStaffActor(tx, "MANAGER");
      const crew = await makeStaffActor(tx, "CREW");
      const off = await makeCategory(tx, { active: false });
      const list = await listActiveExpenseCategories(tx, manager);
      expect(list.some((c) => c.id === off.id)).toBe(false);
      expect(list.some((c) => c.name === "Diesel")).toBe(true);
      const input = { name: unique(), slipRequired: false, asksLitres: false };
      await expect(listAllExpenseCategories(tx, manager)).rejects.toThrow(ForbiddenError);
      await expect(createExpenseCategory(tx, manager, input)).rejects.toThrow(ForbiddenError);
      await expect(
        updateExpenseCategory(tx, manager, { ...input, categoryId: off.id, active: true }),
      ).rejects.toThrow(ForbiddenError);
      await expect(listActiveExpenseCategories(tx, crew)).rejects.toThrow(ForbiddenError);
    });
  });
});
