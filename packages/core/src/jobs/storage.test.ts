import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryPhotoStorage, photoKey, photoKeys, supabasePhotoStorage } from "./storage";

const VISIT = "5b0a3c2e-8d1f-4a6b-9c7e-1f2a3b4c5d6e";
const PHOTO = "0e9d8c7b-6a5f-4e3d-8c1b-0a9f8e7d6c5b";

describe("photo keys", () => {
  it("are built from the visit and photo ids", () => {
    expect(photoKeys(VISIT, PHOTO)).toEqual({
      full: `visits/${VISIT}/${PHOTO}.jpg`,
      small: `visits/${VISIT}/${PHOTO}.s.jpg`,
    });
    expect(photoKey(VISIT, PHOTO, "small")).toBe(`visits/${VISIT}/${PHOTO}.s.jpg`);
  });

  it("use lowercase ids, as the database returns them", () => {
    expect(photoKeys(VISIT.toUpperCase(), PHOTO.toUpperCase()).full).toBe(
      `visits/${VISIT}/${PHOTO}.jpg`,
    );
  });

  it("refuse anything that is not a uuid, so a key can never point elsewhere", () => {
    for (const bad of ["", "../other", `${PHOTO}/x`, "not-a-uuid", `${PHOTO} `]) {
      expect(() => photoKeys(VISIT, bad)).toThrow("That photo could not be found.");
      expect(() => photoKeys(bad, PHOTO)).toThrow("That photo could not be found.");
    }
  });
});

describe("memory photo storage", () => {
  it("stores a copy, reads it back as a copy, and removes it", async () => {
    const storage = memoryPhotoStorage();
    const bytes = new Uint8Array([1, 2, 3]);
    await storage.put("visits/a/b.jpg", bytes, "image/jpeg");
    bytes[0] = 9;
    const read = await storage.get("visits/a/b.jpg");
    expect(read).toEqual(new Uint8Array([1, 2, 3]));
    read![1] = 9;
    expect(await storage.get("visits/a/b.jpg")).toEqual(new Uint8Array([1, 2, 3]));
    expect(storage.contentTypes.get("visits/a/b.jpg")).toBe("image/jpeg");
    await storage.remove(["visits/a/b.jpg", "visits/a/missing.jpg"]);
    expect(await storage.get("visits/a/b.jpg")).toBeNull();
  });

  it("fails on request, with fixed words", async () => {
    const storage = memoryPhotoStorage();
    storage.failing.put = true;
    await expect(storage.put("k", new Uint8Array([1]), "image/jpeg")).rejects.toThrow(
      "The photo storage did not answer.",
    );
    storage.failing.remove = true;
    await expect(storage.remove(["k"])).rejects.toThrow("The photo storage did not answer.");
    storage.failing.get = true;
    await expect(storage.get("k")).rejects.toThrow("The photo storage did not answer.");
  });
});

describe("supabase photo storage", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads no setting until it is used, and then fails with fixed words only", async () => {
    // Empty settings: nothing is ever sent anywhere from this test.
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const storage = supabasePhotoStorage();
    const failures = await Promise.all([
      storage
        .put(photoKey(VISIT, PHOTO, "full"), new Uint8Array([1]), "image/jpeg")
        .catch((e: unknown) => e),
      storage.get(photoKey(VISIT, PHOTO, "full")).catch((e: unknown) => e),
      storage.remove([photoKey(VISIT, PHOTO, "full")]).catch((e: unknown) => e),
    ]);
    for (const failure of failures) {
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe("The photo storage did not answer.");
    }
  });

  it("refuses a key that is not a photo key without asking the storage", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const storage = supabasePhotoStorage();
    await expect(storage.get("visits/../secret.jpg")).rejects.toThrow(
      "That photo could not be found.",
    );
    await expect(storage.remove(["other/file.jpg"])).rejects.toThrow(
      "That photo could not be found.",
    );
  });

  it("does nothing for an empty list of keys", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    await expect(supabasePhotoStorage().remove([])).resolves.toBeUndefined();
  });
});
