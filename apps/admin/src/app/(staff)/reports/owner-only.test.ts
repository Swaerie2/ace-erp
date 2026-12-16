import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildNav } from "@/lib/nav-items";
import { allHrefs } from "@/lib/nav-state";

const ROOT = __dirname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

const guarded = files(ROOT).filter((f) => /(^|[\\/])(page\.tsx|route\.ts|actions\.ts)$/.test(f));
const source = (f: string): string => readFileSync(f, "utf8");

describe("the reports area is owner only", () => {
  it("finds the pages, routes and actions", () => {
    expect(guarded.length).toBeGreaterThanOrEqual(6);
  });

  it("the export page and its four downloads are all there and all owner only", () => {
    const exportDir = join(ROOT, "export");
    const mine = guarded
      .filter((f) => f.startsWith(exportDir))
      .map((f) => f.slice(ROOT.length + 1));
    expect(mine.map((f) => f.replaceAll("\\", "/")).sort()).toEqual([
      "export/commission/route.ts",
      "export/invoices/route.ts",
      "export/page.tsx",
      "export/payments/route.ts",
      "export/wages/route.ts",
    ]);
    for (const kind of ["invoices", "payments", "wages", "commission"]) {
      const text = source(join(exportDir, kind, "route.ts"));
      const name = `export${kind[0]?.toUpperCase()}${kind.slice(1)}Csv`;
      // The owner check runs first, before the export is called.
      const check = text.indexOf('requireStaff(["OWNER"])');
      expect(check).toBeGreaterThan(-1);
      expect(text.indexOf(`downloadExport(`)).toBeGreaterThan(check);
      expect(text).toContain(name);
    }
  });

  it("the Reports page links to the export page", () => {
    expect(source(join(ROOT, "page.tsx"))).toMatch(
      /href="\/reports\/export"[^>]*>\s*Download for your accountant/,
    );
  });

  it("the Reports page adds the monthly expenses that are due, after the owner check", () => {
    const text = source(join(ROOT, "page.tsx"));
    const check = text.indexOf('requireStaff(["OWNER"])');
    const generate = text.indexOf("addDueMonthlyOrBusy(");
    const read = text.indexOf("getBusinessReport(getDb()");
    expect(check).toBeGreaterThan(-1);
    expect(generate).toBeGreaterThan(check);
    expect(read).toBeGreaterThan(generate);
    expect(text).toContain('from "@/lib/expense-generate"');
    expect(text).toContain("EXPENSE_ERROR_NOTICES.busy");
  });

  it("the Reports page shows expenses and the new Left over", () => {
    const text = source(join(ROOT, "page.tsx"));
    expect(text).toContain("r.expenses.byCategory");
    expect(text).toContain("y.expensesCents");
    expect(text).toContain("REPORT_NOTES.leftOver");
    expect(text).not.toContain("Left after staff costs");
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  for (const file of guarded) {
    const name = file.slice(ROOT.length + 1);
    it(`${name} checks for the owner before anything else`, () => {
      const text = source(file);
      expect(text).toMatch(/requireStaff\(\["OWNER"\]\)/);
      expect(text).not.toMatch(/MANAGER|MANAGEMENT/);
    });
  }

  // The menu rules moved from layout.tsx to lib/nav-items.ts, so the menu checks now read the menu data.
  it("the staff menu shows the Reports link to the owner only", () => {
    for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
      const hrefs = allHrefs(buildNav(role, 0));
      expect(hrefs.includes("/reports")).toBe(role === "OWNER");
      expect(hrefs.includes("/reports/export")).toBe(role === "OWNER");
    }
    // The layout carries no link of its own any more.
    const layout = source(join(ROOT, "..", "layout.tsx"));
    expect(layout).not.toContain('"/reports"');
  });

  it("the staff menu shows the Wages links to the owner only", () => {
    for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
      const hrefs = allHrefs(buildNav(role, 0));
      expect(hrefs.some((href) => href === "/wages" || href.startsWith("/wages/"))).toBe(
        role === "OWNER",
      );
    }
  });
});
