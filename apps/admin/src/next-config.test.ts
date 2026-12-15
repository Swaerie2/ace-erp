import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

async function permissionsPolicy(): Promise<string> {
  const rules = await nextConfig.headers!();
  const header = rules.flatMap((r) => r.headers).find((h) => h.key === "Permissions-Policy");
  return header?.value ?? "";
}

describe("staff app security headers", () => {
  it("lets its own pages read the phone's location for check in", async () => {
    expect(await permissionsPolicy()).toContain("geolocation=(self)");
  });

  it("keeps the camera API, microphone and payment switched off", async () => {
    const value = await permissionsPolicy();
    expect(value).toContain("camera=()");
    expect(value).toContain("microphone=()");
    expect(value).toContain("payment=()");
  });
});
