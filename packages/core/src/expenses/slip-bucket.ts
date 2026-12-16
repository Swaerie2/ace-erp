// The private expense slip bucket, server only. Built like the check-in selfie bucket: every key is checked,
// and every failure becomes `STORAGE_FAILED` (never the storage's own words).

import { DomainError } from "../customers/access";
import type { PhotoStorage } from "../jobs/storage";
import { STORAGE_FAILED } from "../jobs/storage";
import { getSupabaseAdmin } from "../supabase-admin";
import { EXPENSE_SLIP_BUCKET } from "./config";
import { EXPENSE_MESSAGES as E } from "./labels";
import { isExpenseSlipKey } from "./storage";

function checkKey(key: string): string {
  if (!isExpenseSlipKey(key)) throw new DomainError(E.expenseNotFound);
  return key;
}

function isMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  return e.status === 404 || e.statusCode === "404" || e.code === "NoSuchKey";
}

export function supabaseExpenseSlipStorage(): PhotoStorage {
  if ("window" in globalThis) throw new Error("Slip storage runs on the server only.");
  let client: ReturnType<typeof getSupabaseAdmin> | null = null;
  const bucket = () => {
    client ??= getSupabaseAdmin();
    return client.storage.from(EXPENSE_SLIP_BUCKET);
  };
  const failed = () => new Error(STORAGE_FAILED);
  return {
    async put(key, bytes, contentType) {
      checkKey(key);
      let ok = false;
      try {
        // Never upsert: every slip has its own key and a stored slip is never overwritten.
        const { error } = await bucket().upload(key, bytes, {
          contentType,
          upsert: false,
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
