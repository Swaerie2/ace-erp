import { checkRateLimit, getPortalDb, selectPdfPhotos } from "@ace/core";
import { REPORT_PDF_DEADLINE_MS, getPortalReport, needsWelcome } from "@ace/core/portal";
import { renderJobReportPdf } from "@/lib/invoice-pdf";
import { reportPdfPhotos } from "@/lib/report-media";
import { getSession } from "@/lib/session";
import { getVisitor } from "@/lib/visitor";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const notFound = () => new Response("Not found", { status: 404, headers: NO_STORE });

export async function GET(_request: Request, { params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  const visitor = await getVisitor();
  // Link previews, crawlers and clients with no browser string get nothing, and use up no allowance.
  if (visitor.isBot) return notFound();
  const db = getPortalDb();
  // A route can answer with a real 429 (a page cannot).
  if (!(await checkRateLimit(db, "view", visitor.ipHash)).allowed) {
    return new Response("Too many requests. Please try again in a few minutes.", {
      status: 429,
      headers: { ...NO_STORE, "Retry-After": "600" },
    });
  }
  // A route cannot redirect to a page: not signed in, or not yet welcomed, is the same 404.
  const session = await getSession();
  if (!session || needsWelcome(session.scope)) return notFound();
  // Out of scope, not finished, unknown or malformed: the same 404.
  const report = await getPortalReport(db, session.scope, visitId);
  if (!report) return notFound();
  // The same small photos the emailed PDF carries; see /r/[token]/pdf for the rules.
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
