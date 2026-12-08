import { inflateSync } from "node:zlib";

// Test helpers for reading back a rendered PDF. Embedded fonts write text as 4-hex-digit glyph codes that
// the font's /ToUnicode map turns back into characters; standard fonts write latin1 bytes.
// The PDF writer puts every stream between "stream" + LF and LF + "endstream". The closing match must
// not also eat a CR before that LF: compressed bytes can end in 13, and dropping it loses the stream.

/** A real 40 x 40 baseline JPEG (made once with an image tool; one colour). */
export const TINY_JPEG = Uint8Array.from(
  Buffer.from(
    "/9j/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAoACgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAIE/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnQEsoAAAAAAAAAAAAAAAD//Z",
    "base64",
  ),
);

const hex = (h: string) => parseInt(h, 16);
const utf16 = (h: string) => String.fromCharCode(...(h.match(/.{4}/g) ?? []).map(hex));

function inflate(body: string): string | null {
  const m = /stream\r?\n([\s\S]*?)\nendstream/.exec(body);
  if (!m) return null;
  try {
    return inflateSync(Buffer.from(m[1] ?? "", "latin1")).toString("latin1");
  } catch {
    return null;
  }
}

/** Glyph code to text, from a ToUnicode CMap (bfchar and both bfrange forms). */
function parseCMap(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of (block[1] ?? "").matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      map.set(hex(m[1]!), utf16(m[2]!));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const ranges = (block[1] ?? "").matchAll(
      /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F]+>)/g,
    );
    for (const m of ranges) {
      const lo = hex(m[1]!);
      const hi = hex(m[2]!);
      const dst = m[3]!;
      if (dst.startsWith("[")) {
        [...dst.matchAll(/<([0-9a-fA-F]+)>/g)].forEach((x, i) => map.set(lo + i, utf16(x[1]!)));
      } else {
        const base = hex(dst.slice(1, -1));
        for (let c = lo; c <= hi; c += 1) map.set(c, String.fromCharCode(base + c - lo));
      }
    }
  }
  return map;
}

/** The text drawn on a PDF, with all whitespace removed (kerning splits words). */
export function pdfText(buffer: Buffer): string {
  const raw = buffer.toString("latin1");
  const objects = new Map<number, string>();
  for (const m of raw.matchAll(/(\d+) 0 obj\b([\s\S]*?)endobj/g))
    objects.set(Number(m[1]), m[2] ?? "");

  // Font resource name (F1, F2, ...) to its glyph map; standard fonts have none.
  const maps = new Map<string, Map<number, string>>();
  for (const dict of raw.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
    for (const ref of (dict[1] ?? "").matchAll(/\/(F\d+)\s+(\d+) 0 R/g)) {
      const font = objects.get(Number(ref[2])) ?? "";
      const toUnicode = /\/ToUnicode (\d+) 0 R/.exec(font);
      const cmap = toUnicode ? inflate(objects.get(Number(toUnicode[1])) ?? "") : null;
      if (cmap) maps.set(ref[1]!, parseCMap(cmap));
    }
  }

  let text = "";
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(m[1] ?? "", "latin1")).toString("latin1");
    } catch {
      continue;
    }
    if (!/ Tf\b/.test(body) || body.includes("begincmap")) continue;
    let current: Map<number, string> | undefined;
    for (const t of body.matchAll(/\/(F\d+)\s+[\d.]+\s+Tf|<([0-9a-fA-F]*)>/g)) {
      if (t[1]) {
        current = maps.get(t[1]);
      } else if (current) {
        for (const code of (t[2] ?? "").match(/.{4}/g) ?? []) text += current.get(hex(code)) ?? "";
      } else {
        text += Buffer.from(t[2] ?? "", "hex").toString("latin1");
      }
    }
  }
  return text.replace(/\s+/g, "");
}

export const squeeze = (value: string) => value.replace(/\s+/g, "");

export function pageCount(buffer: Buffer): number {
  return buffer.toString("latin1").match(/\/Type \/Page\b(?!s)/g)?.length ?? 0;
}

/** True when the PDF embeds a picture (an image XObject). */
export const hasImage = (buffer: Buffer) => /\/Subtype \/Image/.test(buffer.toString("latin1"));

/**
 * True when a page actually paints a picture: a content stream draws an image XObject (react-pdf names
 * them /I1, /I2, ...). Unlike hasImage, this fails when the picture is embedded but never drawn.
 */
export function drawsImage(buffer: Buffer): boolean {
  for (const m of buffer.toString("latin1").matchAll(/stream\r?\n([\s\S]*?)\nendstream/g)) {
    try {
      const body = inflateSync(Buffer.from(m[1] ?? "", "latin1")).toString("latin1");
      if (/\/I\d+\s+Do\b/.test(body)) return true;
    } catch {
      // Not a deflated stream (a picture's own bytes, for example).
    }
  }
  return false;
}
