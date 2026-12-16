import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, manager } from "../quotes/test-helpers";
import { getBusinessReport } from "./business";
import type { ReportsStore } from "./store";

// A store that fails the test if anything is read: the role check must come first.
const untouchable = new Proxy({} as ReportsStore, {
  get() {
    throw new Error("The store was read before the role check.");
  },
});

describe("the business report is owner only", () => {
  it("refuses a manager before reading anything", async () => {
    await expect(
      getBusinessReport(untouchable, manager, { month: "2099-11" }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("refuses crew before reading anything", async () => {
    await expect(getBusinessReport(untouchable, crew, { month: "2099-11" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });
});
