import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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

  for (const file of guarded) {
    const name = file.slice(ROOT.length + 1);
    it(`${name} checks for the owner before anything else`, () => {
      const text = source(file);
      expect(text).toMatch(/requireStaff\(\["OWNER"\]\)/);
      expect(text).not.toMatch(/MANAGER|MANAGEMENT/);
    });
  }

  it("the staff menu shows the Reports link to the owner only", () => {
    const layout = source(join(ROOT, "..", "layout.tsx"));
    const links = [...layout.matchAll(/href="\/reports"/g)];
    expect(links).toHaveLength(1);
    expect(layout).toMatch(/staff\.role === "OWNER" \? \(\s*<Link\s+href="\/reports"/);
  });

  it("the staff menu shows the Wages link to the owner only", () => {
    const layout = source(join(ROOT, "..", "layout.tsx"));
    expect(layout).toMatch(/staff\.role === "OWNER" \? \(\s*<Link\s+href="\/wages"/);
  });
});
