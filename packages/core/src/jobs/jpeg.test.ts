import { describe, expect, it } from "vitest";
import { DomainError } from "../customers/access";
import { cleanJpeg } from "./jpeg";
import { PHOTO_MAX_BYTES, PHOTO_MAX_EDGE } from "./photo-rules";

const UNUSABLE = "That is not a photo we can use.";
const TOO_LARGE = "That photo is too large.";

// Small hand-built files: the markers and lengths are real, the picture data is made up.
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const word = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const segment = (marker: number, payload: number[]): number[] => [
  0xff,
  marker,
  ...word(payload.length + 2),
  ...payload,
];
const frame = (width: number, height: number, marker = 0xc0): number[] =>
  segment(marker, [8, ...word(height), ...word(width), 1, 1, 0x11, 0]);

const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];
const JFIF = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const EXIF = segment(0xe1, [...ascii("Exif"), 0, 0, ...ascii("ZZ E2E gps position")]);
const COMMENT = segment(0xfe, ascii("ZZ E2E camera comment"));
const DQT = segment(0xdb, [0, ...new Array<number>(64).fill(1)]);
const DHT = segment(0xc4, [0, 1, ...new Array<number>(15).fill(0), 0]);
const DRI = segment(0xdd, [0, 4]);
const SOS = segment(0xda, [1, 1, 0, 0, 63, 0]);
/** Picture data with a stuffed FF and a restart marker, both of which belong to the scan. */
const DATA = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78];

const bytes = (...parts: number[][]): Uint8Array => new Uint8Array(parts.flat());
const PLAIN = [SOI, JFIF, DQT, frame(640, 480), DHT, DRI, SOS, DATA, EOI];
const plain = bytes(...PLAIN);
const clean = (input: Uint8Array) => cleanJpeg(input, PHOTO_MAX_BYTES);

const has = (haystack: Uint8Array, needle: string): boolean =>
  Buffer.from(haystack).includes(Buffer.from(needle, "latin1"));

function refusal(input: Uint8Array, max = PHOTO_MAX_BYTES): string {
  try {
    cleanJpeg(input, max);
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    return (error as Error).message;
  }
  return "accepted";
}

describe("cleanJpeg on a good photo", () => {
  it("reads the size and keeps a photo without extras exactly as it was", () => {
    const result = clean(plain);
    expect(result.width).toBe(640);
    expect(result.height).toBe(480);
    expect(result.bytes).toEqual(plain);
  });

  it("returns a copy and leaves the input alone", () => {
    const input = bytes(...PLAIN);
    const result = clean(input);
    result.bytes[0] = 0;
    expect(input).toEqual(plain);
  });

  it("reads a Node buffer that is a window into a larger one", () => {
    const padded = Buffer.from([1, 2, 3, ...plain, 4, 5]);
    const result = clean(padded.subarray(3, 3 + plain.length));
    expect(new Uint8Array(result.bytes)).toEqual(plain);
  });

  it("removes EXIF data, where the location and camera details are", () => {
    const input = bytes(SOI, JFIF, EXIF, DQT, frame(640, 480), DHT, DRI, SOS, DATA, EOI);
    const result = clean(input);
    expect(has(result.bytes, "Exif")).toBe(false);
    expect(has(result.bytes, "ZZ E2E")).toBe(false);
    expect(result.bytes).toEqual(plain);
  });

  it("removes every APP1 to APP15 segment and comments, and keeps the JFIF header", () => {
    const extras: number[][] = [];
    for (let marker = 0xe1; marker <= 0xef; marker += 1) {
      extras.push(segment(marker, ascii("ZZ E2E hidden")));
    }
    const input = bytes(
      SOI,
      JFIF,
      extras.flat(),
      COMMENT,
      DQT,
      frame(640, 480),
      EXIF,
      DHT,
      DRI,
      COMMENT,
      SOS,
      DATA,
      EOI,
    );
    const result = clean(input);
    expect(result.bytes).toEqual(plain);
    expect(has(result.bytes, "JFIF")).toBe(true);
  });

  it("cuts anything after the end marker", () => {
    const input = bytes(...PLAIN, ascii("ZZ E2E trailing"), EXIF, SOI, EOI);
    expect(clean(input).bytes).toEqual(plain);
  });

  it("keeps every scan of a progressive photo and removes extras between them", () => {
    const first = [SOI, DQT, frame(800, 600, 0xc2), DHT, SOS, DATA];
    const second = [DHT, SOS, DATA, EOI];
    const result = clean(bytes(...first, COMMENT, EXIF, ...second));
    expect(result.bytes).toEqual(bytes(...first, ...second));
    expect(result).toMatchObject({ width: 800, height: 600 });
  });

  it("drops padding bytes before a marker", () => {
    const input = bytes(SOI, [0xff, 0xff], JFIF, DQT, frame(640, 480), DHT, DRI, SOS, DATA);
    const padded = bytes([...input], [0xff, 0xff], EOI);
    expect(clean(padded).bytes).toEqual(plain);
  });

  it("accepts the longest allowed side", () => {
    const input = bytes(SOI, DQT, frame(PHOTO_MAX_EDGE, 1), DHT, SOS, DATA, EOI);
    expect(clean(input)).toMatchObject({ width: PHOTO_MAX_EDGE, height: 1 });
  });
});

