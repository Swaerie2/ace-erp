// Fetching a job report photo from the staff app, for the client's private report link. The portal never
// holds the storage key: it asks the staff app's `/api/report-media/<photoId>?size=` with the shared secret.
// The address, the secret and `fetch` come in as arguments, so this is tested without a network. The caller
// checks the link and the photo first (checkReportPhotoViaLink, or a report read through getReportViaLink).
// Nothing here logs, and nothing here repeats the secret, the address or the error.

export type ReportMediaSize = "small" | "full";

/** How long the staff app has to answer, headers and picture together. */
export const REPORT_MEDIA_TIMEOUT_MS = 10_000;
/** How many photos the report PDF fetches from the staff app at once. */
export const REPORT_PDF_FETCHES = 8;

export type ReportMediaFetch = (url: string, init: RequestInit) => Promise<Response>;

export type ReportMediaRequest = {
  /** The staff app's address, no trailing slash (getAdminBaseUrl). */
  baseUrl: string;
  /** The shared secret (getReportMediaSecret). */
  secret: string;
  photoId: string;
  size: ReportMediaSize;
  fetch: ReportMediaFetch;
  timeoutMs?: number;
};

/**
 * The picture's bytes as they arrive, or why not: 404 when the staff app refused the photo (it answers 404
 * for anything it will not serve), 502 for everything else (no answer in time, a redirect, an error, or an
 * answer that is not a JPEG picture).
 */
export type ReportMediaResult =
  { ok: true; body: ReadableStream<Uint8Array> } | { ok: false; status: 404 | 502 };

/** The size asked for in `?size=`: exactly "small" or "full", anything else is null. */
export function reportMediaSize(value: string | null): ReportMediaSize | null {
  return value === "small" || value === "full" ? value : null;
}

/** The staff app's address for one photo. */
export function reportMediaUrl(baseUrl: string, photoId: string, size: ReportMediaSize): string {
  return `${baseUrl}/api/report-media/${encodeURIComponent(photoId)}?size=${size}`;
}

const isJpeg = (contentType: string | null) =>
  (contentType ?? "").split(";")[0]?.trim().toLowerCase() === "image/jpeg";

/** Asks the staff app for one photo. Never throws. */
export async function fetchReportMedia(request: ReportMediaRequest): Promise<ReportMediaResult> {
  let response: Response;
  try {
    response = await request.fetch(reportMediaUrl(request.baseUrl, request.photoId, request.size), {
      method: "GET",
      headers: { Authorization: `Bearer ${request.secret}` },
      // A redirect is never followed: the secret goes to the staff app's own address only.
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(request.timeoutMs ?? REPORT_MEDIA_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: 502 };
  }
  if (response.status === 200 && response.body && isJpeg(response.headers.get("content-type"))) {
    return { ok: true, body: response.body };
  }
  try {
    await response.body?.cancel();
  } catch {
    // Nothing to do: the answer is not used.
  }
  return { ok: false, status: response.status === 404 ? 404 : 502 };
}

/** One photo's whole bytes (for the PDF), or null for any failure, including one while reading. */
export async function fetchReportMediaBytes(
  request: ReportMediaRequest,
): Promise<Uint8Array | null> {
  const result = await fetchReportMedia(request);
  if (!result.ok) return null;
  try {
    return new Uint8Array(await new Response(result.body).arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * The bytes of each photo in `ids`, fetched `batchSize` at a time. A photo that cannot be had (null, or
 * `load` throws) is left out and counted in `missing`; this never throws for one.
 */
export async function fetchPhotosInBatches(
  ids: Iterable<string>,
  load: (photoId: string) => Promise<Uint8Array | null>,
  batchSize: number = REPORT_PDF_FETCHES,
): Promise<{ photos: Map<string, Uint8Array>; missing: number }> {
  const list = [...ids];
  const step = Math.max(1, Math.floor(batchSize));
  const photos = new Map<string, Uint8Array>();
  let missing = 0;
  for (let start = 0; start < list.length; start += step) {
    const batch = list.slice(start, start + step);
    const found = await Promise.all(
      batch.map(async (id) => {
        try {
          return await load(id);
        } catch {
          return null;
        }
      }),
    );
    batch.forEach((id, i) => {
      const bytes = found[i];
      if (bytes) photos.set(id, bytes);
      else missing += 1;
    });
  }
  return { photos, missing };
}
