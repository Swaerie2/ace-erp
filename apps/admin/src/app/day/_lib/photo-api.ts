// The phone's calls to the photo routes. Browser only. Shows only the server's own fixed words, or these.

import type { PhotoPhaseValue } from "@ace/core/jobs-client";
import { HANDOVER_ENDED } from "../words";
import type { SendResult, Shrunk } from "./upload-queue";

const NO_SIGNAL = "The photo could not be sent. Check the signal.";
const NOT_SAVED = "The photo could not be saved. Try again.";
const NOT_REMOVED = "The photo could not be removed. Try again.";

async function errorWords(response: Response, fallback: string): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
      return body.error;
    }
  } catch {
    // Not JSON: the fixed words below.
  }
  return fallback;
}

const photosUrl = (visitId: string) => `/api/day/visits/${encodeURIComponent(visitId)}/photos`;

/** Sends one photo (both sizes) and says what happened. */
export async function sendPhoto(
  visitId: string,
  photo: { id: string; phase: PhotoPhaseValue; unitId: string | null } & Shrunk,
  signal: AbortSignal,
): Promise<SendResult> {
  const form = new FormData();
  form.append("photoId", photo.id);
  form.append("phase", photo.phase);
  form.append("unitId", photo.unitId ?? "");
  form.append("full", photo.full, "photo.jpg");
  form.append("thumb", photo.thumb, "photo-small.jpg");
  let response: Response;
  try {
    response = await fetch(photosUrl(visitId), {
      method: "POST",
      body: form,
      signal,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    if (signal.aborted) return { kind: "aborted" };
    return { kind: "transient", error: NO_SIGNAL };
  }
  if (response.ok) return { kind: "stored" };
  // Nobody is signed in any more: on a handed-over phone, the hand-over has ended.
  if (response.status === 401) return { kind: "ended", error: HANDOVER_ENDED };
  const error = await errorWords(response, NOT_SAVED);
  if (response.status === 410) return { kind: "removed", error };
  if (response.status === 409) return { kind: "retake", error };
  if (response.status >= 500 || response.status === 408 || response.status === 429) {
    return { kind: "transient", error };
  }
  return { kind: "refused", error };
}

/** Removes a photo from the job. Null when done (or already gone), else the words to show. */
export async function removePhotoRemote(visitId: string, photoId: string): Promise<string | null> {
  let response: Response;
  try {
    response = await fetch(`${photosUrl(visitId)}?photoId=${encodeURIComponent(photoId)}`, {
      method: "DELETE",
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    return NOT_REMOVED;
  }
  return response.ok ? null : errorWords(response, NOT_REMOVED);
}
