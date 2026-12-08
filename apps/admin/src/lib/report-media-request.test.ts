import { describe, expect, it } from "vitest";
import { bearerSecret, mediaSize } from "./report-media-request";

// Made-up secrets only.
const SECRET = "zz-e2e-made-up-secret-0123456789abcdef";

describe("bearerSecret", () => {
  it("reads the secret after Bearer", () => {
    expect(bearerSecret(`Bearer ${SECRET}`)).toBe(SECRET);
    expect(bearerSecret(`bearer ${SECRET}`)).toBe(SECRET);
    expect(bearerSecret(`Bearer   ${SECRET}  `)).toBe(SECRET);
  });

  it.each([
    null,
    "",
    "Bearer",
    "Bearer ",
    SECRET,
    `Basic ${SECRET}`,
    `Bearer ${SECRET} extra`,
    `Bearer\t${SECRET}`,
    `Bearer ${SECRET}é`,
    `Bearer ${"x".repeat(1025)}`,
    `Bearer ${"x".repeat(5000)}`,
  ])("gives no secret for %j", (header) => {
    expect(bearerSecret(header)).toBe("");
  });

  it("takes a secret of the longest allowed length", () => {
    const longest = "x".repeat(1024);
    expect(bearerSecret(`Bearer ${longest}`)).toBe(longest);
  });
});

describe("mediaSize", () => {
  it("accepts exactly small or full", () => {
    expect(mediaSize("small")).toBe("small");
    expect(mediaSize("full")).toBe("full");
  });

  it.each([null, "", "Small", "FULL", "large", " small", "small,full"])("refuses %j", (param) => {
    expect(mediaSize(param)).toBeNull();
  });
});
