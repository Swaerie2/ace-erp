// Where check-in selfies live: a private Supabase Storage bucket, reached only from the staff app with the
// service role key. Nothing here checks who is asking: every caller does. Keys are built only from checked
// uuids; no error from the storage is passed on, only fixed words.

import { z } from "zod";
import { DomainError } from "../customers/access";
import { getSupabaseAdmin } from "../supabase-admin";
import type { PhotoStorage } from "../jobs/storage";
import { STORAGE_FAILED } from "../jobs/storage";
import { ATTENDANCE_BUCKET } from "./config";
import { ATTENDANCE_MESSAGES } from "./labels";

const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_PATTERN = new RegExp(`^attendance/${UUID_PART}\\.jpg$`);

export const isAttendanceKey = (key: string): boolean => KEY_PATTERN.test(key);

/** The key of one selfie. Built only from a checked uuid, in lowercase as the database gives it. */
export function attendanceKey(attendanceId: string): string {
  if (!z.uuid().safeParse(attendanceId).success)
    throw new DomainError(ATTENDANCE_MESSAGES.dayNotFound);
  return `attendance/${attendanceId.toLowerCase()}.jpg`;
}

function checkKey(key: string): string {
  if (!isAttendanceKey(key)) throw new DomainError(ATTENDANCE_MESSAGES.dayNotFound);
  return key;
}

function isMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  return e.status === 404 || e.statusCode === "404" || e.code === "NoSuchKey";
}

/** The private selfie bucket, server only. Every failure becomes `STORAGE_FAILED`. */
export function supabaseAttendanceStorage(): PhotoStorage {
  if ("window" in globalThis) throw new Error("Selfie storage runs on the server only.");
  let client: ReturnType<typeof getSupabaseAdmin> | null = null;
  const bucket = () => {
    client ??= getSupabaseAdmin();
    return client.storage.from(ATTENDANCE_BUCKET);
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
        const { error } = await bucket().remove(keys);
        ok = !error;
      } catch {
        ok = false;
      }
      if (!ok) throw failed();
    },
  };
}
