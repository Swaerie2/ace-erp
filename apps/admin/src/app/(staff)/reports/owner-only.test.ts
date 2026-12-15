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
    expect(guarded.length).toBeGreaterThanOrEqual(1);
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
