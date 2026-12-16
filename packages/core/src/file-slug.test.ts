import { describe, expect, it } from "vitest";
import { fileNameSlug } from "./file-slug";

describe("fileNameSlug", () => {
  it("keeps plain names and joins words with single hyphens", () => {
    expect(fileNameSlug("ZZ E2E Anna")).toBe("zz-e2e-anna");
    expect(fileNameSlug("  Zoë O'Neil / Jr  ")).toBe("zoe-o-neil-jr");
  });

  it("drops accents", () => {
    expect(fileNameSlug("Joël Dlamini")).toBe("joel-dlamini");
    expect(fileNameSlug("Renée")).toBe("renee");
  });

  it("writes letters that do not decompose in plain letters", () => {
    expect(fileNameSlug("Søren")).toBe("soren");
    expect(fileNameSlug("Łukasz")).toBe("lukasz");
    expect(fileNameSlug("Đorđe")).toBe("dorde");
    expect(fileNameSlug("Strauß")).toBe("strauss");
    expect(fileNameSlug("Æsop Œuvre")).toBe("aesop-oeuvre");
    expect(fileNameSlug("Þór Guðrún")).toBe("thor-gudrun");
    expect(fileNameSlug("ØYSTEIN")).toBe("oystein");
  });

  it("returns an empty string when no Latin letters or digits remain", () => {
    expect(fileNameSlug("???")).toBe("");
    expect(fileNameSlug("山田太郎")).toBe("");
  });

  it("cuts long names without leaving a trailing hyphen", () => {
    const slug = fileNameSlug("Abcdefghi ".repeat(8), 40);
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(slug.endsWith("-")).toBe(false);
  });
});
