import { describe, expect, it, vi } from "vitest";
import {
  REPORT_MEDIA_TIMEOUT_MS,
  REPORT_PDF_DEADLINE_MS,
  REPORT_PDF_FETCHES,
  fetchPhotosInBatches,
  fetchReportMedia,
  fetchReportMediaBytes,
  reportMediaSize,
  reportMediaUrl,
  type ReportMediaFetch,
} from "./report-media";

// Made-up values only.
const BASE = "https://staff.zz-e2e.example.com";
const SECRET = "zz-e2e-made-up-report-media-value-0001";
const PHOTO = "0b0f5c1e-6d0a-4c39-9a51-6f2f4a3c2b10";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

const jpeg = (bytes: Uint8Array = JPEG, contentType = "image/jpeg") =>
  new Response(bytes, { status: 200, headers: { "Content-Type": contentType } });
const text = (status: number) =>
  new Response("Not found", { status, headers: { "Content-Type": "text/plain" } });

const request = (fetch: ReportMediaFetch, timeoutMs?: number) => ({
  baseUrl: BASE,
  secret: SECRET,
  photoId: PHOTO,
  size: "small" as const,
  fetch,
  ...(timeoutMs === undefined ? {} : { timeoutMs }),
});

const read = async (body: ReadableStream<Uint8Array>) =>
  new Uint8Array(await new Response(body).arrayBuffer());

describe("reportMediaSize", () => {
  it("takes exactly small or full", () => {
    expect(reportMediaSize("small")).toBe("small");
    expect(reportMediaSize("full")).toBe("full");
    for (const bad of [null, "", "Small", "FULL", "large", " small"]) {
      expect(reportMediaSize(bad)).toBeNull();
    }
  });
});

describe("reportMediaUrl", () => {
  it("points at the staff app's report media route with the size", () => {
    expect(reportMediaUrl(BASE, PHOTO, "full")).toBe(`${BASE}/api/report-media/${PHOTO}?size=full`);
    expect(reportMediaUrl(BASE, "a/b?c", "small")).toBe(
      `${BASE}/api/report-media/a%2Fb%3Fc?size=small`,
    );
  });
});

describe("fetchReportMedia", () => {
  it("sends the secret as a bearer, follows no redirect, skips caches and sets a timeout", async () => {
    const fetch = vi.fn<ReportMediaFetch>(async () => jpeg());
    const result = await fetchReportMedia(request(fetch));
    expect(result.ok).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`${BASE}/api/report-media/${PHOTO}?size=small`);
    expect(init.method).toBe("GET");
    expect(init.headers).toEqual({ Authorization: `Bearer ${SECRET}` });
    expect(init.redirect).toBe("error");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(REPORT_MEDIA_TIMEOUT_MS).toBe(10_000);
  });

  it("hands over the picture's bytes for a 200 JPEG answer", async () => {
    const result = await fetchReportMedia(
      request(async () => jpeg(JPEG, "image/jpeg; charset=binary")),
    );
    if (!result.ok) throw new Error("expected a picture");
    expect(await read(result.body)).toEqual(JPEG);
  });

  it("answers 404 when the staff app refuses the photo", async () => {
    expect(await fetchReportMedia(request(async () => text(404)))).toEqual({
      ok: false,
      status: 404,
    });
  });

  it("answers 502 for any other answer from the staff app", async () => {
    for (const status of [400, 401, 403, 500, 503, 301, 302]) {
      expect(await fetchReportMedia(request(async () => text(status)))).toEqual({
        ok: false,
        status: 502,
      });
    }
    // A 200 that is not a JPEG picture is not passed on.
    expect(await fetchReportMedia(request(async () => jpeg(JPEG, "text/html")))).toEqual({
      ok: false,
      status: 502,
    });
    expect(
      await fetchReportMedia(request(async () => new Response(JPEG, { status: 200 }))),
    ).toEqual({ ok: false, status: 502 });
  });

  it("answers 502 when the fetch fails (network, refused redirect)", async () => {
    const fetch = vi.fn<ReportMediaFetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await fetchReportMedia(request(fetch))).toEqual({ ok: false, status: 502 });
  });

  it("answers 502 when the staff app does not answer in time", async () => {
    // A fetch that only ends when its signal aborts, like the real one.
    const hang: ReportMediaFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const started = Date.now();
    expect(await fetchReportMedia(request(hang, 50))).toEqual({ ok: false, status: 502 });
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe("the report PDF's shared deadline", () => {
  /** A fetch that only ends when its signal aborts, like the real one. */
  const hang: ReportMediaFetch = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });

  it("is 25 seconds", () => {
    expect(REPORT_PDF_DEADLINE_MS).toBe(25_000);
  });

  it("ends a single fetch when the shared deadline fires before its own time limit", async () => {
    const deadline = new AbortController();
    const pending = fetchReportMediaBytes({ ...request(hang), signal: deadline.signal });
    deadline.abort();
    expect(await pending).toBeNull();
  });

  it("counts every photo not fetched by then as missing and still returns, even when a load ignores the signal", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => `photo-${i}`);
    const deadline = new AbortController();
    const asked: string[] = [];
    const load = (id: string): Promise<Uint8Array | null> => {
      asked.push(id);
      // The first batch: two answer at once, the rest never answer at all.
      if (id === "photo-0" || id === "photo-1") return Promise.resolve(JPEG);
      return new Promise<Uint8Array | null>(() => {});
    };
    const pending = fetchPhotosInBatches(ids, load, 8, deadline.signal);
    await new Promise((resolve) => setTimeout(resolve, 10));
    deadline.abort();
    const { photos, missing } = await pending;
    expect([...photos.keys()]).toEqual(["photo-0", "photo-1"]);
    expect(missing).toBe(18);
    // Nothing after the deadline was asked for.
    expect(asked).toHaveLength(8);
  });

  it("passes the shared signal to each load, and asks for nothing once it has fired", async () => {
    const deadline = new AbortController();
    const seen: (AbortSignal | undefined)[] = [];
    const load = vi.fn(async (_id: string, signal?: AbortSignal) => {
      seen.push(signal);
      return JPEG;
    });
    await fetchPhotosInBatches(["a", "b"], load, 8, deadline.signal);
    expect(seen).toEqual([deadline.signal, deadline.signal]);
    deadline.abort();
    load.mockClear();
    expect(await fetchPhotosInBatches(["a", "b", "c"], load, 8, deadline.signal)).toEqual({
      photos: new Map(),
      missing: 3,
    });
    expect(load).not.toHaveBeenCalled();
  });
});

