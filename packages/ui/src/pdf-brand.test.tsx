import { Document, Page, Text, renderToBuffer } from "@react-pdf/renderer";
import { describe, expect, it } from "vitest";
import { BrandFooter, BrandHeader, SectionHeading, brandPage, footerLine } from "./pdf-brand";
import { TINY_JPEG, drawsImage, hasImage, pageCount, pdfText, squeeze } from "./testing/pdf";

const EM_DASH = String.fromCharCode(0x2014);

function sample(logo: boolean, paragraphs: number) {
  return (
    <Document>
      <Page size="A4" style={brandPage}>
        <BrandHeader
          title="Job report"
          keyLine="15 Jun 2099"
          businessName="ACE Garden Services"
          logo={logo ? { data: TINY_JPEG, format: "jpg" } : null}
        />
        <SectionHeading minPresenceAhead={30}>Work done</SectionHeading>
        {Array.from({ length: paragraphs }, (_, i) => (
          <Text key={i}>ZZ E2E line {i} with môre, êrens and Ëlsa.</Text>
        ))}
        <BrandFooter
          parts={[
            "ACE Garden Services",
            "082 000 0000",
            "",
            "zz-e2e@example.com",
            null,
            "example.com",
          ]}
        />
      </Page>
    </Document>
  );
}

describe("footerLine", () => {
  it("joins the parts with a middle dot and leaves out empty ones", () => {
    expect(footerLine(["ACE Garden Services", " ", null, undefined, "example.com"])).toBe(
      "ACE Garden Services  ·  example.com",
    );
    expect(footerLine([])).toBe("");
  });
});

describe("brand parts", () => {
  it("draws the header, heading and footer in Poppins and Inter, never Helvetica", async () => {
    const buffer = await renderToBuffer(sample(true, 3));
    const raw = buffer.toString("latin1");
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+Poppins-Bold/);
    expect(raw).toMatch(/\+Poppins-SemiBold/);
    expect(raw).toMatch(/\/BaseFont \/[A-Z]{6}\+Inter-Regular/);
    expect(raw).not.toMatch(/\/BaseFont \/Helvetica/);
    expect(hasImage(buffer)).toBe(true);
    expect(drawsImage(buffer)).toBe(true);
    const text = pdfText(buffer);
    for (const words of ["Job report", "15 Jun 2099", "Work done", "môre, êrens and Ëlsa"]) {
      expect(text).toContain(squeeze(words));
    }
    expect(text).toContain(squeeze("ACE Garden Services  ·  082 000 0000  ·  zz-e2e@example.com"));
    expect(text).toContain("Page1of1");
    expect(text).not.toContain(EM_DASH);
  });

  it("shows the business name instead of a logo when there is none", async () => {
    const buffer = await renderToBuffer(sample(false, 1));
    expect(hasImage(buffer)).toBe(false);
    expect(drawsImage(buffer)).toBe(false);
    // Once in the header and once in the footer.
    expect(pdfText(buffer).split("ACEGardenServices").length - 1).toBe(2);
  });

  it("repeats a slim header and numbers every page on a long document", async () => {
    const buffer = await renderToBuffer(sample(true, 160));
    const pages = pageCount(buffer);
    expect(pages).toBeGreaterThanOrEqual(3);
    const text = pdfText(buffer);
    expect(text.split("Jobreport").length - 1).toBe(pages);
    expect(text).toContain(`Page${pages}of${pages}`);
  });
});