describe("cleanJpeg and APP0", () => {
  /** The photo of PLAIN with `app0` where its JFIF header was. */
  const withApp0 = (...app0: number[][]) => bytes(SOI, ...app0, ...PLAIN.slice(2));
  const without = withApp0();
  /** Identifier, version 1.2, dots per inch, 72 by 72. */
  const HEADER = [...ascii("JFIF"), 0, 1, 2, 1, 0, 72, 0, 72];
  const PLAIN_HEADER = segment(0xe0, [...HEADER, 0, 0]);
  /** A thumbnail extension holding a small JPEG with its own location data. */
  const JFXX = segment(0xe0, [...ascii("JFXX"), 0, 0x10, ...SOI, ...EXIF, ...EOI]);

  it("drops a JFXX segment and the thumbnail inside it", () => {
    const result = clean(withApp0(JFIF, JFXX));
    expect(result.bytes).toEqual(plain);
    expect(has(result.bytes, "JFXX")).toBe(false);
    expect(has(result.bytes, "ZZ E2E")).toBe(false);
  });

  it("drops an APP0 that is not JFIF", () => {
    for (const payload of [
      ascii("ZZ E2E hidden text"),
      ascii("JFIFZZ E2E hidden text"),
      ascii("jfif ZZ E2E hidden"),
      [],
    ]) {
      expect(clean(withApp0(segment(0xe0, payload))).bytes).toEqual(without);
    }
  });

  it("cuts a JFIF thumbnail away, sets its size to nothing and rewrites the length", () => {
    const thumbnail = ascii("ZZ E2E thumb");
    const result = clean(withApp0(segment(0xe0, [...HEADER, 2, 2, ...thumbnail])));
    expect(result.bytes).toEqual(withApp0(PLAIN_HEADER));
    expect([...result.bytes.slice(2, 6)]).toEqual([0xff, 0xe0, 0x00, 0x10]);
    expect([...result.bytes.slice(18, 20)]).toEqual([0, 0]);
    expect(has(result.bytes, "ZZ E2E")).toBe(false);
  });

  it("cuts anything else that follows the JFIF header", () => {
    const padded = segment(0xe0, [...HEADER, 0, 0, ...ascii("ZZ E2E extra")]);
    expect(clean(withApp0(padded)).bytes).toEqual(withApp0(PLAIN_HEADER));
  });

  it("completes a JFIF header that stops before the thumbnail size", () => {
    expect(clean(withApp0(segment(0xe0, HEADER))).bytes).toEqual(withApp0(PLAIN_HEADER));
  });

  it("drops a JFIF segment too short to hold the header", () => {
    for (let length = 5; length < HEADER.length; length += 1) {
      expect(clean(withApp0(segment(0xe0, HEADER.slice(0, length)))).bytes).toEqual(without);
    }
    const short = segment(0xe0, HEADER.slice(0, 7));
    expect(clean(withApp0(short, PLAIN_HEADER)).bytes).toEqual(withApp0(PLAIN_HEADER));
  });

  it("keeps only the first JFIF segment", () => {
    const second = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, ...ascii("ZZE2"), 0, 0]);
    expect(clean(withApp0(PLAIN_HEADER, second)).bytes).toEqual(withApp0(PLAIN_HEADER));
    const apart = bytes(SOI, PLAIN_HEADER, DQT, second, ...PLAIN.slice(3));
    expect(clean(apart).bytes).toEqual(withApp0(PLAIN_HEADER));
  });

  it("drops every APP0 between scans", () => {
    const first = [SOI, DQT, frame(800, 600, 0xc2), DHT, SOS, DATA];
    const second = [DHT, SOS, DATA, EOI];
    const result = clean(bytes(...first, PLAIN_HEADER, JFXX, ...second));
    expect(result.bytes).toEqual(bytes(...first, ...second));
    const headed = [SOI, PLAIN_HEADER, ...first.slice(1)];
    expect(clean(bytes(...headed, PLAIN_HEADER, ...second)).bytes).toEqual(
      bytes(...headed, ...second),
    );
  });
});

