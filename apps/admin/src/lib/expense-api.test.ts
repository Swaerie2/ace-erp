import { EXPENSE_MESSAGES } from "@ace/core";
import { describe, expect, it } from "vitest";
import {
  EXPENSE_API_WORDS,
  EXPENSE_UPLOAD_MAX_BYTES,
  expenseFieldsFrom,
  expenseStatus,
  photoFrom,
  readExpenseForm,
} from "./expense-api";

const UUID = "11111111-1111-4111-8111-111111111111";

function form(entries: Record<string, string | Blob>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.append(key, value);
  return data;
}

describe("expenseFieldsFrom", () => {
  it("reads the boxes as typed, empty for anything missing", () => {
    expect(
      expenseFieldsFrom(
        form({
          categoryId: UUID,
          amount: "650.00",
          spentOn: "2099-03-10",
          supplier: "ZZ E2E Fuel Stop",
          paidWith: "CARD",
          litres: "45,5",
          note: "",
        }),
      ),
    ).toEqual({
      categoryId: UUID,
      amount: "650.00",
      spentOn: "2099-03-10",
      supplier: "ZZ E2E Fuel Stop",
      paidWith: "CARD",
      litres: "45,5",
      note: "",
    });
    expect(expenseFieldsFrom(form({}))).toEqual({
      categoryId: "",
      amount: "",
      spentOn: "",
      supplier: "",
      paidWith: "",
      litres: "",
      note: "",
    });
  });
});

describe("photoFrom", () => {
  it("takes a file with something in it, and nothing else", () => {
    const file = new File([new Uint8Array([1, 2])], "slip.jpg", { type: "image/jpeg" });
    expect(photoFrom(form({ photo: file }))).toBeInstanceOf(File);
    expect(photoFrom(form({ photo: new File([], "empty.jpg") }))).toBeNull();
    expect(photoFrom(form({ photo: "text" }))).toBeNull();
    expect(photoFrom(form({}))).toBeNull();
  });
});

describe("readExpenseForm", () => {
  const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/expenses", { method: "POST", body, headers });

  it("reads a multipart form", async () => {
    const result = await readExpenseForm(post(form({ supplier: "ZZ E2E" })));
    expect(result).toBeInstanceOf(FormData);
    expect((result as FormData).get("supplier")).toBe("ZZ E2E");
  });

  it("answers 413 for a body that says it is too big, 400 for a body that is not a form", async () => {
    const big = await readExpenseForm(
      post("x", { "content-length": String(EXPENSE_UPLOAD_MAX_BYTES + 1) }),
    );
    expect((big as Response).status).toBe(413);
    const plain = await readExpenseForm(post("x", { "content-type": "text/plain" }));
    expect((plain as Response).status).toBe(400);
    expect(await (plain as Response).json()).toEqual({ error: EXPENSE_API_WORDS.unreadable });
  });
});

describe("expenseStatus", () => {
  it("gives 404 for not found, 503 for a slip that could not be stored, 400 otherwise", () => {
    expect(expenseStatus(EXPENSE_MESSAGES.expenseNotFound)).toBe(404);
    expect(expenseStatus(EXPENSE_MESSAGES.slipNotSaved)).toBe(503);
    expect(expenseStatus(EXPENSE_MESSAGES.slipNeeded)).toBe(400);
  });
});
