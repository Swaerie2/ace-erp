import { describe, expect, it } from "vitest";
import { buildReportWhatsAppMessage } from "./whatsapp";

const LINK = "https://portal.example.com/r/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
const base = {
  firstName: "Thandi",
  businessName: "ACE Garden Services",
  propertyLabel: "ZZ E2E Main house",
  dateLabel: "4 Dec 2026",
  link: LINK,
};
const EM_DASH = String.fromCharCode(0x2014);

describe("buildReportWhatsAppMessage", () => {
  it("uses the agreed wording", () => {
    expect(buildReportWhatsAppMessage(base)).toBe(
      `Hi Thandi, your ACE Garden Services job report for ZZ E2E Main house on 4 Dec 2026 is ready: ${LINK} Thank you.`,
    );
  });

  it("greets the first word of the name, or there", () => {
    const hi = (firstName: string) =>
      buildReportWhatsAppMessage({ ...base, firstName }).split(",")[0];
    expect(hi("Thandi Nkosi")).toBe("Hi Thandi");
    expect(hi("  ")).toBe("Hi there");
    expect(hi("A".repeat(100))).toBe(`Hi ${"A".repeat(40)}`);
  });

  it("is one tidy line with no em dashes", () => {
    const text = buildReportWhatsAppMessage({
      ...base,
      firstName: `Sam${EM_DASH}Lee`,
      businessName: `ACE ${EM_DASH} Gardens`,
      propertyLabel: `ZZ E2E\r\n${EM_DASH} Unit\u0000 block`,
    });
    expect(text).not.toContain(EM_DASH);
    expect(text).not.toMatch(/[\u0000-\u001f]/);
    expect(text).toContain("your ACE - Gardens job report for ZZ E2E - Unit block on 4 Dec 2026");
  });

  it("stays within 600 characters and keeps the link whole", () => {
    for (const changes of [
      { businessName: "Z".repeat(900) },
      { propertyLabel: "P".repeat(900) },
      { firstName: "Q".repeat(900), businessName: "Z".repeat(900), propertyLabel: "P".repeat(900) },
      { businessName: "\u{1F333}".repeat(400), propertyLabel: "\u{1F333}".repeat(400) },
    ]) {
      const text = buildReportWhatsAppMessage({ ...base, ...changes });
      expect(text.length).toBeLessThanOrEqual(600);
      expect(text).toContain(` is ready: ${LINK} Thank you.`);
      expect(text).toContain("on 4 Dec 2026");
      expect(text).toContain("...");
      expect(() => encodeURIComponent(text)).not.toThrow();
    }
  });

  it("shortens only what it must", () => {
    const probe = buildReportWhatsAppMessage({ ...base, businessName: "B" });
    const room = 600 - probe.length;
    const fits = buildReportWhatsAppMessage({ ...base, businessName: "B".repeat(1 + room) });
    expect(fits).toHaveLength(600);
    expect(fits).not.toContain("...");
    const over = buildReportWhatsAppMessage({ ...base, businessName: "B".repeat(2 + room) });
    expect(over.length).toBeLessThanOrEqual(600);
    expect(over).toContain("... job report for ZZ E2E Main house on");
  });

  it("refuses a link that is not one clean web address", () => {
    for (const link of ["", "portal.example.com/r/x", "https://a.example.com/r/x y", "data:x"]) {
      expect(() => buildReportWhatsAppMessage({ ...base, link })).toThrow(
        "The link must be one web address.",
      );
    }
  });

  it("refuses a link so long that the message cannot fit", () => {
    expect(() =>
      buildReportWhatsAppMessage({ ...base, link: `https://example.com/${"a".repeat(700)}` }),
    ).toThrow(RangeError);
  });
});