describe("fetchReportMediaBytes", () => {
  it("gives the whole picture, or null for any failure", async () => {
    expect(await fetchReportMediaBytes(request(async () => jpeg()))).toEqual(JPEG);
    expect(await fetchReportMediaBytes(request(async () => text(404)))).toBeNull();
    expect(await fetchReportMediaBytes(request(async () => text(500)))).toBeNull();
  });

  it("gives null when the picture breaks off while being read", async () => {
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(JPEG);
        controller.error(new Error("connection reset"));
      },
    });
    const fetch: ReportMediaFetch = async () =>
      new Response(broken, { status: 200, headers: { "Content-Type": "image/jpeg" } });
    expect(await fetchReportMediaBytes(request(fetch))).toBeNull();
  });
});

describe("fetchPhotosInBatches", () => {
  const ids = Array.from({ length: 19 }, (_, i) => `photo-${i}`);

  it("fetches at most 8 at a time by default and keeps every photo found", async () => {
    let running = 0;
    let most = 0;
    const load = async (id: string) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 2));
      running -= 1;
      return new TextEncoder().encode(id);
    };
    const { photos, missing } = await fetchPhotosInBatches(ids, load);
    expect(REPORT_PDF_FETCHES).toBe(8);
    expect(most).toBe(8);
    expect(missing).toBe(0);
    expect([...photos.keys()]).toEqual(ids);
    expect(new TextDecoder().decode(photos.get("photo-7"))).toBe("photo-7");
  });

  it("leaves out and counts photos that are null or throw, without failing the rest", async () => {
    const load = async (id: string) => {
      if (id === "photo-3") return null;
      if (id === "photo-11") throw new Error("staff app down");
      return JPEG;
    };
    const { photos, missing } = await fetchPhotosInBatches(ids, load);
    expect(missing).toBe(2);
    expect(photos.size).toBe(17);
    expect(photos.has("photo-3")).toBe(false);
    expect(photos.has("photo-11")).toBe(false);
  });

  it("does nothing for no photos and survives a nonsense batch size", async () => {
    const load = vi.fn(async () => JPEG);
    expect(await fetchPhotosInBatches([], load)).toEqual({ photos: new Map(), missing: 0 });
    expect(load).not.toHaveBeenCalled();
    const { photos } = await fetchPhotosInBatches(["a", "b"], load, 0);
    expect(photos.size).toBe(2);
  });
});
