// A finger signature is stored as its pen strokes: each stroke a list of [x, y] points. Browser-safe.

import { z } from "zod";

export const SIGNATURE_WIDTH = 600;
export const SIGNATURE_HEIGHT = 200;
export const SIGNATURE_MAX_STROKES = 60;
/** Over all strokes together. */
export const SIGNATURE_MAX_POINTS = 4000;
export const SIGNATURE_MIN_POINTS = 8;

export const SIGNATURE_MESSAGES = {
  missing: "Please sign in the box.",
  tooShort: "That signature is too short. Clear it and sign again.",
  tooLong: "That signature is too long. Clear it and sign again.",
  unreadable: "That signature could not be read. Clear it and sign again.",
};

/** Strokes of [x, y] points inside the signature box. */
export type SignatureStrokes = number[][][];

const { missing, tooShort, tooLong, unreadable } = SIGNATURE_MESSAGES;

const coordinate = (max: number) =>
  z.number({ error: unreadable }).int(unreadable).min(0, unreadable).max(max, unreadable);

const point = z.tuple([coordinate(SIGNATURE_WIDTH), coordinate(SIGNATURE_HEIGHT)], {
  error: unreadable,
});

const stroke = z
  .array(point, { error: unreadable })
  .min(1, unreadable)
  .max(SIGNATURE_MAX_POINTS, tooLong);

export const signatureSchema = z
  .array(stroke, { error: unreadable })
  .min(1, missing)
  .max(SIGNATURE_MAX_STROKES, tooLong)
  .superRefine((strokes, ctx) => {
    if (strokes.length === 0) return;
    const points = strokes.reduce((total, s) => total + s.length, 0);
    if (points > SIGNATURE_MAX_POINTS) ctx.addIssue({ code: "custom", message: tooLong });
    else if (points < SIGNATURE_MIN_POINTS) ctx.addIssue({ code: "custom", message: tooShort });
  });

/**
 * The strokes as the "d" of one SVG path, to be drawn with a line and no fill. A stroke of one point
 * becomes a line one unit long, so it shows as a dot whatever the line ends look like.
 */
export function strokesToPath(strokes: SignatureStrokes): string {
  return strokes
    .flatMap((points) => {
      const [first, ...rest] = points;
      if (!first) return [];
      const start = `M ${first[0]} ${first[1]}`;
      if (rest.length === 0) return [`${start} h ${(first[0] ?? 0) < SIGNATURE_WIDTH ? 1 : -1}`];
      return [`${start} ${rest.map((p) => `L ${p[0]} ${p[1]}`).join(" ")}`];
    })
    .join(" ");
}
