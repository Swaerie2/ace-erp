import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildNav } from "@/lib/nav-items";
import { allHrefs } from "@/lib/nav-state";

// The Dashboard shows the owner's money figures. Every page, route and action in this folder checks for the
// owner before it reads anything, and never names the manager.

const ROOT = __dirname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

const guarded = files(ROOT).filter((f) => /(^|[\\/])(page\.tsx|route\.ts|actions\.ts)$/.test(f));
const source = (f: string): string => readFileSync(f, "utf8");

/** The code without its comments, so a guard named in a comment does not count. */
function stripComments(text: string): string {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const OWNER_CHECK = /requireStaff\(\["OWNER"\]\)/;
const READS = ["getBusinessReport(", "addDueMonthlyOrBusy(", "getDb(", "inTx("];

/** True when the owner check comes first, before every read, and the manager is never named. */
function ownerCheckedFirst(text: string): boolean {
  const code = stripComments(text);
  const check = code.search(OWNER_CHECK);
  if (check < 0 || /MANAGER|MANAGEMENT/.test(code)) return false;
  return READS.every((name) => {
    const at = code.indexOf(name);
    return at < 0 || at > check;
  });
}

describe("the dashboard is owner only", () => {
  it("finds exactly the dashboard page", () => {
    expect(guarded.map((f) => f.slice(ROOT.length + 1).replaceAll("\\", "/"))).toEqual([
      "page.tsx",
    ]);
  });

  for (const file of guarded) {
    const name = file.slice(ROOT.length + 1);
    it(`${name} checks for the owner before anything else`, () => {
      expect(ownerCheckedFirst(source(file))).toBe(true);
    });
  }

  it("adds the monthly expenses that are due, then reads the report", () => {
    const code = stripComments(source(join(ROOT, "page.tsx")));
    const generate = code.indexOf("addDueMonthlyOrBusy(actor)");
    expect(generate).toBeGreaterThan(-1);
    expect(code.indexOf("getBusinessReport(getDb()")).toBeGreaterThan(generate);
    expect(code).toContain("EXPENSE_ERROR_NOTICES.busy");
  });

  it("the staff menu shows the Dashboard link to the owner only", () => {
    for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
      expect(allHrefs(buildNav(role, 0)).includes("/dashboard")).toBe(role === "OWNER");
    }
  });

  it("the check bites", () => {
    const ok = `const staff = await requireStaff(["OWNER"]);
const busy = await addDueMonthlyOrBusy(actor);
const r = await getBusinessReport(getDb(), actor, {});`;
    expect(ownerCheckedFirst(ok)).toBe(true);
    expect(ownerCheckedFirst(ok.replace('requireStaff(["OWNER"])', "requireStaff()"))).toBe(false);
    expect(
      ownerCheckedFirst(
        ok.replace('requireStaff(["OWNER"])', 'requireStaff(["OWNER", "MANAGER"])'),
      ),
    ).toBe(false);
    const late = `const r = await getBusinessReport(getDb(), actor, {});
const staff = await requireStaff(["OWNER"]);`;
    expect(ownerCheckedFirst(late)).toBe(false);
    const inComment = `// requireStaff(["OWNER"]) is mentioned here only
const r = await getBusinessReport(getDb(), actor, {});`;
    expect(ownerCheckedFirst(inComment)).toBe(false);
    const named = `${ok}\nconst who = "MANAGEMENT";`;
    expect(ownerCheckedFirst(named)).toBe(false);
  });

  it("uses the agreed words and no dash characters", () => {
    for (const file of files(ROOT)) {
      expect(source(file), file).not.toMatch(/[\u2013\u2014]/);
    }
    const page = source(join(ROOT, "page.tsx"));
    expect(page).toContain("FIGURE_WORDS.outstanding");
    expect(page).toContain("REPORT_NOTES.leftOver");
    expect(page).toContain("/reports?month=");
    expect(page).toContain("/expenses?month=");
  });
});
