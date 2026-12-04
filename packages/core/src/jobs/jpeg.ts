// Checks that an uploaded file really is a JPEG photo and takes out everything that says where, when or with
// what it was taken. Pure: it only reads the bytes it is given.

import { DomainError } from "../customers/access";
import { PHOTO_MAX_EDGE } from "./photo-rules";

const UNUSABLE = "That is not a photo we can use.";
const TOO_LARGE = "That photo is too large.";

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const DHT = 0xc4;
const DAC = 0xcc;
const DQT = 0xdb;
const DRI = 0xdd;
const APP0 = 0xe0;
const APP15 = 0xef;
const COM = 0xfe;

/** "JFIF" and a zero byte, the identifier that starts the one APP0 segment worth keeping. */
const JFIF = [0x4a, 0x46, 0x49, 0x46, 0x00];
/** Identifier (5), version (2), units (1), X and Y density (2 each). */
const JFIF_HEADER = 12;

/** C0 to CF are frame headers, except the Huffman table (C4), a reserved one (C8) and DAC (CC). */
const isFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== DHT && marker !== 0xc8 && marker !== DAC;

/**
 * APP0 to APP15 and comments: where location, camera and other descriptive data live. Nothing here is copied
 * as it is; only a plain JFIF header is written back (see plainJfif).
 */
const isDropped = (marker: number) => (marker >= APP0 && marker <= APP15) || marker === COM;

/** What a decoder needs. Any marker in neither list means the file is refused. */
const isKept = (marker: number) => isFrame(marker) || [DHT, DAC, DQT, DRI, SOS].includes(marker);

const refused = () => new DomainError(UNUSABLE);

function byteAt(bytes: Uint8Array, at: number): number {
  const value = bytes[at];
  if (value === undefined) throw refused();
  return value;
}

const wordAt = (bytes: Uint8Array, at: number): number =>
  byteAt(bytes, at) * 256 + byteAt(bytes, at + 1);

/** The width and height from the frame header segment that starts at `at` and is `length` long. */
function frameSize(bytes: Uint8Array, at: number, length: number) {
  // The length covers: itself (2), precision (1), height (2), width (2), a count (1), 3 per component.
  const components = length >= 8 ? byteAt(bytes, at + 9) : 0;
  if (components < 1 || length !== 8 + 3 * components) throw refused();
  const height = wordAt(bytes, at + 5);
  const width = wordAt(bytes, at + 7);
  if ([width, height].some((side) => side < 1 || side > PHOTO_MAX_EDGE)) throw refused();
  return { width, height };
}

/**
 * The APP0 segment at `at` rewritten as a JFIF header with no thumbnail (a thumbnail, like anything after the
 * header, could carry its own metadata). Null when it is not JFIF or is too short to hold the header.
 */
function plainJfif(bytes: Uint8Array, at: number, length: number): Uint8Array | null {
  const payload = bytes.subarray(at + 4, at + 2 + length);
  if (payload.length < JFIF_HEADER || JFIF.some((value, i) => payload[i] !== value)) return null;
  const header = payload.subarray(0, JFIF_HEADER);
  // The length counts itself (2), the header, and a thumbnail width and height of 0.
  return new Uint8Array([0xff, APP0, 0, JFIF_HEADER + 4, ...header, 0, 0]);
}

/**
 * Where the picture data starting at `from` ends. Inside it, FF 00 is a plain FF and FF D0 to FF D7 are
 * restart markers; any other marker ends it. FF bytes just before that marker are padding, not data.
 */
function endOfScan(bytes: Uint8Array, from: number): number {
  for (let at = from; at < bytes.length - 1; at += 1) {
    if (bytes[at] !== 0xff) continue;
    const next = byteAt(bytes, at + 1);
    if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
      at += 1;
    } else if (next !== 0xff) {
      let end = at;
      while (end > from && bytes[end - 1] === 0xff) end -= 1;
      return end;
    }
  }
  throw refused();
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * A copy of the photo without application (APP0 to APP15) and comment segments and without anything after the
 * end marker, with its width and height. Everything needed to decode it is kept, and so is the first JFIF
 * header before the picture data, cut down to its plain form. Throws a DomainError when the bytes are over
 * `maxBytes` (as sent) or are not a whole JPEG with sides from 1 to PHOTO_MAX_EDGE.
 */
export function cleanJpeg(
  bytes: Uint8Array,
  maxBytes: number,
): { bytes: Uint8Array; width: number; height: number } {
  if (bytes.length > maxBytes) throw new DomainError(TOO_LARGE);
  if (bytes[0] !== 0xff || bytes[1] !== SOI) throw refused();

  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let size: { width: number; height: number } | null = null;
  let scanned = false;
  let headed = false;
  let at = 2;
  // Every turn moves forward, and running off the end refuses the file.
  for (;;) {
    if (byteAt(bytes, at) !== 0xff) throw refused();
    while (bytes[at + 1] === 0xff) at += 1;
    const marker = byteAt(bytes, at + 1);

    if (marker === EOI) {
      if (size === null || !scanned) throw refused();
      kept.push(bytes.subarray(at, at + 2));
      return { bytes: join(kept), ...size };
    }
    if (!isKept(marker) && !isDropped(marker)) throw refused();

    const length = wordAt(bytes, at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > bytes.length) throw refused();
    if (isFrame(marker)) {
      // A second frame header could claim another size from the one checked here.
      if (size !== null) throw refused();
      size = frameSize(bytes, at, length);
    }
    if (isKept(marker)) kept.push(bytes.subarray(at, end));
    if (marker === APP0 && !headed && !scanned) {
      const header = plainJfif(bytes, at, length);
      if (header) {
        kept.push(header);
        headed = true;
      }
    }
    at = end;

    if (marker === SOS) {
      if (size === null) throw refused();
      const dataEnd = endOfScan(bytes, at);
      if (dataEnd === at) throw refused();
      kept.push(bytes.subarray(at, dataEnd));
      at = dataEnd;
      scanned = true;
    }
  }
}