describe("cleanJpeg refusals", () => {
  const withFrame = (f: number[]) => bytes(SOI, DQT, f, DHT, SOS, DATA, EOI);

  it("refuses a PNG", () => {
    const png = bytes([0x89], ascii("PNG"), [0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], ascii("IHDR"));
    expect(refusal(png)).toBe(UNUSABLE);
  });

  it("refuses nothing, too little and a bare start and end", () => {
    for (const input of [bytes(), bytes([0xff]), bytes(SOI), bytes(SOI, EOI)]) {
      expect(refusal(input)).toBe(UNUSABLE);
    }
  });

  it("refuses a file that does not start with the start marker", () => {
    expect(refusal(bytes([0], ...PLAIN))).toBe(UNUSABLE);
  });

  it("refuses a truncated segment", () => {
    expect(refusal(bytes(SOI, JFIF.slice(0, 8)))).toBe(UNUSABLE);
    expect(refusal(bytes(SOI, DQT, [0xff, 0xc0, 0x00]))).toBe(UNUSABLE);
    expect(refusal(bytes(SOI, DQT, frame(640, 480).slice(0, 6)))).toBe(UNUSABLE);
  });

  it("refuses a length that runs past the end of the file", () => {
    const huge = bytes(SOI, [0xff, 0xe1, 0xff, 0xff], ascii("Exif"), EOI);
    expect(refusal(huge)).toBe(UNUSABLE);
    expect(refusal(bytes(SOI, [0xff, 0xdb, 0x7f, 0xff], ...PLAIN.slice(1)))).toBe(UNUSABLE);
  });

  it("refuses a length too small to hold itself", () => {
    for (const length of [0, 1]) {
      expect(refusal(bytes(SOI, [0xff, 0xdb, 0, length], ...PLAIN.slice(1)))).toBe(UNUSABLE);
    }
  });

  it("refuses a photo without a frame header, without a scan, or with the scan first", () => {
    expect(refusal(bytes(SOI, DQT, DHT, SOS, DATA, EOI))).toBe(UNUSABLE);
    expect(refusal(bytes(SOI, DQT, frame(640, 480), DHT, EOI))).toBe(UNUSABLE);
    expect(refusal(bytes(SOI, DQT, SOS, DATA, frame(640, 480), EOI))).toBe(UNUSABLE);
  });

  it("refuses an empty scan", () => {
    expect(refusal(bytes(SOI, DQT, frame(640, 480), SOS, EOI))).toBe(UNUSABLE);
    expect(refusal(bytes(SOI, DQT, frame(640, 480), SOS, [0xff], EOI))).toBe(UNUSABLE);
  });

  it("refuses a file that does not end with the end marker", () => {
    expect(refusal(bytes(...PLAIN.slice(0, -1)))).toBe(UNUSABLE);
    expect(refusal(bytes(...PLAIN.slice(0, -1), [0xff]))).toBe(UNUSABLE);
  });

  it("refuses a width or height of nothing or over the limit", () => {
    for (const [width, height] of [
      [0, 480],
      [640, 0],
      [PHOTO_MAX_EDGE + 1, 480],
      [640, PHOTO_MAX_EDGE + 1],
      [65535, 65535],
    ] as const) {
      expect(refusal(withFrame(frame(width, height)))).toBe(UNUSABLE);
    }
  });

  it("refuses a frame header of the wrong shape, or two of them", () => {
    expect(refusal(withFrame(segment(0xc0, [8, 0, 10, 0, 10])))).toBe(UNUSABLE);
    expect(refusal(withFrame(segment(0xc0, [8, 0, 10, 0, 10, 0])))).toBe(UNUSABLE);
    expect(refusal(withFrame(segment(0xc0, [8, 0, 10, 0, 10, 3, 1, 0x11, 0])))).toBe(UNUSABLE);
    expect(refusal(withFrame([...frame(10, 10), ...frame(4000, 4000)]))).toBe(UNUSABLE);
  });

  it("refuses markers it does not know, a second start and loose bytes between segments", () => {
    for (const extra of [
      segment(0xf0, ascii("ZZ E2E")),
      segment(0x02, ascii("ZZ E2E")),
      segment(0xde, [0, 0]),
      SOI,
      [0xff, 0xd0],
      [0xff, 0x00, 0x00, 0x02],
      ascii("ZZ"),
    ]) {
      expect(refusal(bytes(SOI, extra, ...PLAIN.slice(1)))).toBe(UNUSABLE);
    }
  });

  it("refuses every shortened copy of a good photo", () => {
    const input = bytes(SOI, JFIF, EXIF, DQT, frame(640, 480), DHT, DRI, SOS, DATA, EOI);
    for (let length = 0; length < input.length; length += 1) {
      expect(refusal(input.slice(0, length)), `first ${length} bytes`).toBe(UNUSABLE);
    }
  });

  it("only ever accepts or refuses a damaged photo, never breaks", () => {
    const input = bytes(SOI, JFIF, EXIF, DQT, frame(640, 480), DHT, DRI, SOS, DATA, EOI);
    for (let at = 0; at < input.length; at += 1) {
      for (const value of [0x00, 0x01, 0xd8, 0xd9, 0xda, 0xff]) {
        const damaged = input.slice();
        damaged[at] = value;
        expect([UNUSABLE, "accepted"]).toContain(refusal(damaged));
      }
    }
  });
});

describe("cleanJpeg size limit", () => {
  it("accepts a photo exactly at the limit and refuses one byte more", () => {
    expect(refusal(plain, plain.length)).toBe("accepted");
    expect(refusal(plain, plain.length - 1)).toBe(TOO_LARGE);
  });

  it("measures what was sent, before anything is removed", () => {
    const input = bytes(SOI, EXIF, ...PLAIN.slice(1));
    expect(refusal(input, plain.length)).toBe(TOO_LARGE);
  });

  it("refuses an oversize file without reading it", () => {
    expect(refusal(new Uint8Array(PHOTO_MAX_BYTES + 1))).toBe(TOO_LARGE);
  });
});
