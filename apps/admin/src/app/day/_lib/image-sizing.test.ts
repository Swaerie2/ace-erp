import { PHOTO_TARGET_EDGE, THUMB_EDGE } from "@ace/core/jobs-client";
import { describe, expect, it } from "vitest";
import { encodeWithin, fitWithin, JPEG_QUALITIES } from "./image-sizing";

describe("fitWithin", () => {
  it("shrinks a wide picture to the long edge", () => {
    expect(fitWithin(4000, 3000, PHOTO_TARGET_EDGE)).toEqual({ width: 1600, height: 1200 });
  });

  it("shrinks a tall picture to the long edge", () => {
    expect(fitWithin(3024, 4032, PHOTO_TARGET_EDGE)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(3024, 4032, THUMB_EDGE)).toEqual({ width: 360, height: 480 });
  });

  it("never makes a small picture larger", () => {
    expect(fitWithin(800, 600, PHOTO_TARGET_EDGE)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(1600, 1600, PHOTO_TARGET_EDGE)).toEqual({ width: 1600, height: 1600 });
  });

  it("keeps very thin pictures at least 1 pixel and within the edge", () => {
    expect(fitWithin(10000, 3, THUMB_EDGE)).toEqual({ width: 480, height: 1 });
    expect(fitWithin(1601, 1600, PHOTO_TARGET_EDGE).width).toBeLessThanOrEqual(1600);
  });

  it.each([
    [0, 100],
    [100, 0],
    [-1, 100],
    [Number.NaN, 100],
    [Number.POSITIVE_INFINITY, 100],
  ])("refuses a picture of %s x %s", (w, h) => {
    expect(() => fitWithin(w, h, 1600)).toThrow();
  });
});

describe("encodeWithin", () => {
  it("keeps the highest quality that fits", async () => {
    const tried: number[] = [];
    const result = await encodeWithin(async (q) => {
      tried.push(q);
      return { size: Math.round(q * 1000), q };
    }, 700);
    expect(result?.q).toBe(0.7);
    expect(tried).toEqual([0.85, 0.78, 0.7]);
  });

  it("gives null when nothing fits", async () => {
    expect(await encodeWithin(async () => ({ size: 5000 }), 100)).toBeNull();
  });

  it("does not accept an empty result", async () => {
    expect(await encodeWithin(async () => ({ size: 0 }), 100)).toBeNull();
  });

  it("steps down from high to low quality", () => {
    const sorted = [...JPEG_QUALITIES].sort((a, b) => b - a);
    expect(JPEG_QUALITIES).toEqual(sorted);
  });
});
