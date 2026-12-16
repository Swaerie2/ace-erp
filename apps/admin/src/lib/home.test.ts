import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { homePathFor } from "./home";

const APP = join(__dirname, "..", "app");

describe("where each person lands after signing in", () => {
  it("sends the owner to the Dashboard and everyone else to Customers", () => {
    expect(homePathFor("OWNER")).toBe("/dashboard");
    expect(homePathFor("MANAGER")).toBe("/customers");
    expect(homePathFor("CREW")).toBe("/customers");
  });

  it("the home page checks the sign-in first, then sends each role to its own page", () => {
    const text = readFileSync(join(APP, "(staff)", "page.tsx"), "utf8");
    const check = text.indexOf("await requireStaff()");
    expect(check).toBeGreaterThan(-1);
    expect(text.indexOf("redirect(homePathFor(staff.role))")).toBeGreaterThan(check);
    expect(text).not.toContain('redirect("/customers")');
  });

  it("signing in still goes through the home page", () => {
    const text = readFileSync(join(APP, "login", "actions.ts"), "utf8");
    expect(text).toContain('redirect("/")');
  });
});
