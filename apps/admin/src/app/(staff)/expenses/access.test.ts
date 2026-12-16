import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Every expense page, route and action checks who is asking before anything else. Monthly expenses and
// categories are owner only; the rest is owner and manager, and core decides the details.

const ROOT = __dirname;
const API = join(__dirname, "..", "..", "api", "expenses");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

const guarded = files(ROOT).filter((f) => /(^|[\\/])(page\.tsx|actions\.ts)$/.test(f));
const routes = files(API).filter((f) => /(^|[\\/])route\.ts$/.test(f));
const source = (f: string): string => readFileSync(f, "utf8");
const ownerOnly = (f: string) => /[\\/](monthly|categories)[\\/]/.test(f);

describe("the expenses area checks who is asking", () => {
  it("finds the pages, actions and routes", () => {
    expect(guarded.length).toBe(10);
    expect(routes.length).toBe(2);
  });

  for (const file of guarded) {
    const name = file.slice(ROOT.length + 1);
    if (ownerOnly(file)) {
      it(`${name} is owner only`, () => {
        const text = source(file);
        expect(text).toMatch(/requireStaff\(\["OWNER"\]\)|runOwner\(/);
        expect(text).not.toMatch(/MANAGER|MANAGEMENT/);
      });
    } else {
      it(`${name} checks for the owner or the manager`, () => {
        expect(source(file)).toMatch(/requireStaff\(\["OWNER"(, "MANAGER")?\]\)/);
      });
    }
  }

  it("voids for the owner only", () => {
    const text = source(join(ROOT, "actions.ts"));
    const start = text.indexOf("export async function voidExpenseAction");
    expect(start).toBeGreaterThan(0);
    expect(text.slice(start)).toMatch(/^[^]*?requireStaff\(\["OWNER"\]\)/);
    expect(text.slice(start, text.indexOf("requireStaff", start))).not.toMatch(/MANAGER/);
  });

  for (const file of routes) {
    const name = file.slice(API.length + 1);
    it(`api/expenses/${name} finds the staff member and checks the role`, () => {
      const text = source(file);
      expect(text).toMatch(/findStaff\(\)/);
      expect(text).toMatch(/MANAGEMENT\.includes\(staff\.role\)/);
      const posts = text.split("export async function POST").length - 1;
      const checks = text.split("refuseOtherOrigin(request)").length - 1;
      expect(checks).toBe(posts);
    });
  }

  it("holds no dash characters", () => {
    for (const file of [...files(ROOT), ...routes]) {
      expect(source(file), file).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
