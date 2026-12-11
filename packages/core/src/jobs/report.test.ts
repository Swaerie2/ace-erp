import { describe, expect, it } from "vitest";
import {
  JOB_REPORT_BUSINESS_NAME,
  PDF_PHOTO_BUDGET,
  buildJobReport,
  formatTimeOnSite,
  selectPdfPhotos,
  type JobReportPhotoGroup,
  type JobReportRows,
} from "./report";

// Made-up data only.

const EM_DASH = String.fromCharCode(0x2014);
const SIGNATURE = [Array.from({ length: 8 }, (_, i) => [10 + i * 10, 20 + i * 5])];

const UNIT_2 = "00000000-0000-4000-8000-000000000002";
const UNIT_10 = "00000000-0000-4000-8000-000000000010";
const UNIT_3 = "00000000-0000-4000-8000-000000000003";

const at = (time: string) => new Date(`2099-06-15T${time}:00.000Z`);
let next = 0;
const photo = (
  phase: "BEFORE" | "AFTER" | "NOT_DONE",
  unitId: string | null,
  opts: { time?: string; state?: "UPLOADING" | "STORED"; id?: string } = {},
) => {
  next += 1;
  return {
    id: opts.id ?? `p${String(next).padStart(3, "0")}`,
    unitId,
    phase,
    state: opts.state ?? ("STORED" as const),
    createdAt: at(opts.time ?? "08:10"),
    thumbSize: 1000,
  };
};

function rows(overrides: Partial<JobReportRows> = {}): JobReportRows {
  return {
    date: new Date("2099-06-15T00:00:00.000Z"),
    // 10:00 to 11:25 in South Africa.
    arrivedAt: at("08:00"),
    completedAt: at("09:25"),
    note: "ZZ E2E left the gate closed",
    siteNoSignReason: null,
    mediaRemovedAt: null,
    property: {
      label: "ZZ E2E Main house",
      addressLine1: "12 Made Up Street",
      addressLine2: null,
      suburb: "Testville",
      city: "Faketown",
      postalCode: "0001",
      isComplex: false,
    },
    items: [
      { sortOrder: 2, description: "ZZ E2E Edge", done: false, undoneReason: "ZZ E2E too wet" },
      { sortOrder: 1, description: "ZZ E2E Mow", done: true, undoneReason: null },
      { sortOrder: 3, description: "ZZ E2E Weed", done: true, undoneReason: null },
    ],
    photos: [photo("AFTER", null, { time: "09:00" }), photo("BEFORE", null, { time: "08:05" })],
    unitNotes: [],
    signOffs: [
      { kind: "SITE", name: "ZZ E2E Mrs Site", strokes: SIGNATURE },
      { kind: "TEAM", name: "ZZ E2E Sipho Field", strokes: SIGNATURE },
    ],
    corrections: [
      { text: "ZZ E2E second", createdAt: new Date("2099-06-17T08:00:00.000Z") },
      { text: "ZZ E2E first", createdAt: new Date("2099-06-16T08:00:00.000Z") },
    ],
    units: [],
    contact: null,
    ...overrides,
  };
}

describe("formatTimeOnSite", () => {
  it("reads as hours and minutes", () => {
    const min = 60_000;
    expect(formatTimeOnSite(85 * min)).toBe("1 h 25 min");
    expect(formatTimeOnSite(25 * min)).toBe("25 min");
    expect(formatTimeOnSite(120 * min)).toBe("2 h");
    expect(formatTimeOnSite(20_000)).toBe("Under 1 min");
    expect(formatTimeOnSite(-1)).toBeNull();
  });
});

