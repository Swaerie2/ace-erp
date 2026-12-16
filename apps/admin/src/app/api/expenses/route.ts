import {
  createExpense,
  DomainError,
  ForbiddenError,
  inTx,
  MANAGEMENT,
  supabaseExpenseSlipStorage,
} from "@ace/core";
import { toActor } from "@/lib/actor";
import { findStaff } from "@/lib/auth";
import { DAY_API_WORDS, errorJson, json, refuseOtherOrigin } from "@/lib/day-api";
import {
  EXPENSE_API_WORDS,
  expenseFieldsFrom,
  expenseStatus,
  photoFrom,
  readExpenseForm,
} from "@/lib/expense-api";

// Logs an expense: the add form's boxes and an optional slip photo. Owner and manager; who is asking is worked
// out on every request and core checks the rest (slip rule, dates, litres). Errors are logged as fixed words.

export async function POST(request: Request) {
  const refused = refuseOtherOrigin(request);
  if (refused) return refused;
  const staff = await findStaff();
  if (!staff || !MANAGEMENT.includes(staff.role)) return errorJson(DAY_API_WORDS.signedOut, 401);

  const form = await readExpenseForm(request);
  if (form instanceof Response) return form;
  const photo = photoFrom(form);

  try {
    const { id } = await createExpense(
      { runTx: inTx, storage: supabaseExpenseSlipStorage() },
      await toActor(staff),
      {
        ...expenseFieldsFrom(form),
        photo: photo ? new Uint8Array(await photo.arrayBuffer()) : null,
      },
    );
    return json({ ok: true, id });
  } catch (error) {
    if (error instanceof ForbiddenError) return errorJson(DAY_API_WORDS.signedOut, 403);
    if (error instanceof DomainError) return errorJson(error.message, expenseStatus(error.message));
    console.error("An expense could not be saved.");
    return errorJson(EXPENSE_API_WORDS.failed, 500);
  }
}
