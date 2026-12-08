import "server-only";
import { getAdminBaseUrl, getPortalDb, getReportMediaSecret } from "@ace/core";
import {
  checkReportPhotoViaLink,
  fetchPhotosInBatches,
  REPORT_PDF_FETCHES,
  fetchReportMedia,
  fetchReportMediaBytes,
  type ReportMediaResult,
  type ReportMediaSize,
} from "@ace/core/portal";

// Job report photos for the private report link. The bytes come from the staff app (the portal never holds
// the storage key), asked for with the shared secret. Only fixed words are ever logged: never the secret,
// the link code, the photo id, the staff app's address or the error.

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
 * One photo for the private report page, as the staff app sends it. The link and the photo are checked
 * first (a stored before or after photo of the link's own completed job): refused is 404 and nothing is
 * fetched. 502 when the staff app could not give it.
 */
export async function reportPhotoViaLink(
  token: string,
  photoId: string,
  size: ReportMediaSize,
): Promise<ReportMediaResult> {
  if (!(await checkReportPhotoViaLink(getPortalDb(), token, photoId))) {
    return { ok: false, status: 404 };
  }
  const app = staffApp();
  if (!app) return { ok: false, status: 502 };
  // The portal's check matched the id in any case; the staff app is asked with the stored (lowercase) form.
  const result = await fetchReportMedia({ ...app, photoId: photoId.toLowerCase(), size, fetch });
  if (!result.ok) {
    // After the portal's own check passed, a refusal means the photo went in the meantime or the two apps
    // do not share the same secret: worth a fixed line either way.
    console.error(
      result.status === 404
        ? "The staff app refused a report photo the link allows."
        : "A report photo could not be fetched from the staff app.",
    );
  }
  return result;
}

/**
 * The small pictures for the report PDF, of photos in a report read through a live link (getReportViaLink),
 * fetched a few at a time. A photo that cannot be had is left out and counted in `missing`. `deadline` is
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
