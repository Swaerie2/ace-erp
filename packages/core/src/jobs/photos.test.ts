import { describe, expect, it } from "vitest";
import { readPhotoForReport } from "./photos";
import { memoryPhotoStorage } from "./storage";

const SECRET = "zz-e2e-made-up-report-media-secret-0123456789";
const PHOTO = "0e9d8c7b-6a5f-4e3d-8c1b-0a9f8e7d6c5b";

/** A store that fails the test if anything reads it: the secret is checked before the database. */
const untouchable = {
  visitPhoto: {
    findUnique: () => {
      throw new Error("the database was read");
    },
  },
} as unknown as Parameters<typeof readPhotoForReport>[0];

const production = (secret?: string): NodeJS.ProcessEnv => ({
  NODE_ENV: "production",
  ...(secret === undefined ? {} : { REPORT_MEDIA_SECRET: secret }),
});

describe("readPhotoForReport's secret", () => {
  const storage = memoryPhotoStorage();
  const read = (secret: string, env: NodeJS.ProcessEnv) =>
    readPhotoForReport(untouchable, storage, { secret, photoId: PHOTO, size: "small" }, env);

  it("serves nothing for a wrong, longer, shorter or empty secret", async () => {
    for (const wrong of [`${SECRET}x`, SECRET.slice(0, -1), SECRET.toUpperCase(), "", " "]) {
      expect(await read(wrong, production(SECRET))).toBeNull();
    }
  });

  it("serves nothing when the setting is missing or empty, whatever is shown", async () => {
    expect(await read(SECRET, production())).toBeNull();
    expect(await read("", production(""))).toBeNull();
    expect(await read("development-only-report-media-secret", production())).toBeNull();
  });

  it("serves nothing for a setting that is too short", async () => {
    expect(await read("short", production("short"))).toBeNull();
  });

  it("serves nothing for an unknown size or a photo id that is not a uuid", async () => {
    const env = production(SECRET);
    expect(
      await readPhotoForReport(
        untouchable,
        storage,
        { secret: SECRET, photoId: PHOTO, size: "huge" as "small" },
        env,
      ),
    ).toBeNull();
    expect(
      await readPhotoForReport(
        untouchable,
        storage,
        { secret: SECRET, photoId: "../x", size: "full" },
        env,
      ),
    ).toBeNull();
  });
});
