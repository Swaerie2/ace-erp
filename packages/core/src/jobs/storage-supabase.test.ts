// The Supabase photo storage against a stand-in client: what it asks the storage for, and what it passes on.
// Nothing here reaches a real storage.

import { beforeEach, describe, expect, it, vi } from "vitest";

type Answer = { data: unknown; error: unknown };
const fake = vi.hoisted(() => ({
  buckets: [] as string[],
  uploads: [] as unknown[][],
  removed: [] as unknown[],
  answer: {} as { upload?: Answer; download?: Answer; remove?: Answer },
}));

vi.mock("../supabase-admin", () => ({
  getSupabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => {
        fake.buckets.push(bucket);
        return {
          upload: async (...args: unknown[]) => {
            fake.uploads.push(args);
            return fake.answer.upload ?? { data: {}, error: null };
          },
          download: async () => fake.answer.download ?? { data: null, error: null },
          remove: async (keys: unknown) => {
            fake.removed.push(keys);
            return fake.answer.remove ?? { data: [], error: null };
          },
        };
      },
    },
  }),
}));

const { photoKey, supabasePhotoStorage } = await import("./storage");

const KEY = photoKey(
  "5b0a3c2e-8d1f-4a6b-9c7e-1f2a3b4c5d6e",
  "0e9d8c7b-6a5f-4e3d-8c1b-0a9f8e7d6c5b",
  "full",
);
const LEAK = "ZZ E2E storage detail https://made-up.example/secret";

beforeEach(() => {
  fake.buckets.length = 0;
  fake.uploads.length = 0;
  fake.removed.length = 0;
  fake.answer = {};
});

describe("supabase photo storage", () => {
  it("uploads to the private photo bucket, overwriting, as JPEG, never cached", async () => {
    await supabasePhotoStorage().put(KEY, new Uint8Array([1, 2]), "image/jpeg");
    expect(fake.buckets).toEqual(["job-photos"]);
    expect(fake.uploads).toEqual([
      [KEY, new Uint8Array([1, 2]), { contentType: "image/jpeg", upsert: true, cacheControl: "0" }],
    ]);
  });

  it("passes on none of the storage's own words", async () => {
    const storage = supabasePhotoStorage();
    fake.answer = {
      upload: { data: null, error: new Error(LEAK) },
      download: { data: null, error: Object.assign(new Error(LEAK), { status: 500 }) },
      remove: { data: null, error: new Error(LEAK) },
    };
    for (const attempt of [
      storage.put(KEY, new Uint8Array([1]), "image/jpeg"),
      storage.get(KEY),
      storage.remove([KEY]),
    ]) {
      const error = await attempt.then(
        () => null,
        (e: unknown) => e as Error,
      );
      expect(error?.message).toBe("The photo storage did not answer.");
    }
  });

  it("reads a file, and gives null for a file that is not there", async () => {
    const storage = supabasePhotoStorage();
    fake.answer.download = { data: new Blob([new Uint8Array([7, 8])]), error: null };
    expect(await storage.get(KEY)).toEqual(new Uint8Array([7, 8]));
    fake.answer.download = {
      data: null,
      error: Object.assign(new Error(LEAK), { status: 400, statusCode: "404" }),
    };
    expect(await storage.get(KEY)).toBeNull();
  });

  it("removes the keys it is given", async () => {
    await supabasePhotoStorage().remove([KEY]);
    expect(fake.removed).toEqual([[KEY]]);
  });
});
