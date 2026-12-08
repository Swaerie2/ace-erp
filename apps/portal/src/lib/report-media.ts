import "server-only";
import { getAdminBaseUrl, getPortalDb, getReportMediaSecret } from "@ace/core";
import {
  checkPortalReportPhoto,
  checkReportPhotoViaLink,
  fetchPhotosInBatches,
  REPORT_PDF_FETCHES,
  fetchReportMedia,
  fetchReportMediaBytes,
  type PortalScope,
  type ReportMediaResult,
  type ReportMediaSize,
} from "@ace/core/portal";

// Job report photos for the private report link and the signed-in proof of service pages. The bytes come
// from the staff app (the portal never holds the storage key), asked for with the shared secret. Only fixed
// words are ever logged: never the secret, the link code, the job or photo id, the staff app's address or
// the error.

/** The staff app's address and the secret, or null when they are not set (logged with fixed words). */
function staffApp(): { baseUrl: string; secret: string } | null {
  try {
    return { baseUrl: getAdminBaseUrl(), secret: getReportMediaSecret() };
  } catch {
    console.error("The staff app address or the report photo secret is not set.");
    return null;
  }
}

/**
 * Fetches one photo the caller has already allowed. 502 when the staff app could not give it. A refusal
 * after the portal's own check passed means the photo went in the meantime or the two apps do not share the
 * same secret: worth a fixed line either way.
 */
async function fetchAllowedPhoto(
  photoId: string,
  size: ReportMediaSize,
): Promise<ReportMediaResult> {
  const app = staffApp();
  if (!app) return { ok: false, status: 502 };
  // The portal's check matched the id in any case; the staff app is asked with the stored (lowercase) form.
  const result = await fetchReportMedia({ ...app, photoId: photoId.toLowerCase(), size, fetch });
  if (!result.ok) {
    console.error(
      result.status === 404
        ? "The staff app refused a report photo the portal allows."
        : "A report photo could not be fetched from the staff app.",
    );
  }
  return result;
}

/**
 * One photo for the private report page. The link and the photo are checked first (a stored before or after
 * photo of the link's own completed job): refused is 404 and nothing is fetched.
 */
export async function reportPhotoViaLink(
  token: string,
  photoId: string,
  size: ReportMediaSize,
): Promise<ReportMediaResult> {
  if (!(await checkReportPhotoViaLink(getPortalDb(), token, photoId))) {
    return { ok: false, status: 404 };
  }
  return fetchAllowedPhoto(photoId, size);
}

/**
 * One photo for a signed-in proof-of-service report. The scope and the photo are checked first (a stored
 * before or after photo of an in-scope finished job): refused is 404 and nothing is fetched.
 */
export async function reportPhotoForProof(
  scope: PortalScope,
  visitId: string,
  photoId: string,
  size: ReportMediaSize,
): Promise<ReportMediaResult> {
  if (!(await checkPortalReportPhoto(getPortalDb(), scope, visitId, photoId))) {
    return { ok: false, status: 404 };
  }
  return fetchAllowedPhoto(photoId, size);
}

/**
 * The small pictures for the report PDF, of photos in a report the caller has already allowed (a live
 * private link, or a signed-in person's in-scope job), fetched a few at a time. A photo that cannot be had is left out and counted in `missing`. `deadline` is
 * one overall signal shared by every fetch (REPORT_PDF_DEADLINE_MS): once it fires, the photos not yet
 * fetched count as missing too, and the PDF is drawn with the rest.
 */
export async function reportPdfPhotos(
  ids: Iterable<string>,
  deadline: AbortSignal,
): Promise<{ photos: Map<string, Uint8Array>; missing: number }> {
  const list = [...ids];
  if (list.length === 0) return { photos: new Map(), missing: 0 };
  const app = staffApp();
  if (!app) return { photos: new Map(), missing: list.length };
  const found = await fetchPhotosInBatches(
    list,
    (photoId, signal) =>
      fetchReportMediaBytes({
        ...app,
        photoId: photoId.toLowerCase(),
        size: "small",
        fetch,
        ...(signal ? { signal } : {}),
      }),
    REPORT_PDF_FETCHES,
    deadline,
  );
  if (found.missing > 0) {
    console.error("Some job report photos could not be fetched for the PDF.");
  }
  return found;
}
