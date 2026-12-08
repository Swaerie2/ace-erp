import { describe, expect, it } from "vitest";
import {
  COMMON_MAX_PHOTOS,
  HOUSE_MAX_PHOTOS,
  NOT_DONE_MAX_PHOTOS,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_EDGE,
  PHOTO_TARGET_EDGE,
  THUMB_EDGE,
  THUMB_MAX_BYTES,
  UNIT_MAX_PHOTOS,
  VISIT_MAX_PHOTOS,
  completionPhotoProblems,
  photoAddProblem,
  type PhotoMeta,
} from "./photo-rules";

const photo = (phase: PhotoMeta["phase"], unitId: string | null = null): PhotoMeta => ({
  unitId,
  phase,
});
const many = (count: number, phase: PhotoMeta["phase"], unitId: string | null = null) =>
  Array.from({ length: count }, () => photo(phase, unitId));

/** Made-up unit ids and their labels. */
const LABELS: Record<string, string> = { a: "2", b: "12", c: "3A" };
const labelOf = (id: string) => LABELS[id] ?? "?";
const noNotes: ReadonlySet<string> = new Set();

describe("photo limits", () => {
  it("has the agreed values", () => {
    expect({
      PHOTO_MAX_BYTES,
      THUMB_MAX_BYTES,
      PHOTO_TARGET_EDGE,
      PHOTO_MAX_EDGE,
      THUMB_EDGE,
      HOUSE_MAX_PHOTOS,
      COMMON_MAX_PHOTOS,
      UNIT_MAX_PHOTOS,
      NOT_DONE_MAX_PHOTOS,
      VISIT_MAX_PHOTOS,
    }).toEqual({
      PHOTO_MAX_BYTES: 1_048_576,
      THUMB_MAX_BYTES: 153_600,
      PHOTO_TARGET_EDGE: 1600,
      PHOTO_MAX_EDGE: 2000,
      THUMB_EDGE: 480,
      HOUSE_MAX_PHOTOS: 12,
      COMMON_MAX_PHOTOS: 12,
      UNIT_MAX_PHOTOS: 4,
      NOT_DONE_MAX_PHOTOS: 2,
      VISIT_MAX_PHOTOS: 300,
    });
  });
});

describe("photoAddProblem", () => {
  it("allows the first photo of a house and of a complex", () => {
    expect(photoAddProblem([], photo("BEFORE"), false)).toBeNull();
    expect(photoAddProblem([], photo("BEFORE"), true)).toBeNull();
    expect(photoAddProblem([], photo("AFTER", "a"), true)).toBeNull();
    expect(photoAddProblem([], photo("NOT_DONE"), false)).toBeNull();
  });

  it("refuses a unit number on a house photo", () => {
    for (const phase of ["BEFORE", "AFTER", "NOT_DONE"] as const) {
      expect(photoAddProblem([], photo(phase, "a"), false)).toBe(
        "This property has no units, so a photo cannot have a unit number.",
      );
    }
  });

  it("allows a house 12 photos, before and after together", () => {
    const eleven = [...many(6, "BEFORE"), ...many(5, "AFTER")];
    expect(photoAddProblem(eleven, photo("AFTER"), false)).toBeNull();
    expect(photoAddProblem([...eleven, photo("AFTER")], photo("BEFORE"), false)).toBe(
      "A job can have at most 12 photos.",
    );
  });

  it("allows 12 common area photos, not counting unit photos", () => {
    const existing = [...many(11, "BEFORE"), ...many(4, "BEFORE", "a")];
    expect(photoAddProblem(existing, photo("AFTER"), true)).toBeNull();
    expect(photoAddProblem([...existing, photo("AFTER")], photo("AFTER"), true)).toBe(
      "The common area can have at most 12 photos.",
    );
    // A full common area does not stop a unit photo.
    expect(photoAddProblem(many(12, "BEFORE"), photo("BEFORE", "a"), true)).toBeNull();
  });

  it("allows 4 photos for each unit", () => {
    const three = [...many(2, "BEFORE", "a"), photo("AFTER", "a")];
    expect(photoAddProblem(three, photo("AFTER", "a"), true)).toBeNull();
    const four = [...three, photo("AFTER", "a")];
    expect(photoAddProblem(four, photo("AFTER", "a"), true)).toBe(
      "A unit can have at most 4 photos.",
    );
    expect(photoAddProblem(four, photo("BEFORE", "b"), true)).toBeNull();
    expect(photoAddProblem(four, photo("BEFORE"), true)).toBeNull();
  });

  it("allows 2 not-done photos, counted apart from the others", () => {
    expect(photoAddProblem([photo("NOT_DONE")], photo("NOT_DONE"), false)).toBeNull();
    const two = many(2, "NOT_DONE");
    expect(photoAddProblem(two, photo("NOT_DONE"), false)).toBe(
      "You can add at most 2 photos for a job that was not done.",
    );
    expect(
      photoAddProblem([photo("NOT_DONE"), photo("NOT_DONE", "a")], photo("NOT_DONE", "b"), true),
    ).toBe("You can add at most 2 photos for a job that was not done.");
    expect(photoAddProblem(many(12, "BEFORE"), photo("NOT_DONE"), false)).toBeNull();
    expect(photoAddProblem([...many(11, "BEFORE"), ...two], photo("AFTER"), false)).toBeNull();
    expect(
      photoAddProblem(
        [...many(3, "BEFORE", "a"), photo("NOT_DONE", "a")],
        photo("AFTER", "a"),
        true,
      ),
    ).toBeNull();
  });

  it("allows 300 photos on one visit, of any kind", () => {
    // 75 units with 4 photos each is 300.
    const full = Array.from({ length: 75 }, (_, i) => many(4, "BEFORE", `unit-${i}`)).flat();
    expect(full).toHaveLength(300);
    expect(photoAddProblem(full.slice(1), photo("BEFORE", "new"), true)).toBeNull();
    for (const add of [photo("BEFORE", "new"), photo("AFTER"), photo("NOT_DONE")]) {
      expect(photoAddProblem(full, add, true)).toBe("A job can have at most 300 photos in total.");
    }
  });
});

