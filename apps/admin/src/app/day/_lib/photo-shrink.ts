// Shrinks a photo from the camera on the phone before it is uploaded: the full picture (long edge 1600,
// at most 1 MB) and a small one (long edge 480). Browser only.
//
// The picture is redrawn with the camera's rotation applied (`imageOrientation: "from-image"`), because the
// server removes every kind of metadata, rotation included: without this a photo taken upright could show
// on its side.

import {
  PHOTO_MAX_BYTES,
  PHOTO_TARGET_EDGE,
  THUMB_EDGE,
  THUMB_MAX_BYTES,
} from "@ace/core/jobs-client";
import { encodeWithin, fitWithin } from "./image-sizing";

export const SHRINK_WORDS = {
  unreadable: "That photo could not be read. Take it again.",
  tooLarge: "That photo is too large.",
} as const;

export type ShrunkPhoto = { full: Blob; thumb: Blob };

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(SHRINK_WORDS.unreadable))),
      "image/jpeg",
      quality,
    );
  });
}

async function drawAt(bitmap: ImageBitmap, maxEdge: number, maxBytes: number): Promise<Blob> {
  const size = fitWithin(bitmap.width, bitmap.height, maxEdge);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(SHRINK_WORDS.unreadable);
  // A white page behind the picture, so a see-through image does not turn black as a JPEG.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, size.width, size.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  try {
    const blob = await encodeWithin((quality) => toJpeg(canvas, quality), maxBytes);
    if (!blob) throw new Error(SHRINK_WORDS.tooLarge);
    return blob;
  } finally {
    // Let the phone free the memory at once: camera pictures are large.
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** The two JPEG files for one camera picture. Throws an Error with plain words when it cannot be done. */
export async function shrinkPhoto(file: Blob): Promise<ShrunkPhoto> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(SHRINK_WORDS.unreadable);
  }
  try {
    const full = await drawAt(bitmap, PHOTO_TARGET_EDGE, PHOTO_MAX_BYTES);
    const thumb = await drawAt(bitmap, THUMB_EDGE, THUMB_MAX_BYTES);
    return { full, thumb };
  } catch (error) {
    if (error instanceof Error && error.message === SHRINK_WORDS.tooLarge) throw error;
    throw new Error(SHRINK_WORDS.unreadable);
  } finally {
    bitmap.close();
  }
}
