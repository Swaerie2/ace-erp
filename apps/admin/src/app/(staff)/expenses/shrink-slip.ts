// Shrinks a slip photo on the phone before it is uploaded, with the job photo shrinker: long side 1600, at
// most 1 MB, the camera's rotation applied and every kind of metadata (place, time, phone) dropped, because
// the picture is redrawn. The server checks and cleans it again. Browser only.

import { shrinkPhoto } from "../../day/_lib/photo-shrink";

export async function shrinkSlip(file: Blob): Promise<Blob> {
  return (await shrinkPhoto(file)).full;
}
