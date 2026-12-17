import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Importing agreements sets what clients are billed. Every page, action and download here checks for the
// owner before anything else.

const ROOT = __dirname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

const relative = (f: string) => f.slice(ROOT.length + 1).replaceAll("\\", "/");
const guarded = files(ROOT).filter((f) => /(^|[\\/])(page\.tsx|route\.ts|actions\.ts)$/.test(f));

function stripComments(text: string): string {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Every exported function's first `await` is the owner check, and no other role is named. */
function ownerCheckedFirst(text: string): boolean {
  const code = stripComments(text);
  if (/MANAGER|MANAGEMENT|CREW/.test(code)) return false;
  const bodies = code.split(/export (?:default )?async function /).slice(1);
  return (
    bodies.length > 0 &&
    bodies.every((body) =>
      /^await requireStaff\(\["OWNER"\]\)/.test(body.slice(body.indexOf("await "))),
    )
  );
}

describe("importing agreements is owner only", () => {
  it("finds exactly the page, the actions and the download", () => {
    expect(guarded.map(relative).sort()).toEqual(["actions.ts", "download/route.ts", "page.tsx"]);
  });

  for (const file of guarded) {
    it(`${relative(file)} checks for the owner before anything else`, () => {
      expect(ownerCheckedFirst(readFileSync(file, "utf8"))).toBe(true);
    });
  }

  it("the Customers page offers the link to the owner only", () => {
    const code = stripComments(readFileSync(join(ROOT, "..", "page.tsx"), "utf8"));
    expect(code).toMatch(
      /staff\.role === "OWNER" \? \([\s\S]{0,200}\/customers\/import-agreements/,
    );
  });

  it("the check bites", () => {
    const ok = `export async function GET() {
  const staff = await requireStaff(["OWNER"]);
  await read();
}`;
    expect(ownerCheckedFirst(ok)).toBe(true);
    expect(ownerCheckedFirst(ok.replace('["OWNER"]', '["OWNER", "MANAGER"]'))).toBe(false);
    expect(ownerCheckedFirst(ok.replace("const staff", "await read();\n  const staff"))).toBe(
      false,
    );
    expect(ownerCheckedFirst(`${ok}\nexport async function other() {\n  await read();\n}`)).toBe(
      false,
    );
  });
});
