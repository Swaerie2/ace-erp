import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildNav } from "@/lib/nav-items";
import { allHrefs } from "@/lib/nav-state";

// The Error alerts page shows where alerts go and can send a real email. Every page and action in this
// folder checks for the owner before it does anything, and never names the manager.

const ROOT = __dirname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

const guarded = files(ROOT).filter((f) => /(^|[\\/])(page\.tsx|route\.ts|actions\.ts)$/.test(f));
const source = (f: string): string => readFileSync(f, "utf8");

function stripComments(text: string): string {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const OWNER_CHECK = /requireStaff\(\["OWNER"\]\)/;
const READS = ["alertSetup(", "sendTestAlert(", "process.env"];

function ownerCheckedFirst(text: string): boolean {
  const code = stripComments(text);
  const check = code.search(OWNER_CHECK);
  if (check < 0 || /MANAGER|MANAGEMENT/.test(code)) return false;
  return READS.every((name) => {
    const at = code.indexOf(name);
    return at < 0 || at > check;
  });
}

describe("the Error alerts page is owner only", () => {
  it("finds exactly the page and its action", () => {
    expect(guarded.map((f) => f.slice(ROOT.length + 1).replaceAll("\\", "/")).sort()).toEqual([
      "actions.ts",
      "page.tsx",
    ]);
  });

  for (const file of guarded) {
    const name = file.slice(ROOT.length + 1);
    it(`${name} checks for the owner before anything else`, () => {
      expect(ownerCheckedFirst(source(file))).toBe(true);
    });
  }

  it("the action sends a test alert from the staff app and redirects with a fixed code only", () => {
    const code = stripComments(source(join(ROOT, "actions.ts")));
    expect(code).toContain('"use server"');
    expect(code).toContain('sendTestAlert("admin")');
    expect(code).toContain("redirect(`/settings/alerts?test=${outcome}`)");
    expect(code).not.toMatch(/\btry\b|catch/);
  });

  it("the page shows only the masked address, never the raw setting", () => {
    const code = stripComments(source(join(ROOT, "page.tsx")));
    expect(code).toContain("alertSetup()");
    expect(code).not.toContain("process.env");
    expect(code).not.toContain("ERROR_ALERT_TO }");
    expect(code).toContain("noticeFor(");
  });

  it("the staff menu shows the Error alerts link to the owner only", () => {
    for (const role of ["OWNER", "MANAGER", "CREW"] as const) {
      expect(allHrefs(buildNav(role, 0)).includes("/settings/alerts")).toBe(role === "OWNER");
    }
  });

  it("the check bites", () => {
    const ok = `const staff = await requireStaff(["OWNER"]);
const setup = alertSetup();`;
    expect(ownerCheckedFirst(ok)).toBe(true);
    expect(ownerCheckedFirst(ok.replace('requireStaff(["OWNER"])', "requireStaff()"))).toBe(false);
    expect(
      ownerCheckedFirst(
        ok.replace('requireStaff(["OWNER"])', 'requireStaff(["OWNER", "MANAGER"])'),
      ),
    ).toBe(false);
    expect(
      ownerCheckedFirst(`const outcome = await sendTestAlert("admin");
await requireStaff(["OWNER"]);`),
    ).toBe(false);
    expect(
      ownerCheckedFirst(`// requireStaff(["OWNER"]) only in a comment
const setup = alertSetup();`),
    ).toBe(false);
    expect(
      ownerCheckedFirst(`const to = process.env.ERROR_ALERT_TO;
await requireStaff(["OWNER"]);`),
    ).toBe(false);
  });

  it("uses no dash characters", () => {
    const dashes = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
    for (const file of files(ROOT)) {
      expect(source(file), file).not.toMatch(dashes);
    }
  });
});
