import { describe, expect, it } from "vitest";
import { PHOTO_BUCKET, getAdminBaseUrl, getReportMediaSecret } from "./config";

const env = (values: Record<string, string>) => values as unknown as NodeJS.ProcessEnv;
const SECRET = "zz-e2e-made-up-report-media-value-0001";

function message(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return (error as Error).message;
  }
  return "";
}

describe("report media secret", () => {
  it("uses REPORT_MEDIA_SECRET", () => {
    for (const NODE_ENV of ["production", "development", "test"]) {
      expect(getReportMediaSecret(env({ NODE_ENV, REPORT_MEDIA_SECRET: SECRET }))).toBe(SECRET);
    }
    const shortest = "x".repeat(32);
    expect(
      getReportMediaSecret(env({ NODE_ENV: "production", REPORT_MEDIA_SECRET: shortest })),
    ).toBe(shortest);
  });
  it("gives a fixed development value when unset in development or test", () => {
    const value = getReportMediaSecret(env({ NODE_ENV: "development" }));
    expect(value.length).toBeGreaterThanOrEqual(32);
    expect(value).toContain("development-only");
    expect(getReportMediaSecret(env({ NODE_ENV: "test" }))).toBe(value);
    expect(getReportMediaSecret(env({ NODE_ENV: "development", REPORT_MEDIA_SECRET: "" }))).toBe(
      value,
    );
  });
  it("refuses to guess anywhere else, naming only the setting", () => {
    for (const values of [{ NODE_ENV: "production" }, { NODE_ENV: "staging" }, {}]) {
      expect(() => getReportMediaSecret(env(values as Record<string, string>))).toThrow(
        "REPORT_MEDIA_SECRET is not set.",
      );
    }
  });
  it("refuses a short value everywhere, without repeating it", () => {
    for (const NODE_ENV of ["production", "development", "test"]) {
      const short = "zz-short-made-up-value-31-chars";
      expect(short).toHaveLength(31);
      const said = message(() =>
        getReportMediaSecret(env({ NODE_ENV, REPORT_MEDIA_SECRET: short })),
      );
      expect(said).toBe("REPORT_MEDIA_SECRET must be at least 32 characters.");
      expect(said).not.toContain("zz-short");
    }
  });
});

describe("staff app address", () => {
  it("uses ADMIN_URL without a trailing slash", () => {
    expect(
      getAdminBaseUrl(env({ NODE_ENV: "production", ADMIN_URL: "https://staff.example.com//" })),
    ).toBe("https://staff.example.com");
    expect(
      getAdminBaseUrl(env({ NODE_ENV: "development", ADMIN_URL: "http://localhost:4000" })),
    ).toBe("http://localhost:4000");
  });
  it("defaults to the local staff app in development", () => {
    expect(getAdminBaseUrl(env({ NODE_ENV: "development" }))).toBe("http://localhost:3100");
  });
  it("refuses to guess in production", () => {
    expect(() => getAdminBaseUrl(env({ NODE_ENV: "production" }))).toThrow("ADMIN_URL is not set.");
  });
});

describe("photo bucket", () => {
  it("is job-photos", () => {
    expect(PHOTO_BUCKET).toBe("job-photos");
  });
});
