import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The manager must never receive commission data. Two guards: the customer action and card are owner only,
// and no file outside the places below uses a commission function at all.

const SRC = join(__dirname, "..", "..", ".."); // apps/admin/src
const customers = __dirname;
const text = (file: string): string => readFileSync(file, "utf8");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

describe("brought in by is owner only", () => {
  it("setBroughtByAction starts with an owner check", () => {
    const source = text(join(customers, "actions.ts"));
    const start = source.indexOf("export async function setBroughtByAction");
    expect(start).toBeGreaterThan(-1);
    const rest = source.slice(start + 10);
    const next = rest.indexOf("export async function");
    const body = next === -1 ? rest : rest.slice(0, next);
    expect(body).toContain('requireStaff(["OWNER"])');
    expect(body).not.toMatch(/MANAGEMENT|MANAGER/);
  });

  it("the customer page shows the card to the owner only", () => {
    const page = text(join(customers, "[id]", "page.tsx"));
    // Anchored to the card's own conditional: `{staff.role === "OWNER" [&& ...] ? ( <div> <BroughtByCard`.
    // No `||` is allowed in the condition, and the card must be rendered exactly once.
    expect(page).toMatch(
      /\{\s*staff\.role === "OWNER"(?:\s*&&(?:(?!\|\|)[^{}?])*)?\s*\?\s*\(\s*<div[^>]*>\s*<BroughtByCard/,
    );
    expect(page.match(/<BroughtByCard/g)).toHaveLength(1);
  });
});

describe("commission functions are used in the owner's places only", () => {
  const COMMISSION_CALLS =
    /\b(getBroughtBy|setBroughtBy|listCommissionStaff|getCommissionSettings|updateCommissionSettings|ensureCommissionStatements|listCommissionStatements|getCommissionStatement|approveStatement|markStatementPaid|reopenStatement|loadCommissionStatementDocument)\b/;
  const allowed = (file: string): boolean => {
    const rel = file.slice(SRC.length + 1).replaceAll("\\", "/");
    return (
      rel.startsWith("app/(staff)/wages/") ||
      rel === "app/(staff)/customers/actions.ts" ||
      rel === "app/(staff)/customers/[id]/brought-by-card.tsx" ||
      rel.startsWith("lib/commission-") ||
      rel === "app/(staff)/customers/commission-owner-only.test.ts"
    );
  };

  it("finds the source files", () => {
    expect(files(SRC).length).toBeGreaterThan(50);
  });

  for (const file of files(SRC).filter((f) => /\.(ts|tsx)$/.test(f))) {
    if (allowed(file)) continue;
    const rel = file.slice(SRC.length + 1);
    it(`${rel} does not use commission functions`, () => {
      expect(text(file)).not.toMatch(COMMISSION_CALLS);
    });
  }
});
