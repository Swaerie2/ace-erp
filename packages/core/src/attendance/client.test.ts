import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as client from "./client";

const here = dirname(fileURLToPath(import.meta.url));

/** Every `from "..."` that survives compiling (type-only imports are erased, so they are left out). */
function runtimeImports(source: string): string[] {
  const statements = source.matchAll(
    /^(?:import|export)\s+(?!type\s)(?:[^;"]*?\sfrom\s+)?"([^"]+)"/gm,
  );
  return [...statements].map((m) => m[1]!);
}

/** The files and packages the browser would load when it imports `entry`. */
function importGraph(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const specifier of runtimeImports(readFileSync(file, "utf8"))) {
      if (!specifier.startsWith(".")) {
        packages.add(specifier);
        continue;
      }
      const base = resolve(dirname(file), specifier);
      const found = [`${base}.ts`, resolve(base, "index.ts")].find((path) => existsSync(path));
      expect(found, `${specifier} from ${file}`).toBeDefined();
      queue.push(found!);
    }
  }
  return { files: [...files].map((f) => f.replaceAll("\\", "/")), packages: [...packages] };
}

describe("attendance browser entry", () => {
  it("loads with no database and offers the labels", () => {
    expect(client.PIN_PATTERN.test("1234")).toBe(true);
    expect(client.PIN_RULE).toBe("A PIN is 4 to 6 digits.");
    expect(client.DAY_PARTS).toEqual(["FULL", "HALF"]);
    expect(client.ATTENDANCE_MESSAGES.wrongPin).toBe("That PIN is not right.");
    expect(client.ATTENDANCE_FLAG_WORDS.NO_CHECK_OUT).toBe("No check out");
    expect(client.ATTENDANCE_FLAGS).toHaveLength(4);
  });

  it("pulls in no Node modules, database code or server-only packages", () => {
    const graph = importGraph(resolve(here, "client.ts"));
    expect(graph.files.map((f) => f.split("/").pop())).toEqual(["client.ts", "labels.ts"]);
    expect(graph.packages).toEqual([]);
    for (const file of graph.files) {
      expect(file).not.toMatch(/\/generated\/|\/db\.ts$|store\.ts$/);
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/["']node:/);
      expect(source).not.toMatch(/\.\.\/db/);
    }
  });

  it("is offered by the package as @ace/core/attendance-client", () => {
    const manifest = JSON.parse(readFileSync(resolve(here, "../../package.json"), "utf8")) as {
      exports: Record<string, string>;
    };
    expect(manifest.exports["./attendance-client"]).toBe("./src/attendance/client.ts");
  });
});
