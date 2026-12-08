import { checkRateLimit, getPortalDb, selectPdfPhotos } from "@ace/core";
import { getReportViaLink, REPORT_PDF_DEADLINE_MS } from "@ace/core/portal";
import { renderJobReportPdf } from "@/lib/invoice-pdf";
import { reportPdfPhotos } from "@/lib/report-media";
import { getVisitor } from "@/lib/visitor";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const notFound = () => new Response("Not found", { status: 404, headers: NO_STORE });

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const visitor = await getVisitor();
  // Link previews, crawlers and clients with no browser string get no report data from any route.
  // Checked before the rate limit so they do not use up allowance.
  if (visitor.isBot) return notFound();
  const db = getPortalDb();
  // A route can answer with a real 429 (a page cannot).
  if (!(await checkRateLimit(db, "view", visitor.ipHash)).allowed) {
    return new Response("Too many requests. Please try again in a few minutes.", {
      status: 429,
      headers: { ...NO_STORE, "Retry-After": "600" },
    });
  }
  // Every way a link can fail (wrong, unknown, revoked, expired, not completed, archived, anonymised) is the
  // same 404.
  const report = await getReportViaLink(db, token);
  if (!report) return notFound();
  // The same small photos the emailed PDF carries. A photo the staff app cannot give is left out and
  // counted, so the PDF says more photos are in the online report; it never fails the whole PDF. All the
  // fetches share one deadline: when it is up, the photos still missing are left out the same way.
  const chosen = report.doc.mediaRemoved
    ? { include: new Set<string>(), omitted: 0 }
    : selectPdfPhotos(report.doc.groups, report.photoSizes);
  const { photos, missing } = await reportPdfPhotos(
    chosen.include,
    AbortSignal.timeout(REPORT_PDF_DEADLINE_MS),
  );
  const bytes = await renderJobReportPdf(report.doc, photos, chosen.omitted + missing);
  return new Response(bytes, {
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      // pdfName comes from core's JOB_REPORT_PDF_NAME (letters, digits and dashes only).
      "Content-Disposition": `inline; filename="${report.pdfName}"`,
    },
  });
}
