import type { JobReportDocument, JobReportPhotoGroup } from "@ace/core";
import { renderToBuffer } from "@react-pdf/renderer";
import { isValidElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { JobReportView, PHOTOS_REMOVED } from "./job-report-document";
import { JobReportPdf, MORE_PHOTOS_ONLINE, PHOTOS_REMOVED_PDF } from "./job-report-pdf";
import { SignatureSvg } from "./signature-svg";
import { drawsImage, hasImage, pageCount, pdfText, squeeze, TINY_JPEG } from "./testing/pdf";

// Made-up data only. These render the real PDF layout to bytes, so a layout that throws (or a page that
// cannot be broken) fails here and not only in the browser.

const EM_DASH = String.fromCharCode(0x2014);
const SIGNATURE = [Array.from({ length: 8 }, (_, i) => [10 + i * 10, 20 + i * 5])];

const group = (
  kind: JobReportPhotoGroup["kind"],
  title: string,
  before: string[],
  after: string[],
  note?: string,
): JobReportPhotoGroup => ({
  kind,
  title,
  ...(note ? { note } : {}),
  before: before.map((photoId) => ({ photoId })),
  after: after.map((photoId) => ({ photoId })),
});

function report(overrides: Partial<JobReportDocument> = {}): JobReportDocument {
  return {
    businessName: "ACE Garden Services",
    propertyLabel: "ZZ E2E Main house",
    address: "12 Made Up Street, Testville",
    dateLabel: "15 Jun 2099",
    arrivedLabel: "10:00",
    completedLabel: "11:25",
    timeOnSite: "1 h 25 min",
    done: ["ZZ E2E Mow", "ZZ E2E Weed"],
    notDone: [{ description: "ZZ E2E Edge", reason: "ZZ E2E too wet" }],
    note: "ZZ E2E left the gate closed",
    corrections: [{ text: "ZZ E2E correction", dateLabel: "16 Jun 2099" }],
    teamSigner: { name: "ZZ E2E Sipho Field", strokes: SIGNATURE },
    siteSigner: { reason: "Nobody on site" },
    groups: [group("house", "Photos", ["b1", "b2"], ["a1"])],
    unitCount: null,
    photoCount: 3,
    mediaRemoved: false,
    contact: { phone: "082 000 0000", email: "zz-e2e@example.com", website: "example.com" },
    ...overrides,
  };
}

const photosFor = (ids: string[]) => new Map(ids.map((id) => [id, TINY_JPEG]));

describe("JobReportPdf", () => {
  it("renders a house report with its photos, signature and every section", async () => {
    const buffer = await renderToBuffer(
      JobReportPdf({ doc: report(), photos: photosFor(["b1", "b2", "a1"]), omitted: 0 }),
    );
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(drawsImage(buffer)).toBe(true);
    const text = pdfText(buffer);
    for (const words of [
      "ACE Garden Services",
      "Job report",
      "ZZ E2E Main house",
      "Time on site: 1 h 25 min",
      "Work done",
      "ZZ E2E Edge (reason: ZZ E2E too wet)",
      "Nobody on site",
      "ZZ E2E Sipho Field",
      "Before",
      "After",
    ]) {
      expect(text).toContain(squeeze(words));
    }
    expect(text).not.toContain(squeeze(MORE_PHOTOS_ONLINE));
    expect(text).not.toContain(EM_DASH);
  });

  it("draws a logo given in its own prop", async () => {
    const buffer = await renderToBuffer(
      JobReportPdf({
        doc: report({ groups: [], photoCount: 0 }),
        logo: { data: TINY_JPEG, format: "jpg" },
        photos: new Map(),
        omitted: 0,
      }),
    );
    expect(drawsImage(buffer)).toBe(true);
  });

  it("says more photos are online when some were left out", async () => {
    const buffer = await renderToBuffer(
      JobReportPdf({ doc: report(), photos: photosFor(["b1", "a1"]), omitted: 1 }),
    );
    expect(pdfText(buffer)).toContain(squeeze(MORE_PHOTOS_ONLINE));
  });

  it("says the photos were removed, with no number of months, and draws none", async () => {
    const buffer = await renderToBuffer(
      JobReportPdf({
        doc: report({
          mediaRemoved: true,
          groups: [],
          photoCount: 0,
          teamSigner: { name: "ZZ E2E Sipho Field", strokes: null },
        }),
        photos: photosFor(["b1"]),
        omitted: 0,
      }),
    );
    const text = pdfText(buffer);
    expect(PHOTOS_REMOVED_PDF).toBe("Photos have been removed.");
    expect(text).toContain(squeeze(PHOTOS_REMOVED_PDF));
    expect(text).not.toMatch(/months/);
    expect(hasImage(buffer)).toBe(false);
    expect(drawsImage(buffer)).toBe(false);
  });

  it("flows a 40 unit complex across pages without throwing", async () => {
    const units = Array.from({ length: 40 }, (_, i) =>
      group(
        "unit",
        `Unit ${i + 1}`,
        [`u${i}b`],
        [`u${i}a`],
        i % 7 === 0 ? "ZZ E2E tenant refused entry" : undefined,
      ),
    );
    const groups = [group("common", "Common area", ["c1", "c2"], ["c3", "c4"]), ...units];
    const ids = groups.flatMap((g) => [...g.before, ...g.after].map((p) => p.photoId));
    const buffer = await renderToBuffer(
      JobReportPdf({
        doc: report({ groups, unitCount: 40, photoCount: ids.length }),
        photos: photosFor(ids),
        omitted: 0,
      }),
    );
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(pageCount(buffer)).toBeGreaterThanOrEqual(10);
    const text = pdfText(buffer);
    expect(text).toContain("Unit40");
    expect(text).toContain("40units");
  });

  it("keeps the Photos heading on the same page as the first photo row", async () => {
    // Page content streams come out in page order and each ends with its footer, so text before
    // "Page1of" is on page 1. From 17 to 32 done items the Photos heading walks down to the bottom of
    // page 1 and over to page 2 (19 is the case where the row's own bottom margin pushes it over).
    let movedToPage2 = 0;
    for (let n = 17; n <= 32; n += 1) {
      const doc = report({
        done: Array.from({ length: n }, (_, i) => `ZZ E2E task ${i + 1}`),
        notDone: [],
        note: null,
        corrections: [],
        teamSigner: null,
        siteSigner: null,
        groups: [group("house", "Photos", ["b1"], ["a1"])],
        photoCount: 2,
      });
      const text = pdfText(
        await renderToBuffer(JobReportPdf({ doc, photos: photosFor(["b1", "a1"]), omitted: 0 })),
      );
      const pageBreak = text.indexOf("Page1of");
      expect(pageBreak, `${n} done items: footer found`).toBeGreaterThan(0);
      expect(text, `${n} done items`).toContain("Before");
      const onPage1 = (words: string) => text.indexOf(words) < pageBreak;
      expect(onPage1("Photos"), `${n} done items`).toBe(onPage1("Before"));
      if (!onPage1("Photos")) movedToPage2 += 1;
    }
    expect(movedToPage2).toBeGreaterThan(0);
  });

  it("uses the brand fonts, header and contact footer", async () => {
    const buffer = await renderToBuffer(
      JobReportPdf({ doc: report(), photos: photosFor(["b1", "a1"]), omitted: 0 }),
    );
    const raw = buffer.toString("latin1");
    expect(raw).toMatch(/\+Poppins-Bold/);
    expect(raw).toMatch(/\+Inter-Regular/);
    expect(raw).not.toMatch(/\/BaseFont \/Helvetica/);
    const text = pdfText(buffer);
    expect(text).toContain(squeeze("Job report"));
    expect(text).toContain(
      squeeze("ACE Garden Services  ·  082 000 0000  ·  zz-e2e@example.com  ·  example.com"),
    );
    expect(text).toMatch(/Page1of\d+/);
  });

  it("leaves empty contact details out of the footer", async () => {
    const doc = report({ contact: { phone: "", email: "zz-e2e@example.com", website: "" } });
    const text = pdfText(
      await renderToBuffer(JobReportPdf({ doc, photos: new Map(), omitted: 0 })),
    );
    expect(text).toContain(squeeze("ACE Garden Services  ·  zz-e2e@example.com"));
    expect(text).not.toContain("··");
  });
});

/** A hook-free tree rendered by hand: function components are called; text and links are collected. */
function walk(node: ReactNode, out: { text: string[]; links: string[]; images: string[] }) {
  if (node === null || node === undefined || typeof node === "boolean") return;
  if (typeof node === "string" || typeof node === "number") {
    out.text.push(String(node));
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) walk(child, out);
    return;
  }
  if (!isValidElement(node)) return;
  const props = node.props as Record<string, unknown> & { children?: ReactNode };
  if (typeof node.type === "function") {
    walk((node.type as (p: unknown) => ReactNode)(props), out);
    return;
  }
  if (node.type === "a" && typeof props.href === "string") out.links.push(props.href);
  if (node.type === "img" && typeof props.src === "string") out.images.push(props.src);
  walk(props.children, out);
}