describe("completionPhotoProblems", () => {
  it("is happy with a before and an after on a house", () => {
    expect(
      completionPhotoProblems([photo("BEFORE"), photo("AFTER")], false, noNotes, labelOf),
    ).toEqual([]);
  });

  it("asks a house for each missing photo", () => {
    expect(completionPhotoProblems([], false, noNotes, labelOf)).toEqual([
      "Add a before photo.",
      "Add an after photo.",
    ]);
    expect(completionPhotoProblems([photo("BEFORE")], false, noNotes, labelOf)).toEqual([
      "Add an after photo.",
    ]);
    expect(completionPhotoProblems([photo("AFTER")], false, noNotes, labelOf)).toEqual([
      "Add a before photo.",
    ]);
  });

  it("asks a complex for each missing common area photo, even when units are photographed", () => {
    const units = [photo("BEFORE", "a"), photo("AFTER", "a")];
    expect(completionPhotoProblems(units, true, noNotes, labelOf)).toEqual([
      "Add a before photo of the common area.",
      "Add an after photo of the common area.",
    ]);
    expect(completionPhotoProblems([...units, photo("BEFORE")], true, noNotes, labelOf)).toEqual([
      "Add an after photo of the common area.",
    ]);
  });

  const common = [photo("BEFORE"), photo("AFTER")];

  it("does not ask for units that were not photographed", () => {
    expect(completionPhotoProblems(common, true, noNotes, labelOf)).toEqual([]);
  });

  it("asks a photographed unit for the missing half, in natural unit order", () => {
    const photos = [...common, photo("BEFORE", "b"), photo("AFTER", "c"), photo("BEFORE", "a")];
    expect(completionPhotoProblems(photos, true, noNotes, labelOf)).toEqual([
      "Unit 2 needs an after photo, or a reason.",
      "Unit 3A needs a before photo, or a reason.",
      "Unit 12 needs an after photo, or a reason.",
    ]);
  });

  it("accepts a unit with both, or with a recorded reason", () => {
    const photos = [...common, photo("BEFORE", "a"), photo("AFTER", "a"), photo("BEFORE", "b")];
    expect(completionPhotoProblems(photos, true, new Set(["b"]), labelOf)).toEqual([]);
  });

  it("never lets a reason stand in for the common area", () => {
    expect(completionPhotoProblems([photo("BEFORE")], true, new Set(["a"]), labelOf)).toEqual([
      "Add an after photo of the common area.",
    ]);
  });

  it("never counts not-done photos", () => {
    expect(completionPhotoProblems(many(2, "NOT_DONE"), false, noNotes, labelOf)).toEqual([
      "Add a before photo.",
      "Add an after photo.",
    ]);
    expect(
      completionPhotoProblems([...common, photo("NOT_DONE", "a")], true, noNotes, labelOf),
    ).toEqual([]);
    expect(completionPhotoProblems([photo("NOT_DONE")], true, noNotes, labelOf)).toEqual([
      "Add a before photo of the common area.",
      "Add an after photo of the common area.",
    ]);
  });
});
