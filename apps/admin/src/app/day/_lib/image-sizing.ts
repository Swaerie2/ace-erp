// Pure sizing rules for shrinking a photo on the phone. Browser-safe and free of the DOM, so it can be
// tested on its own; photo-shrink.ts does the drawing.

/** Tried in order until the picture fits its byte limit. */
export const JPEG_QUALITIES: readonly number[] = [0.85, 0.78, 0.7, 0.62, 0.54, 0.46, 0.38];

/**
 * The size to draw a `width` x `height` picture at so its longest side is at most `maxEdge`, keeping its
 * shape. Never made larger; each side at least 1 pixel. Throws for a picture with no size.
 */
export function fitWithin(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  if (!(width > 0 && height > 0 && maxEdge > 0) || !Number.isFinite(width + height + maxEdge)) {
    throw new Error("A picture needs a size.");
  }
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width: Math.round(width), height: Math.round(height) };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.min(maxEdge, Math.round(width * scale))),
    height: Math.max(1, Math.min(maxEdge, Math.round(height * scale))),
  };
}

/**
 * Encodes at each quality in turn (highest first) and gives the first result of at most `maxBytes`, or null
 * when even the lowest quality is too large.
 */
export async function encodeWithin<T extends { size: number }>(
  encode: (quality: number) => Promise<T>,
  maxBytes: number,
  qualities: readonly number[] = JPEG_QUALITIES,
): Promise<T | null> {
  for (const quality of qualities) {
    const result = await encode(quality);
    if (result.size > 0 && result.size <= maxBytes) return result;
  }
  return null;
}