function rendered(element: ReactNode) {
  const out = { text: [] as string[], links: [] as string[], images: [] as string[] };
  walk(element, out);
  return { ...out, all: out.text.join(" ") };
}

const photoSrc = (id: string, size: "small" | "full") => `/photos/${id}?size=${size}`;

describe("JobReportView", () => {
  it("shows each small picture linking to the full one, groups in order", () => {
    const doc = report({
      groups: [
        group("common", "Common area", ["c1"], ["c2"]),
        group("unit", "Unit 2", ["u2b"], [], "ZZ E2E tenant refused entry"),
      ],
      unitCount: 2,
    });
    const view = rendered(<JobReportView doc={doc} photoSrc={photoSrc} />);
    expect(view.images).toEqual([
      "/photos/c1?size=small",
      "/photos/c2?size=small",
      "/photos/u2b?size=small",
    ]);
    expect(view.links).toEqual([
      "/photos/c1?size=full",
      "/photos/c2?size=full",
      "/photos/u2b?size=full",
    ]);
    expect(view.all).toContain("ZZ E2E tenant refused entry");
    expect(view.all.indexOf("Common area")).toBeLessThan(view.all.indexOf("Unit 2"));
    expect(view.all).toContain("Nobody on site");
    expect(view.all).not.toContain(EM_DASH);
  });

  it("says the photos were removed, with no number of months, and shows none", () => {
    const view = rendered(
      <JobReportView
        doc={report({ mediaRemoved: true, groups: [], photoCount: 0 })}
        photoSrc={photoSrc}
      />,
    );
    expect(PHOTOS_REMOVED).toBe("Photos have been removed.");
    expect(view.all).toContain(PHOTOS_REMOVED);
    expect(view.all).not.toMatch(/months/);
    expect(view.images).toEqual([]);
  });
});

describe("SignatureSvg", () => {
  it("draws the strokes as one path, and nothing without strokes", () => {
    const svg = SignatureSvg({ strokes: SIGNATURE, label: "Signature of ZZ" });
    expect(isValidElement(svg)).toBe(true);
    expect(SignatureSvg({ strokes: null, label: "Signature of ZZ" })).toBeNull();
  });
});
