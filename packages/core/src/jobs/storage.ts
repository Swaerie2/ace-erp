// Where the picture files of job photos live: a private Supabase Storage bucket, reached only from the staff
// app with the service role key. Nothing here checks who is asking: every caller does (see photos.ts). The
// storage never gets a public address, and no error from it is passed on: only fixed words leave this file.

import { z } from "zod";
import { DomainError } from "../customers/access";
import { getSupabaseAdmin } from "../supabase-admin";
import { PHOTO_BUCKET } from "./config";

/** The two files of a photo: the picture at full size and the small one for lists and the PDF. */
export type PhotoSize = "small" | "full";
export const PHOTO_SIZES: readonly PhotoSize[] = ["small", "full"];

/** Somewhere to keep the picture files. `get` gives null for a file that is not there. */
export type PhotoStorage = {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  remove(keys: string[]): Promise<void>;
};

const PHOTO_NOT_FOUND = "That photo could not be found.";
/** The only words a storage failure ever gives. */
export const STORAGE_FAILED = "The photo storage did not answer.";

const isUuid = (value: string) => z.uuid().safeParse(value).success;

function idPart(value: string): string {
  if (!isUuid(value)) throw new DomainError(PHOTO_NOT_FOUND);
  return value.toLowerCase();
}

/** The key of one file of a photo. Built only from checked uuids, in lowercase as the database gives them. */
export function photoKey(visitId: string, photoId: string, size: PhotoSize): string {
  const base = `visits/${idPart(visitId)}/${idPart(photoId)}`;
  return size === "small" ? `${base}.s.jpg` : `${base}.jpg`;
}

/** Both keys of a photo. */
export function photoKeys(visitId: string, photoId: string): { full: string; small: string } {
  return { full: photoKey(visitId, photoId, "full"), small: photoKey(visitId, photoId, "small") };
}

const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_PATTERN = new RegExp(`^visits/${UUID_PART}/${UUID_PART}(\\.s)?\\.jpg$`);

/** True for a key `photoKey` could have built. */
export const isPhotoKey = (key: string): boolean => KEY_PATTERN.test(key);

/** Refuses anything that is not a key `photoKey` could have built, so no other file can be reached. */
function checkKey(key: string): string {
  if (!isPhotoKey(key)) throw new DomainError(PHOTO_NOT_FOUND);
  return key;
}

/** True for the storage's "no such file" answer. */
function isMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  return e.status === 404 || e.statusCode === "404" || e.code === "NoSuchKey";
}

/**
 * The private photo bucket, through the service role key. Server only: the key is read when the storage is
 * first used, never when this file is loaded, and the portal never imports it. Every failure, including a
 * missing setting, becomes `STORAGE_FAILED`; the storage's own error text is never passed on.
 */
export function supabasePhotoStorage(): PhotoStorage {
  if ("window" in globalThis) throw new Error("Photo storage runs on the server only.");
  let client: ReturnType<typeof getSupabaseAdmin> | null = null;
  const bucket = () => {
    client ??= getSupabaseAdmin();
    return client.storage.from(PHOTO_BUCKET);
  };
  const failed = () => new Error(STORAGE_FAILED);

  return {
    async put(key, bytes, contentType) {
      checkKey(key);
      let ok = false;
      try {
        const { error } = await bucket().upload(key, bytes, {
          contentType,
          upsert: true,
          // Becomes "max-age=0": never kept in a cache. The routes set their own private, no-store header.
          cacheControl: "0",
        });
        ok = !error;
      } catch {
        ok = false;
      }
      if (!ok) throw failed();
    },

    async get(key) {
      checkKey(key);
      let result: Uint8Array | null | undefined;
      try {
        const { data, error } = await bucket().download(key);
        if (error) result = isMissing(error) ? null : undefined;
        else result = new Uint8Array(await data.arrayBuffer());
      } catch {
        result = undefined;
      }
      if (result === undefined) throw failed();
      return result;
    },

    async remove(keys) {
      keys.forEach(checkKey);
      if (keys.length === 0) return;
      let ok = false;
      try {
        // Removing a file that is already gone is not an error.
        const { error } = await bucket().remove(keys);
        ok = !error;
      } catch {
        ok = false;
      }
      if (!ok) throw failed();
    },
  };
}

/** For tests: files in memory, with switches to make each operation fail and a hook before each put. */
export type MemoryPhotoStorage = PhotoStorage & {
  files: Map<string, Uint8Array>;
  contentTypes: Map<string, string>;
  failing: { put: boolean; get: boolean; remove: boolean };
  hooks: { put?: (key: string) => void | Promise<void> };
  /** How many files were stored. */
  readonly putCount: number;
};

export function memoryPhotoStorage(): MemoryPhotoStorage {
  const files = new Map<string, Uint8Array>();
  const contentTypes = new Map<string, string>();
  const failing = { put: false, get: false, remove: false };
  const hooks: MemoryPhotoStorage["hooks"] = {};
  let putCount = 0;
  return {
    files,
    contentTypes,
    failing,
    hooks,
    get putCount() {
      return putCount;
    },
    async put(key, bytes, contentType) {
      if (failing.put) throw new Error(STORAGE_FAILED);
      await hooks.put?.(key);
      files.set(key, new Uint8Array(bytes));
      contentTypes.set(key, contentType);
      putCount += 1;
    },
    async get(key) {
      if (failing.get) throw new Error(STORAGE_FAILED);
      const found = files.get(key);
      return found ? new Uint8Array(found) : null;
    },
    async remove(keys) {
      if (failing.remove) throw new Error(STORAGE_FAILED);
      for (const key of keys) {
        files.delete(key);
        contentTypes.delete(key);
      }
    },
  };
}
