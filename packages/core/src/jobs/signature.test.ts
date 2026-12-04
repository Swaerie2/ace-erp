import { describe, expect, it } from "vitest";
import {
  SIGNATURE_HEIGHT,
  SIGNATURE_MAX_POINTS,
  SIGNATURE_MAX_STROKES,
  SIGNATURE_MESSAGES,
  SIGNATURE_MIN_POINTS,
  SIGNATURE_WIDTH,
  signatureSchema,
  strokesToPath,
} from "./signature";

/** A made-up stroke of `count` points inside the box. */
const stroke = (count: number) =>
  Array.from({ length: count }, (_, i) => [i % (SIGNATURE_WIDTH + 1), i % (SIGNATURE_HEIGHT + 1)]);

const accepts = (value: unknown) => signatureSchema.safeParse(value).success;
const messagesOf = (value: unknown) =>
  signatureSchema.safeParse(value).error?.issues.map((i) => i.message) ?? [];

describe("signature limits", () => {
  it("has the agreed values", () => {
    expect([SIGNATURE_WIDTH, SIGNATURE_HEIGHT]).toEqual([600, 200]);
    expect([SIGNATURE_MAX_STROKES, SIGNATURE_MAX_POINTS, SIGNATURE_MIN_POINTS]).toEqual([
      60, 4000, 8,
    ]);
  });
});

describe("signatureSchema", () => {
  it("accepts a normal signature and returns it unchanged", () => {
    const value = [stroke(10), [[5, 5]]];
    expect(signatureSchema.parse(value)).toEqual(value);
  });

  it("accepts the corners of the box", () => {
    const corners = [
      [0, 0],
      [600, 0],
      [0, 200],
      [600, 200],
    ];
    expect(accepts([corners, corners])).toBe(true);
  });

  it("refuses an empty signature", () => {
    expect(messagesOf([])).toContain(SIGNATURE_MESSAGES.missing);
    expect(accepts([stroke(10), []])).toBe(false);
    expect(accepts([[]])).toBe(false);
  });

  it("wants at least 8 points in total", () => {
    expect(accepts([stroke(7)])).toBe(false);
    expect(messagesOf([stroke(7)])).toEqual([SIGNATURE_MESSAGES.tooShort]);
    expect(accepts([stroke(8)])).toBe(true);
    expect(accepts([stroke(4), stroke(4)])).toBe(true);
  });

  it("allows 60 strokes and refuses 61", () => {
    expect(accepts(Array.from({ length: 60 }, () => stroke(1)))).toBe(true);
    expect(messagesOf(Array.from({ length: 61 }, () => stroke(1)))).toContain(
      SIGNATURE_MESSAGES.tooLong,
    );
  });

  it("allows 4000 points and refuses 4001, in one stroke or spread over many", () => {
    expect(accepts([stroke(4000)])).toBe(true);
    expect(messagesOf([stroke(4001)])).toContain(SIGNATURE_MESSAGES.tooLong);
    expect(accepts([stroke(2000), stroke(2000)])).toBe(true);
    expect(messagesOf([stroke(2000), stroke(2001)])).toEqual([SIGNATURE_MESSAGES.tooLong]);
  });

  it("refuses a point outside the box", () => {
    for (const point of [
      [-1, 0],
      [0, -1],
      [601, 0],
      [0, 201],
    ]) {
      expect(messagesOf([[...stroke(8), point]])).toContain(SIGNATURE_MESSAGES.unreadable);
    }
  });

  it("refuses numbers that are not whole", () => {
    for (const point of [
      [1.5, 2],
      [2, 0.1],
      [Number.NaN, 2],
      [2, Number.POSITIVE_INFINITY],
    ]) {
      expect(messagesOf([[...stroke(8), point]])).toContain(SIGNATURE_MESSAGES.unreadable);
    }
  });

  it("refuses anything that is not strokes of points", () => {
    for (const value of [
      undefined,
      null,
      "scribble",
      {},
      [stroke(8), "x"],
      [[...stroke(8), [1]]],
      [[...stroke(8), [1, 2, 3]]],
      [[...stroke(8), ["1", "2"]]],
      [[...stroke(8), { x: 1, y: 2 }]],
    ]) {
      const messages = messagesOf(value);
      expect(accepts(value), JSON.stringify(value)).toBe(false);
      expect(messages, JSON.stringify(value)).toContain(SIGNATURE_MESSAGES.unreadable);
    }
  });

  it("uses plain messages without long dashes", () => {
    for (const message of Object.values(SIGNATURE_MESSAGES)) {
      expect(message).not.toMatch(/[–—]/);
    }
  });
});

describe("strokesToPath", () => {
  it("draws each stroke as a move followed by lines", () => {
    expect(
      strokesToPath([
        [
          [10, 20],
          [30, 40],
          [50, 60],
        ],
        [
          [1, 2],
          [3, 4],
        ],
      ]),
    ).toBe("M 10 20 L 30 40 L 50 60 M 1 2 L 3 4");
  });

  it("draws a dot for a stroke of one point, staying inside the box", () => {
    expect(strokesToPath([[[10, 20]]])).toBe("M 10 20 h 1");
    expect(strokesToPath([[[600, 200]]])).toBe("M 600 200 h -1");
  });

  it("gives an empty path for no strokes and skips an empty stroke", () => {
    expect(strokesToPath([])).toBe("");
    expect(strokesToPath([[], [[1, 1]]])).toBe("M 1 1 h 1");
  });
});