describe("buildJobReport", () => {
  it("lays out a house job with its labels", () => {
    const doc = buildJobReport(rows());
    expect(doc.businessName).toBe(JOB_REPORT_BUSINESS_NAME);
    expect(doc.businessName).toBe("ACE Garden Services");
    expect(doc.propertyLabel).toBe("ZZ E2E Main house");
    expect(doc.address).toBe("12 Made Up Street, Testville, Faketown, 0001");
    expect(doc.dateLabel).toBe("15 Jun 2099");
    expect(doc.arrivedLabel).toBe("10:00");
    expect(doc.completedLabel).toBe("11:25");
    expect(doc.timeOnSite).toBe("1 h 25 min");
    expect(doc.done).toEqual(["ZZ E2E Mow", "ZZ E2E Weed"]);
    expect(doc.notDone).toEqual([{ description: "ZZ E2E Edge", reason: "ZZ E2E too wet" }]);
    expect(doc.note).toBe("ZZ E2E left the gate closed");
    expect(doc.corrections).toEqual([
      { text: "ZZ E2E first", dateLabel: "16 Jun 2099" },
      { text: "ZZ E2E second", dateLabel: "17 Jun 2099" },
    ]);
    expect(doc.teamSigner).toEqual({ name: "ZZ E2E Sipho Field", strokes: SIGNATURE });
    expect(doc.siteSigner).toEqual({ name: "ZZ E2E Mrs Site", strokes: SIGNATURE });
    expect(doc.unitCount).toBeNull();
    expect(doc.mediaRemoved).toBe(false);
    expect(doc.photoCount).toBe(2);
    expect(doc.groups).toHaveLength(1);
    const [group] = doc.groups;
    expect(group?.kind).toBe("house");
    expect(group?.title).toBe("Photos");
    expect(group?.before.map((p) => p.photoId)).toHaveLength(1);
    expect(group?.after).toHaveLength(1);
    expect(group).not.toHaveProperty("note");
  });

  it("gives the reason when nobody signed on site, and null strokes when they cannot be read", () => {
    const doc = buildJobReport(
      rows({
        siteNoSignReason: "NOBODY",
        signOffs: [{ kind: "TEAM", name: "ZZ E2E Sipho Field", strokes: null }],
      }),
    );
    expect(doc.siteSigner).toEqual({ reason: "Nobody on site" });
    expect(doc.teamSigner).toEqual({ name: "ZZ E2E Sipho Field", strokes: null });
    const declined = buildJobReport(
      rows({
        siteNoSignReason: "DECLINED",
        signOffs: [{ kind: "TEAM", name: "ZZ E2E Sipho Field", strokes: [[["x"]]] }],
      }),
    );
    expect(declined.siteSigner).toEqual({ reason: "Declined to sign" });
    expect(declined.teamSigner?.strokes).toBeNull();
  });

  it("leaves out times and signers a job does not have yet", () => {
    const doc = buildJobReport(
      rows({ arrivedAt: null, completedAt: null, signOffs: [], note: null }),
    );
    expect(doc.arrivedLabel).toBeNull();
    expect(doc.completedLabel).toBeNull();
    expect(doc.timeOnSite).toBeNull();
    expect(doc.teamSigner).toBeNull();
    expect(doc.siteSigner).toBeNull();
    expect(doc.note).toBeNull();
  });

  it("puts the common area first, then units in natural order, before and after in time order", () => {
    const common1 = photo("BEFORE", null, { time: "08:05", id: "c-before-1" });
    const common2 = photo("BEFORE", null, { time: "08:01", id: "c-before-0" });
    const commonAfter = photo("AFTER", null, { time: "09:00", id: "c-after" });
    const u10b = photo("BEFORE", UNIT_10, { id: "u10-before" });
    const u10a = photo("AFTER", UNIT_10, { id: "u10-after" });
    const u2b = photo("BEFORE", UNIT_2, { id: "u2-before" });
    const doc = buildJobReport(
      rows({
        property: { ...rows().property, isComplex: true },
        photos: [
          u10a,
          u2b,
          common1,
          u10b,
          commonAfter,
          common2,
          photo("NOT_DONE", null, { id: "not-done" }),
          photo("AFTER", UNIT_2, { id: "still-uploading", state: "UPLOADING" }),
        ],
        unitNotes: [
          { unitId: UNIT_2, reason: "ZZ E2E tenant refused entry" },
          { unitId: UNIT_3, reason: "ZZ E2E no access" },
        ],
        units: [
          { id: UNIT_10, label: "10" },
          { id: UNIT_3, label: "3" },
          { id: UNIT_2, label: "2" },
        ],
      }),
    );
    expect(doc.unitCount).toBe(3);
    expect(doc.photoCount).toBe(6);
    expect(doc.groups.map((g) => [g.kind, g.title, g.note ?? null])).toEqual([
      ["common", "Common area", null],
      ["unit", "Unit 2", "ZZ E2E tenant refused entry"],
      ["unit", "Unit 3", "ZZ E2E no access"],
      ["unit", "Unit 10", null],
    ]);
    const ids = (list: { photoId: string }[]) => list.map((p) => p.photoId);
    expect(ids(doc.groups[0]!.before)).toEqual(["c-before-0", "c-before-1"]);
    expect(ids(doc.groups[0]!.after)).toEqual(["c-after"]);
    expect(ids(doc.groups[1]!.before)).toEqual(["u2-before"]);
    expect(ids(doc.groups[1]!.after)).toEqual([]);
    expect(doc.groups[2]!.before).toEqual([]);
    expect(ids(doc.groups[3]!.before)).toEqual(["u10-before"]);
    expect(ids(doc.groups[3]!.after)).toEqual(["u10-after"]);
  });

  it("says when photos were removed, keeping unit notes", () => {
    const doc = buildJobReport(
      rows({
        mediaRemovedAt: new Date("2100-06-16T00:00:00.000Z"),
        photos: [],
        property: { ...rows().property, isComplex: true },
        unitNotes: [{ unitId: UNIT_2, reason: "ZZ E2E tenant refused entry" }],
        units: [{ id: UNIT_2, label: "2" }],
      }),
    );
    expect(doc.mediaRemoved).toBe(true);
    expect(doc.photoCount).toBe(0);
    expect(doc.groups.map((g) => g.title)).toEqual(["Unit 2"]);
  });

  it("has no em dash in any fixed words", () => {
    const doc = buildJobReport(rows({ siteNoSignReason: "NOBODY", signOffs: [] }));
    expect(JSON.stringify(doc)).not.toContain(EM_DASH);
  });

  it("carries the business contact details, or empty ones without a wording row", () => {
    const withContact = buildJobReport({
      ...rows(),
      contact: { phone: "082 000 0000", email: "zz-e2e@example.com", website: "example.com" },
    });
    expect(withContact.contact).toEqual({
      phone: "082 000 0000",
      email: "zz-e2e@example.com",
      website: "example.com",
    });
    expect(buildJobReport({ ...rows(), contact: null }).contact).toEqual({
      phone: "",
      email: "",
      website: "",
    });
  });
});

