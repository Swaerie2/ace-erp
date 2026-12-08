// Pure checks for the day screens' photo routes: where a request came from, how big it may be, and the
// boxes of a photo upload. No Next.js or database imports, so they can be tested on their own.

import { PHOTO_PHASES, type PhotoPhaseValue } from "@ace/core/jobs-client";
import { z } from "zod";

/**
 * The most a photo upload may send: the full picture (at most 1 MB) and the small one (at most 150 KB)
 * with room for the form's own lines.
 */
export const UPLOAD_MAX_BYTES = 1_400_000;

/**
 * True only when the browser said the request comes from this same site: the `Origin` header is an http or
 * https address whose host (with its port) equals the request's `Host`. A missing or "null" origin is false.
 */
export function isSameOrigin(origin: string | null, host: string | null): boolean {
  if (!origin || !host || origin === "null") return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  if (`${parsed.protocol}//${parsed.host}` !== origin.toLowerCase().replace(/\/$/, ""))
    return false;
  return parsed.host === host.trim().toLowerCase();
}

/**
 * What the `Content-Length` header says about the size: "too large" over `max`, "invalid" when it is not a
 * plain whole number, null when it is within the limit or absent (the body is then counted as it is read).
 */
export function contentLengthProblem(
  header: string | null,
  max: number,
): "too large" | "invalid" | null {
  if (header === null) return null;
  const text = header.trim();
  if (!/^\d{1,15}$/.test(text)) return "invalid";
  return Number(text) > max ? "too large" : null;
}

/**
 * Reads a request body, stopping as soon as it goes over `max` bytes (the header can be wrong or missing).
 * Null when it was too large; the rest is never read.
 */
export async function readLimitedBody(
  body: ReadableStream<Uint8Array> | null,
  max: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export const UPLOAD_WORDS = {
  unreadable: "That photo could not be read. Take it again.",
} as const;

export type UploadFields = {
  photoId: string;
  phase: PhotoPhaseValue;
  unitId: string | null;
  full: Blob;
  thumb: Blob;
};

/** Which check failed, so the route can answer with core's own words. */
export type UploadFieldProblem = "photoId" | "phase" | "unitId" | "files";

const isUuid = (value: unknown): value is string =>
  typeof value === "string" && z.uuid().safeParse(value).success;

const isPhase = (value: unknown): value is PhotoPhaseValue =>
  typeof value === "string" && (PHOTO_PHASES as readonly string[]).includes(value);

/**
 * The boxes of an upload: `photoId` (a uuid made on the phone), `phase`, `unitId` (empty for a house or the
 * common area) and the two files `full` and `thumb`. Each box must appear once.
 */
export function uploadFieldsFrom(
  form: FormData,
): { ok: true; fields: UploadFields } | { ok: false; problem: UploadFieldProblem } {
  const one = (name: string) => {
    const all = form.getAll(name);
    return all.length === 1 ? all[0] : undefined;
  };
  const photoId = one("photoId");
  if (!isUuid(photoId)) return { ok: false, problem: "photoId" };
  const phase = one("phase");
  if (!isPhase(phase)) return { ok: false, problem: "phase" };
  const unit = one("unitId");
  if (unit === undefined || (unit !== "" && !isUuid(unit))) return { ok: false, problem: "unitId" };
  const full = one("full");
  const thumb = one("thumb");
  if (!(full instanceof Blob) || !(thumb instanceof Blob)) return { ok: false, problem: "files" };
  if (full.size === 0 || thumb.size === 0) return { ok: false, problem: "files" };
  return {
    ok: true,
    fields: {
      photoId: photoId.toLowerCase(),
      phase,
      unitId: unit === "" ? null : unit.toLowerCase(),
      full,
      thumb,
    },
  };
}
