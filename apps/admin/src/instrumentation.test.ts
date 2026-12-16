import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Both apps' error hooks must stay thin: Node.js only, hand core the method, route pattern and route type,
// never the visited address, headers or the error's message. They never build the alert's facts
// themselves (core does, through its cleaning step). The portal has no test runner, so its hook is
// checked from here.
const ADMIN = join(__dirname, "instrumentation.ts");
const PORTAL = join(__dirname, "..", "..", "portal", "src", "instrumentation.ts");

function stripComments(text: string): string {
  return text.replace(/\/\*[^]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/**
 * True when the hook is thin and safe for this app. Whitespace is collapsed first, so Prettier's line
 * breaks never matter; the hook is everything from `export async function onRequestError` to the end.
 */
function hookIsSafe(text: string, app: "admin" | "portal"): boolean {
  const flat = stripComments(text).replace(/\s+/g, " ");
  const start = flat.indexOf("export async function onRequestError");
  if (start < 0) return false;
  const hook = flat.slice(start);
  const guard = hook.indexOf('if (process.env.NEXT_RUNTIME !== "nodejs") return;');
  const load = hook.indexOf('await import("@ace/core/alerts")');
  return (
    // The Node.js guard comes first, and the import (the code that loads core) only after it.
    guard >= 0 &&
    load > guard &&
    // The whole body is in a try with an empty catch, so containment does not depend on Next.js.
    /\{ try \{ if \(process/.test(hook) &&
    /\} catch(?: \([^)]*\))? \{ \} \}$/.test(hook.trim()) &&
    new RegExp(`await reportRequestError\\( ?"${app}", error,`).test(hook) &&
    hook.includes("{ method: request.method }") &&
    hook.includes("{ routePath: context.routePath, routeType: context.routeType }") &&
    !/request\.path|headers|\.message|\.stack|@ace\/core"/.test(hook) &&
    // Never hand-build the alert's facts or format or send an email from the hook: only core does.
    !/alertFacts|AlertFacts|formatAlert|sendEmail|errorClass|\bat:|\bdigest\b/i.test(hook)
  );
}

describe("the error alert hooks", () => {
  for (const [file, app] of [
    [ADMIN, "admin"],
    [PORTAL, "portal"],
  ] as const) {
    it(`${app}: is thin and passes no private details`, () => {
      expect(hookIsSafe(readFileSync(file, "utf8"), app)).toBe(true);
    });
    it(`${app}: keeps the start-up settings check`, () => {
      const code = readFileSync(file, "utf8");
      expect(code).toContain("export async function register()");
      expect(code).toContain("process.exit(1)");
      expect(code).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
    });
  }

  it("the check bites", () => {
    const ok = `export async function onRequestError(
  error: unknown,
  request: { method: string },
  context: { routePath: string; routeType: string },
) {
  try {
    if (process.env.NEXT_RUNTIME !== "nodejs") return;
    const { reportRequestError } = await import("@ace/core/alerts");
    await reportRequestError("admin", error, { method: request.method }, { routePath: context.routePath, routeType: context.routeType });
  } catch {
    // never break the real error
  }
}`;
    expect(hookIsSafe(ok, "admin")).toBe(true);
    expect(hookIsSafe(ok, "portal")).toBe(false);
    expect(hookIsSafe(ok.replace("{ method: request.method }", "request"), "admin")).toBe(false);
    expect(
      hookIsSafe(ok.replace("request.method }", "request.method, path: request.path }"), "admin"),
    ).toBe(false);
    expect(
      hookIsSafe(ok.replace('if (process.env.NEXT_RUNTIME !== "nodejs") return;', ""), "admin"),
    ).toBe(false);
    expect(hookIsSafe(ok.replace("@ace/core/alerts", "@ace/core"), "admin")).toBe(false);
    expect(hookIsSafe(`${ok}\nconsole.log(error.message);`, "admin")).toBe(false);
    expect(
      hookIsSafe(ok.replace("await reportRequestError", "void reportRequestError"), "admin"),
    ).toBe(false);
    // The import outside the runtime guard, a missing try or a catch that does something are refused.
    expect(
      hookIsSafe(
        ok.replace(
          '    if (process.env.NEXT_RUNTIME !== "nodejs") return;\n    const { reportRequestError } = await import("@ace/core/alerts");',
          '    const { reportRequestError } = await import("@ace/core/alerts");\n    if (process.env.NEXT_RUNTIME !== "nodejs") return;',
        ),
        "admin",
      ),
    ).toBe(false);
    expect(hookIsSafe(ok.replace("try {", "{").replace("} catch {", "} {"), "admin")).toBe(false);
    expect(hookIsSafe(ok.replace("// never break the real error", "throw error;"), "admin")).toBe(
      false,
    );
    // Hand-built facts, or formatting and sending from the hook, are refused.
    expect(
      hookIsSafe(`${ok}\nconst facts = alertFacts({ app: "admin", at: new Date() });`, "admin"),
    ).toBe(false);
    expect(hookIsSafe(`${ok}\nconst facts = { at: new Date(), errorClass: "X" };`, "admin")).toBe(
      false,
    );
    expect(hookIsSafe(`${ok}\nawait sendEmail(formatAlert(facts, to), {});`, "admin")).toBe(false);
  });
});
