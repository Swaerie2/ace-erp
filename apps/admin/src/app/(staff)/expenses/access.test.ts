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
const isActions = (f: string) => /(^|[\\/])actions\.ts$/.test(f);

const OWNER_GUARD = /requireStaff\(\["OWNER"\]\)|runOwner\(/;
const OWNER_OR_MANAGER_GUARD = /requireStaff\(\["OWNER"(, "MANAGER")?\]\)/;

/** The code without its comments, so a guard named in a comment does not count. */
function stripComments(text: string): string {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** The names a file takes from @ace/core (calls to these need the guard before them). */
function coreNames(code: string): string[] {
  const names = new Set<string>(["inTx"]);
  for (const match of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@ace\/core"/g)) {
    for (const part of (match[1] ?? "").split(",")) {
      const name = part.trim();
      if (name && !name.startsWith("type ")) names.add(name.split(/\s+as\s+/).pop() ?? name);
    }
  }
  return [...names];
}

/**
 * Splits an actions file at every `export async function` and gives the names of all the actions and of
 * those with no guard (the guard, as code, must come before the first call into core). Every action must
 * also be free of MANAGER and MANAGEMENT when `ownerOnly` is true.
 */
function checkActions(
  text: string,
  guard: RegExp,
  ownerOnlyFile: boolean,
): { actions: string[]; unguarded: string[] } {
  const code = stripComments(text);
  const core = coreNames(code);
  const chunks = code.split(/export async function /).slice(1);
  const actions: string[] = [];
  const unguarded: string[] = [];
  for (const chunk of chunks) {
    const name = /^\w+/.exec(chunk)?.[0] ?? "?";
    actions.push(name);
    const at = chunk.search(guard);
    const firstCore = Math.min(
      ...core.map((n) => chunk.search(new RegExp(`\\b${n}\\(`))).filter((i) => i >= 0),
      Number.POSITIVE_INFINITY,
    );
    const bad = at < 0 || at > firstCore || (ownerOnlyFile && /MANAGER|MANAGEMENT/.test(chunk));
    if (bad) unguarded.push(name);
  }
  return { actions, unguarded };
}

describe("the expenses area checks who is asking", () => {
  it("finds the pages, actions and routes", () => {
    expect(guarded.length).toBe(10);
    expect(routes.length).toBe(2);
  });

  for (const file of guarded) {
    const name = file.slice(ROOT.length + 1);
    if (isActions(file)) {
      it(`${name} guards every action`, () => {
        const result = checkActions(
          source(file),
          ownerOnly(file) ? OWNER_GUARD : OWNER_OR_MANAGER_GUARD,
          ownerOnly(file),
        );
        expect(result.actions.length).toBeGreaterThan(0);
        expect(result.unguarded).toEqual([]);
      });
    } else if (ownerOnly(file)) {
      it(`${name} is owner only`, () => {
        const text = stripComments(source(file));
        expect(text).toMatch(OWNER_GUARD);
        expect(text).not.toMatch(/MANAGER|MANAGEMENT/);
      });
    } else {
      it(`${name} checks for the owner or the manager`, () => {
        expect(stripComments(source(file))).toMatch(OWNER_OR_MANAGER_GUARD);
      });
    }
  }

  it("the action check bites", () => {
    const okSource = `import { doIt } from "@ace/core";
export async function okAction() { await requireStaff(["OWNER"]); await doIt(); }
export async function viaWrapper() { await runOwner("/x", "ok", (a, tx) => doIt(tx)); }`;
    expect(checkActions(okSource, OWNER_GUARD, true)).toEqual({
      actions: ["okAction", "viaWrapper"],
      unguarded: [],
    });
    const oneMissing = `${okSource}
export async function sneakyAction() { await doIt(); }`;
    expect(checkActions(oneMissing, OWNER_GUARD, true).unguarded).toEqual(["sneakyAction"]);
    const inComment = `import { doIt } from "@ace/core";
export async function talkyAction() {
  // runOwner( is mentioned here only
  /* requireStaff(["OWNER"]) too */
  await doIt();
}`;
    expect(checkActions(inComment, OWNER_GUARD, true).unguarded).toEqual(["talkyAction"]);
    const tooLate = `import { doIt } from "@ace/core";
export async function lateAction() { await doIt(); await requireStaff(["OWNER"]); }`;
    expect(checkActions(tooLate, OWNER_GUARD, true).unguarded).toEqual(["lateAction"]);
    const manager = `import { doIt } from "@ace/core";
export async function mixedAction() { await requireStaff(["OWNER"]); const r = "MANAGER"; await doIt(); }`;
    expect(checkActions(manager, OWNER_GUARD, true).unguarded).toEqual(["mixedAction"]);
  });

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
