import {
  inTx,
  JOB_MESSAGES,
  PHOTO_MESSAGES,
  removePhoto,
  supabasePhotoStorage,
  uploadVisitPhoto,
} from "@ace/core";
import { z } from "zod";
import { DAY_API_WORDS, errorJson, json, photoFailure, refuseOtherOrigin } from "@/lib/day-api";
import {
  contentLengthProblem,
  readLimitedBody,
  UPLOAD_MAX_BYTES,
  UPLOAD_WORDS,
  uploadFieldsFrom,
  type UploadFieldProblem,
} from "@/lib/day-requests";
import { findJobActor } from "@/lib/job-actor";

// Photos of a job from the day screens: POST adds one, DELETE removes one. Used by a handed-over phone (its
// field cookie) and by signed-in staff alike; who is asking is worked out here on every request, and core
// checks again that they may change this job today. The proxy does not redirect this address to /login.

type Params = { params: Promise<{ visitId: string }> };

const isUuid = (value: unknown): value is string =>
  typeof value === "string" && z.uuid().safeParse(value).success;

const FIELD_WORDS: Record<UploadFieldProblem, string> = {
  photoId: PHOTO_MESSAGES.retake,
  phase: PHOTO_MESSAGES.choosePhase,
  unitId: JOB_MESSAGES.unitNotFound,
  files: UPLOAD_WORDS.unreadable,
};

/** Adds a photo: a multipart form with photoId, phase, unitId, and the files full and thumb. */
export async function POST(request: Request, { params }: Params) {
  const refused = refuseOtherOrigin(request);
  if (refused) return refused;
  const size = contentLengthProblem(request.headers.get("content-length"), UPLOAD_MAX_BYTES);
  if (size === "too large") return errorJson(PHOTO_MESSAGES.tooLarge, 413);
  if (size === "invalid") return errorJson(UPLOAD_WORDS.unreadable, 400);

  const { visitId } = await params;
  if (!isUuid(visitId)) return errorJson(JOB_MESSAGES.jobNotFound, 404);
  const who = await findJobActor();
  if (!who) return errorJson(DAY_API_WORDS.signedOut, 401);

  const body = await readLimitedBody(request.body, UPLOAD_MAX_BYTES);
  if (!body) return errorJson(PHOTO_MESSAGES.tooLarge, 413);
  let form: FormData;
  try {
    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("multipart/form-data")) throw new Error("Not a form.");
    form = await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    return errorJson(UPLOAD_WORDS.unreadable, 400);
  }
  const parsed = uploadFieldsFrom(form);
  // A photo id that cannot be used is answered like core's "take it again" (409): a new photo, a new id.
  if (!parsed.ok) {
    return errorJson(FIELD_WORDS[parsed.problem], parsed.problem === "photoId" ? 409 : 400);
  }
  const { fields } = parsed;

  try {
    const outcome = await uploadVisitPhoto(
      { runTx: inTx, storage: supabasePhotoStorage() },
      who,
      visitId,
      {
        photoId: fields.photoId,
        phase: fields.phase,
        unitId: fields.unitId,
        full: new Uint8Array(await fields.full.arrayBuffer()),
        thumb: new Uint8Array(await fields.thumb.arrayBuffer()),
      },
    );
    return json({ outcome, photoId: fields.photoId });
  } catch (error) {
    return photoFailure(error, "A job photo could not be uploaded.");
  }
}

/** Removes a photo from a job that is not completed: `?photoId=<id>`. Removing one that is gone is fine. */
export async function DELETE(request: Request, { params }: Params) {
  const refused = refuseOtherOrigin(request);
  if (refused) return refused;
  const { visitId } = await params;
  if (!isUuid(visitId)) return errorJson(JOB_MESSAGES.jobNotFound, 404);
  const photoId = new URL(request.url).searchParams.get("photoId");
  if (!isUuid(photoId)) return errorJson(DAY_API_WORDS.failed, 400);
  const who = await findJobActor();
  if (!who) return errorJson(DAY_API_WORDS.signedOut, 401);
  try {
    await inTx((tx) => removePhoto(tx, who, visitId, photoId));
    return json({ removed: true });
  } catch (error) {
    return photoFailure(error, "A job photo could not be removed.", DAY_API_WORDS.failed);
  }
}
