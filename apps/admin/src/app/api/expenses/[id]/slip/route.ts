import {
  DomainError,
  ForbiddenError,
  getDb,
  inTx,
  MANAGEMENT,
  readExpenseSlip,
  setExpenseSlip,
  supabaseExpenseSlipStorage,
} from "@ace/core";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { findStaff } from "@/lib/auth";
import { DAY_API_WORDS, errorJson, json, refuseOtherOrigin } from "@/lib/day-api";
import { EXPENSE_API_WORDS, expenseStatus, photoFrom, readExpenseForm } from "@/lib/expense-api";

type Params = { params: Promise<{ id: string }> };

// A slip is private: never cached by the browser or a shared cache, and never sniffed as another type.
const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const HEADERS = {
  ...PRIVATE,
  "Content-Type": "image/jpeg",
  "Content-Disposition": "inline",
} as const;
const status = (code: number): Response => new Response(null, { status: code, headers: PRIVATE });

/** The slip of one entry: the owner any entry, the manager his own on the day. 404 for anything else. */
export async function GET(_request: Request, { params }: Params) {
  const staff = await findStaff();
  if (!staff || !MANAGEMENT.includes(staff.role)) return status(401);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return status(404);
  try {
    const bytes = await readExpenseSlip(
      getDb(),
      supabaseExpenseSlipStorage(),
      await toActor(staff),
      id,
    );
    if (bytes === null) return status(404);
    return new Response(new Uint8Array(bytes), { headers: HEADERS });
  } catch {
    console.error("An expense slip could not be read.");
    return status(503);
  }
}

/** Adds or replaces the slip of one entry (multipart, the file in `photo`). */
export async function POST(request: Request, { params }: Params) {
  const refused = refuseOtherOrigin(request);
  if (refused) return refused;
  const staff = await findStaff();
  if (!staff || !MANAGEMENT.includes(staff.role)) return errorJson(DAY_API_WORDS.signedOut, 401);
  const { id } = await params;

  const form = await readExpenseForm(request);
  if (form instanceof Response) return form;
  const photo = photoFrom(form);
  if (!photo) return errorJson(EXPENSE_API_WORDS.unreadable, 400);

  try {
    const { replaced } = await setExpenseSlip(
      { runTx: inTx, storage: supabaseExpenseSlipStorage() },
      await toActor(staff),
      { expenseId: id, photo: new Uint8Array(await photo.arrayBuffer()) },
    );
    return json({ ok: true, replaced });
  } catch (error) {
    if (error instanceof ForbiddenError) return errorJson(DAY_API_WORDS.signedOut, 403);
    if (error instanceof DomainError) return errorJson(error.message, expenseStatus(error.message));
    console.error("An expense slip could not be saved.");
    return errorJson(EXPENSE_API_WORDS.failed, 500);
  }
}
