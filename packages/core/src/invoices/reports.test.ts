import { describe, expect, it } from "vitest";
import { ForbiddenError, type Actor } from "../customers/access";
import { countWaitingReports } from "./reports";

const manager: Actor = { id: "11111111-1111-4111-8111-111111111111", role: "MANAGER" };
const crew: Actor = { id: "22222222-2222-4222-8222-222222222222", role: "CREW" };

function fakeStore() {
  const calls: unknown[] = [];
  const store = {
    paymentReport: {
      count: async (args: unknown) => {
        calls.push(args);
        return 3;
      },
      findMany: async () => {
        throw new Error("a count must not list rows");
      },
    },
  };
  return { store: store as never, calls };
}

describe("countWaitingReports", () => {
  it("is a single count query for waiting reports (cheap enough for the staff menu)", async () => {
    const { store, calls } = fakeStore();
    expect(await countWaitingReports(store, manager)).toBe(3);
    expect(calls).toEqual([{ where: { status: "WAITING" } }]);
  });

  it("refuses crew before touching the database", async () => {
    const { store, calls } = fakeStore();
    await expect(countWaitingReports(store, crew)).rejects.toBeInstanceOf(ForbiddenError);
    expect(calls).toEqual([]);
  });
});
