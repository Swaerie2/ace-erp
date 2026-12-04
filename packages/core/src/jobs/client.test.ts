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

describe("jobs browser entry", () => {
  it("loads with no database and offers the pure rules", () => {
    expect(client.VISIT_HORIZON_DAYS).toBe(28);
    expect(client.occurrences("2026-12-01", "WEEKLY", "2026-12-01", "2026-12-08")).toHaveLength(2);
    expect(client.addMonthsToDate("2026-12-04", 1)).toBe("2027-01-04");
    expect(client.photoAddProblem([], { unitId: null, phase: "BEFORE" }, false)).toBeNull();
    expect(client.signatureSchema.safeParse([]).success).toBe(false);
    expect(client.strokesToPath([])).toBe("");
    expect(client.ROUND_FREQUENCY_LABELS.QUARTERLY).toBe("Every 3 months");
  });

  it("pulls in no Node modules, database code or server-only packages", () => {
    const graph = importGraph(resolve(here, "client.ts"));
    expect(graph.files.length).toBeGreaterThan(4);
    expect(graph.packages).toEqual(["zod"]);
    for (const file of graph.files) {
      expect(file).not.toMatch(/\/generated\/|\/db\.ts$|store\.ts$/);
    }
  });

  it("is offered by the package as @ace/core/jobs-client", () => {
    const manifest = JSON.parse(readFileSync(resolve(here, "../../package.json"), "utf8")) as {
      exports: Record<string, string>;
    };
    expect(manifest.exports["./jobs-client"]).toBe("./src/jobs/client.ts");
  });
});