describe("selectPdfPhotos", () => {
  const group = (
    kind: JobReportPhotoGroup["kind"],
    title: string,
    before: string[],
    after: string[],
  ): JobReportPhotoGroup => ({
    kind,
    title,
    before: before.map((photoId) => ({ photoId })),
    after: after.map((photoId) => ({ photoId })),
  });
  const sizesOf = (entries: [string, number][]) => new Map(entries);

  it("takes every photo when they all fit", () => {
    const groups = [group("house", "Photos", ["a", "b"], ["c"])];
    const result = selectPdfPhotos(
      groups,
      sizesOf([
        ["a", 10],
        ["b", 10],
        ["c", 10],
      ]),
      30,
    );
    expect([...result.include].sort()).toEqual(["a", "b", "c"]);
    expect(result.omitted).toBe(0);
  });

  it("uses an 11 MB budget by default", () => {
    expect(PDF_PHOTO_BUDGET).toBe(11 * 1024 * 1024);
    const groups = [group("house", "Photos", ["a"], ["b"])];
    const big = sizesOf([
      ["a", 6 * 1024 * 1024],
      ["b", 6 * 1024 * 1024],
    ]);
    expect(selectPdfPhotos(groups, big).omitted).toBe(1);
  });

  it("over the budget keeps common area photos that fit, then one pair per unit in order", () => {
    const groups = [
      group("common", "Common area", ["c1", "c2"], ["c3"]),
      group("unit", "Unit 1", ["u1b1", "u1b2"], ["u1a1", "u1a2"]),
      group("unit", "Unit 2", ["u2b1"], ["u2a1"]),
      group("unit", "Unit 3", ["u3b1"], ["u3a1"]),
    ];
    const sizes = new Map<string, number>(
      groups.flatMap((g) => [...g.before, ...g.after].map((p) => [p.photoId, 10] as const)),
    );
    sizes.set("c2", 1000); // too large to ever fit: skipped, the rest of the common area still goes in
    const result = selectPdfPhotos(groups, sizes, 75);
    expect([...result.include]).toEqual(["c1", "c3", "u1b1", "u1a1", "u2b1", "u2a1", "u3b1"]);
    expect(result.omitted).toBe(11 - 7);
  });

  it("stops adding unit photos at the first one that does not fit", () => {
    const groups = [
      group("unit", "Unit 1", ["a"], ["b"]),
      group("unit", "Unit 2", ["c"], ["d"]),
      group("unit", "Unit 3", ["e"], ["f"]),
    ];
    const sizes = sizesOf([
      ["a", 10],
      ["b", 10],
      ["c", 50],
      ["d", 10],
      ["e", 10],
      ["f", 10],
    ]);
    const result = selectPdfPhotos(groups, sizes, 45);
    expect([...result.include]).toEqual(["a", "b"]);
    expect(result.omitted).toBe(4);
  });

  it("never takes a photo whose size is unknown", () => {
    const groups = [group("house", "Photos", ["a"], ["b"])];
    const result = selectPdfPhotos(groups, sizesOf([["a", 10]]), 1000);
    expect([...result.include]).toEqual(["a"]);
    expect(result.omitted).toBe(1);
  });

  it("is empty for no photos", () => {
    expect(selectPdfPhotos([], new Map())).toEqual({ include: new Set(), omitted: 0 });
  });
});
