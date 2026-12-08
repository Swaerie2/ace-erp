import { checkRateLimit, getPortalDb } from "@ace/core";
import { needsWelcome, reportMediaSize } from "@ace/core/portal";
import { reportPhotoForProof } from "@/lib/report-media";
import { getSession } from "@/lib/session";
import { getVisitor } from "@/lib/visitor";

export const dynamic = "force-dynamic";

// One photo of a signed-in job report: `?size=small` or `?size=full`. The session, scope and photo are
// checked here; the bytes come from the staff app. Every refusal is the same 404; a staff app that fails or
// does not answer in time is 502.

const NO_STORE = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

const WORDS = {
  notFound: "Not found",
  unavailable: "The photo could not be loaded. Please try again in a few minutes.",
  tooMany: "Too many requests. Please try again in a few minutes.",
} as const;

const text = (body: string, status: number, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8", ...extra },
  });

type Params = { params: Promise<{ visitId: string; photoId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { visitId, photoId } = await params;
  const visitor = await getVisitor();
  // Link previews, crawlers and clients with no browser string get nothing. Checked before the rate limit.
  if (visitor.isBot) return text(WORDS.notFound, 404);
  // A report of a large complex shows many small photos, so photos have their own, larger allowance.
  if (!(await checkRateLimit(getPortalDb(), "media", visitor.ipHash)).allowed) {
    return text(WORDS.tooMany, 429, { "Retry-After": "600" });
  }
  const size = reportMediaSize(new URL(request.url).searchParams.get("size"));
  if (size === null) return text(WORDS.notFound, 404);
  const session = await getSession();
  if (!session || needsWelcome(session.scope)) return text(WORDS.notFound, 404);

  const result = await reportPhotoForProof(session.scope, visitId, photoId, size);
  if (!result.ok) {
    return result.status === 404 ? text(WORDS.notFound, 404) : text(WORDS.unavailable, 502);
  }
  return new Response(result.body, { headers: { ...NO_STORE, "Content-Type": "image/jpeg" } });
}
