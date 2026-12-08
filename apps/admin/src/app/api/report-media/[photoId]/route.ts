import { getDb, readPhotoForReport, supabasePhotoStorage } from "@ace/core";
import { bearerSecret, mediaSize } from "@/lib/report-media-request";

// A photo file for the client's private report page, asked for by the portal (never by a browser). The
// shared secret in `Authorization: Bearer <secret>` is the authority and core checks it; the proxy lets this
// address through without a staff sign-in. `?size=small` or `?size=full` must be given (anything else is
// 400). A wrong or missing secret, an unknown photo and a photo that is not shown on a report all look the
// same: 404. Nothing about the request is ever logged.

type Params = { params: Promise<{ photoId: string }> };

const PRIVATE = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

const WORDS = {
  badSize: "Bad request",
  notFound: "Not found",
  storage: "The photo storage did not answer.",
} as const;

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function GET(request: Request, { params }: Params) {
  const { photoId } = await params;
  const size = mediaSize(new URL(request.url).searchParams.get("size"));
  if (size === null) return text(WORDS.badSize, 400);
  const secret = bearerSecret(request.headers.get("authorization"));

  let bytes: Uint8Array | null;
  try {
    bytes = await readPhotoForReport(getDb(), supabasePhotoStorage(), { secret, photoId, size });
  } catch {
    // Fixed words only: never the error, the photo id or the secret.
    console.error("A report photo could not be read from storage.");
    return text(WORDS.storage, 500);
  }
  if (!bytes) return text(WORDS.notFound, 404);
  return new Response(new Uint8Array(bytes), {
    headers: { ...PRIVATE, "Content-Type": "image/jpeg" },
  });
}
