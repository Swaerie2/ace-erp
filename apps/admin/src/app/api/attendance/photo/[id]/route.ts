import { getDb, MANAGEMENT, readSelfie, supabaseAttendanceStorage } from "@ace/core";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { findStaff } from "@/lib/auth";

type Params = { params: Promise<{ id: string }> };

// A selfie is private: never cached by the browser or a shared cache, and never sniffed as another type.
const PRIVATE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

const HEADERS = {
  ...PRIVATE,
  "Content-Type": "image/jpeg",
  "Content-Disposition": "inline",
} as const;

const status = (code: number): Response => new Response(null, { status: code, headers: PRIVATE });

/** A check-in selfie, for the owner and the manager only. 404 for anything that cannot be shown. */
export async function GET(_request: Request, { params }: Params) {
  const staff = await findStaff();
  if (!staff || !MANAGEMENT.includes(staff.role)) return status(401);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return status(404);
  try {
    const bytes = await readSelfie(getDb(), supabaseAttendanceStorage(), await toActor(staff), id);
    if (bytes === null) return status(404);
    return new Response(new Uint8Array(bytes), { headers: HEADERS });
  } catch {
    console.error("A check-in selfie could not be read.");
    return status(503);
  }
}
