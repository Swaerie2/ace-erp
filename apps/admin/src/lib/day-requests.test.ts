import { describe, expect, it } from "vitest";
import {
  contentLengthProblem,
  isSameOrigin,
  readLimitedBody,
  UPLOAD_MAX_BYTES,
  uploadFieldsFrom,
} from "./day-requests";

const PHOTO = "0b6f3a52-4c1e-4f7a-9a51-2f1d3c4b5a69";
const UNIT = "7d1e9c40-2b6a-4e8f-8c3d-5a4b3c2d1e0f";

describe("isSameOrigin", () => {
  it("accepts the same host and port", () => {
    expect(isSameOrigin("https://staff.example.com", "staff.example.com")).toBe(true);
    expect(isSameOrigin("http://localhost:3100", "localhost:3100")).toBe(true);
    expect(isSameOrigin("https://Staff.Example.com", "staff.example.COM")).toBe(true);
  });

  it.each([
    [null, "staff.example.com"],
    ["null", "staff.example.com"],
    ["https://staff.example.com", null],
    ["https://evil.example.com", "staff.example.com"],
    ["https://staff.example.com.evil.test", "staff.example.com"],
    ["http://localhost:3200", "localhost:3100"],
    ["http://localhost", "localhost:3100"],
    ["ftp://staff.example.com", "staff.example.com"],
    ["https://staff.example.com/path", "staff.example.com"],
    ["https://user@staff.example.com", "staff.example.com"],
    ["not a url", "staff.example.com"],
    ["", "staff.example.com"],
  ])("refuses origin %s for host %s", (origin, host) => {
    expect(isSameOrigin(origin, host)).toBe(false);
  });
});

describe("contentLengthProblem", () => {
  it("allows a missing header (the body is counted instead) and sizes within the limit", () => {
    expect(contentLengthProblem(null, UPLOAD_MAX_BYTES)).toBeNull();
    expect(contentLengthProblem("0", UPLOAD_MAX_BYTES)).toBeNull();
    expect(contentLengthProblem(String(UPLOAD_MAX_BYTES), UPLOAD_MAX_BYTES)).toBeNull();
  });

  it("refuses more than the limit", () => {
    expect(contentLengthProblem(String(UPLOAD_MAX_BYTES + 1), UPLOAD_MAX_BYTES)).toBe("too large");
    expect(contentLengthProblem("999999999999999", UPLOAD_MAX_BYTES)).toBe("too large");
  });

  it.each(["", "-1", "1.5", "1e9", "abc", "12 34", "9999999999999999999"])(
    "calls %s invalid",
    (header) => {
      expect(contentLengthProblem(header, UPLOAD_MAX_BYTES)).toBe("invalid");
    },
  );

  it("keeps the limit at 1.4 MB, above a full photo and a small one", () => {
    expect(UPLOAD_MAX_BYTES).toBe(1_400_000);
    expect(UPLOAD_MAX_BYTES).toBeGreaterThan(1_048_576 + 153_600 + 2_000);
  });
});

function streamOf(chunks: number[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = chunks[i];
      i += 1;
      if (size === undefined) controller.close();
      else controller.enqueue(new Uint8Array(size).fill(7));
    },
  });
}

describe("readLimitedBody", () => {
  it("reads a body within the limit whole", async () => {
    const bytes = await readLimitedBody(streamOf([3, 4, 5]), 12);
    expect(bytes?.length).toBe(12);
  });

  it("stops as soon as the body goes over the limit", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(10));
      },
    });
    expect(await readLimitedBody(stream, 25)).toBeNull();
    expect(pulled).toBeLessThan(6);
  });

  it("gives an empty body for no body", async () => {
    expect((await readLimitedBody(null, 10))?.length).toBe(0);
  });
});

function form(values: Record<string, string | Blob | (string | Blob)[]>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) {
    for (const v of Array.isArray(value) ? value : [value]) data.append(name, v);
  }
  return data;
}

const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" });

describe("uploadFieldsFrom", () => {
  it("reads a common area photo", () => {
    const result = uploadFieldsFrom(
      form({
        photoId: PHOTO.toUpperCase(),
        phase: "BEFORE",
        unitId: "",
        full: jpeg(),
        thumb: jpeg(),
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.fields.photoId).toBe(PHOTO);
    expect(result.fields.phase).toBe("BEFORE");
    expect(result.fields.unitId).toBeNull();
  });

  it("reads a unit photo", () => {
    const result = uploadFieldsFrom(
      form({ photoId: PHOTO, phase: "AFTER", unitId: UNIT, full: jpeg(), thumb: jpeg() }),
    );
    expect(result.ok && result.fields.unitId).toBe(UNIT);
  });

  it.each([
    ["photoId", { photoId: "not-an-id" }],
    ["photoId", { photoId: [PHOTO, PHOTO] }],
    ["phase", { phase: "DURING" }],
    ["phase", { phase: "before" }],
    ["unitId", { unitId: "../x" }],
    ["files", { full: "text" }],
    ["files", { thumb: new Blob([]) }],
  ] as const)("refuses a bad %s", (problem, change) => {
    const values = {
      photoId: PHOTO,
      phase: "BEFORE",
      unitId: "",
      full: jpeg(),
      thumb: jpeg(),
      ...change,
    } as Record<string, string | Blob | (string | Blob)[]>;
    expect(uploadFieldsFrom(form(values))).toEqual({ ok: false, problem });
  });

  it("refuses a missing unit box", () => {
    const data = form({ photoId: PHOTO, phase: "BEFORE", full: jpeg(), thumb: jpeg() });
    expect(uploadFieldsFrom(data)).toEqual({ ok: false, problem: "unitId" });
  });
});
