import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Every exported entry point of the expenses module checks the role as its very first step, with the role
// list this table names. A new exported function fails this test until it is added here.

type Guard = "MANAGEMENT" | "OWNER_ONLY";

const TABLE: Record<string, Record<string, Guard>> = {
  "categories.ts": {
    listActiveExpenseCategories: "MANAGEMENT",
    listAllExpenseCategories: "OWNER_ONLY",
    createExpenseCategory: "OWNER_ONLY",
    updateExpenseCategory: "OWNER_ONLY",
  },
  "expenses.ts": {
    createExpense: "MANAGEMENT",
    updateExpense: "MANAGEMENT",
    voidExpense: "OWNER_ONLY",
    getExpense: "MANAGEMENT",
    listExpenses: "OWNER_ONLY",
    listMyExpensesToday: "MANAGEMENT",
  },
  "monthly.ts": {
    listMonthlyExpenses: "OWNER_ONLY",
    getMonthlyExpense: "OWNER_ONLY",
    createMonthlyExpense: "OWNER_ONLY",
    updateMonthlyExpense: "OWNER_ONLY",
    switchOffMonthlyExpense: "OWNER_ONLY",
    generateDueMonthlyExpenses: "OWNER_ONLY",
  },
  "slips.ts": {
    setExpenseSlip: "MANAGEMENT",
    readExpenseSlip: "MANAGEMENT",
  },
};

/** Helpers that are never exported from the package and are only called after a role check. */
const INTERNAL: Record<string, string[]> = {
  "categories.ts": ["categoryForUse"],
  "store.ts": ["lockExpenses", "lockExpenseRow", "logExpenseEvent"],
  "storage.ts": ["removeSlipQuietly"],
};

const source = (file: string) => readFileSync(join(__dirname, file), "utf8");

/** The text of an exported async function, from its name to the next export (or the end). */
function bodyOf(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}(`);
  if (start < 0) return "";
  const next = text.indexOf("\nexport ", start + 1);
  return text.slice(start, next < 0 ? undefined : next);
}

describe("expense entry points check the role first", () => {
  for (const [file, functions] of Object.entries({ ...TABLE, "store.ts": {}, "storage.ts": {} })) {
    it(`${file} exports no async function the table does not know`, () => {
      const names = [...source(file).matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
      const known = [...Object.keys(functions), ...(INTERNAL[file] ?? [])];
      for (const name of names) expect(known, `${file} ${name}`).toContain(name);
    });
  }

  for (const [file, functions] of Object.entries(TABLE)) {
    for (const [name, guard] of Object.entries(functions)) {
      it(`${name} asserts ${guard} before anything else`, () => {
        const body = bodyOf(source(file), name);
        expect(body, `${name} not found in ${file}`).not.toBe("");
        const check = body.indexOf(`assertRole(actor, ${guard});`);
        expect(check, `${name} has no assertRole(actor, ${guard})`).toBeGreaterThan(0);
        for (const later of ["await ", "parseOrRefuse(", "store.", "deps."]) {
          const at = body.indexOf(later);
          if (at >= 0)
            expect(check, `${name}: ${later} comes before the role check`).toBeLessThan(at);
        }
      });
    }
  }

  it("never exports the internal helpers from the package", () => {
    const index = source("index.ts");
    for (const name of Object.values(INTERNAL).flat().concat(["mayOpenExpense", "generateFor"])) {
      expect(index, name).not.toMatch(new RegExp(`\\b${name}\\b`));
    }
  });
});
