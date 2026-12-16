import { describe, expect, it } from "vitest";
import { memoryPhotoStorage } from "../jobs/storage";
import { EXPENSE_MESSAGES as E } from "./labels";
import { expenseSlipKey, isExpenseSlipKey, removeSlipQuietly } from "./storage";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-22222222222B";

describe("expense slip keys", () => {
  it("builds a key from two ids, in lowercase", () => {
    expect(expenseSlipKey(A, B)).toBe(`slips/${A}/${B.toLowerCase()}.jpg`);
    expect(isExpenseSlipKey(expenseSlipKey(A, B))).toBe(true);
  });

  it("refuses anything that is not an id", () => {
    expect(() => expenseSlipKey("../x", B)).toThrow(E.expenseNotFound);
    expect(() => expenseSlipKey(A, "x")).toThrow(E.expenseNotFound);
  });

  it("knows only its own keys", () => {
    for (const key of [
      `attendance/${A}.jpg`,
      `slips/${A}.jpg`,
      `slips/${A}/../${A}.jpg`,
      `slips/${A}/${A}.png`,
    ]) {
      expect(isExpenseSlipKey(key), key).toBe(false);
    }
  });

  it("removes a file quietly, even when the storage fails", async () => {
    const storage = memoryPhotoStorage();
    const key = expenseSlipKey(A, B);
    await storage.put(key, new Uint8Array([1]), "image/jpeg");
    await removeSlipQuietly(storage, key);
    expect(storage.files.size).toBe(0);
    storage.failing.remove = true;
    await expect(removeSlipQuietly(storage, key)).resolves.toBeUndefined();
  });
});
