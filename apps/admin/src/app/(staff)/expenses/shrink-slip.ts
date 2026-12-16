// Shrinks a slip photo on the phone before it is uploaded, with the job photo shrinker: long side 1600, at
// most 1 MB, the camera's rotation applied and every kind of metadata (place, time, phone) dropped, because
// the picture is redrawn. The server checks and cleans it again. Browser only.

import { SHRINK_WORDS, shrinkPhoto } from "../../day/_lib/photo-shrink";

export const SIGNED_OUT = "You are signed out. Refresh the page and sign in again.";

export async function shrinkSlip(file: Blob): Promise<Blob> {
  return (await shrinkPhoto(file)).full;
}

/** The sentence to show when shrinking failed: the shrinker's own words, or the fallback for anything else. */
export function shrinkProblem(error: unknown, fallback: string): string {
  const words: readonly string[] = Object.values(SHRINK_WORDS);
  return error instanceof Error && words.includes(error.message) ? error.message : fallback;
}
