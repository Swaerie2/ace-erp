import {
  checkIn,
  CHECK_IN_REFUSALS,
  DomainError,
  ForbiddenError,
  inTx,
  MANAGEMENT,
  supabaseAttendanceStorage,
} from "@ace/core";
import { toActor } from "@/lib/actor";
import { findStaff } from "@/lib/auth";
import { DAY_API_WORDS, errorJson, json, refuseOtherOrigin } from "@/lib/day-api";
import { contentLengthProblem, readLimitedBody, UPLOAD_WORDS } from "@/lib/day-requests";

// Checks a worker in: a multipart form with memberId, pin, teamId, lat, lng, accuracy (the last three optional)
// and the selfie file `photo`. Owner and manager only; who is asking is worked out on every request. The PIN,
// the position and the names are never logged and never put in an address; an error is logged as fixed words.

/** The selfie is shrunk on the phone to about 100 KB; this leaves room for the form's own lines. */
const MAX_BYTES = 800_000;

const numberOrNull = (value: FormDataEntryValue | null): number | null => {
  if (typeof value !== "string" || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const text = (value: FormDataEntryValue | null): string => (typeof value === "string" ? value : "");

export async function POST(request: Request) {
  const refused = refuseOtherOrigin(request);
  if (refused) return refused;
  const staff = await findStaff();
  if (!staff || !MANAGEMENT.includes(staff.role)) return errorJson(DAY_API_WORDS.signedOut, 401);

  const size = contentLengthProblem(request.headers.get("content-length"), MAX_BYTES);
  if (size === "too large") return errorJson(UPLOAD_WORDS.unreadable, 413);
  if (size === "invalid") return errorJson(UPLOAD_WORDS.unreadable, 400);
  const body = await readLimitedBody(request.body, MAX_BYTES);
  if (!body) return errorJson(UPLOAD_WORDS.unreadable, 413);
  let form: FormData;
  try {
    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("multipart/form-data")) throw new Error("Not a form.");
    form = await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    return errorJson(UPLOAD_WORDS.unreadable, 400);
  }
  const photo = form.get("photo");
  if (!(photo instanceof File)) return errorJson(UPLOAD_WORDS.unreadable, 400);

  const lat = numberOrNull(form.get("lat"));
  const lng = numberOrNull(form.get("lng"));
  const accuracy = numberOrNull(form.get("accuracy"));
  const location = lat !== null && lng !== null ? { lat, lng, accuracyMeters: accuracy } : null;

  try {
    const result = await checkIn(
      { runTx: inTx, storage: supabaseAttendanceStorage() },
      await toActor(staff),
      {
        memberId: text(form.get("memberId")),
        pin: text(form.get("pin")),
        teamId: text(form.get("teamId")),
        location,
        photo: new Uint8Array(await photo.arrayBuffer()),
      },
    );
    return result.ok
      ? json({ ok: true })
      : json({ ok: false, message: CHECK_IN_REFUSALS[result.reason] });
  } catch (error) {
    if (error instanceof ForbiddenError) return errorJson(DAY_API_WORDS.signedOut, 403);
    if (error instanceof DomainError) return errorJson(error.message, 400);
    console.error("A check in could not be saved.");
    return errorJson(DAY_API_WORDS.failed, 500);
  }
}
