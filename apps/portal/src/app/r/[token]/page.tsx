import { checkRateLimit, getPortalDb } from "@ace/core";
import { getReportViaLink, recordReportLinkView } from "@ace/core/portal";
import { JobReportView } from "@ace/ui/job-report-document";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BarePage, PageShell, TooManyRequests } from "@/components/notices";
import { PdfLink } from "@/components/quote-outcome";
import { logoSrc as readLogoSrc } from "@/lib/logo";
import { getVisitor } from "@/lib/visitor";

// Titles and descriptions never hold customer details or the link code.
export const metadata: Metadata = {
  title: "Your job report from ACE Garden Services",
  description: "A private job report from ACE Garden Services.",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function ReportLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const visitor = await getVisitor();
  // Link previews, crawlers and clients with no browser string: no report data is read and no view is recorded.
  if (visitor.isBot) return <BarePage kind="job report" />;

  const db = getPortalDb();
  // A page cannot answer with HTTP 429, so over the limit the visitor sees a plain notice instead.
  if (!(await checkRateLimit(db, "view", visitor.ipHash)).allowed) return <TooManyRequests />;

  const report = await getReportViaLink(db, token);
  // The same page for wrong, unknown, revoked, expired, not completed, archived and anonymised.
  if (!report) notFound();
  // Best effort: a failed view note never stops the client reading the report. Fixed words only.
  try {
    await recordReportLinkView(db, token);
  } catch {
    console.error("A job report link view could not be recorded.");
  }

  // Photos and the PDF stay under this private link's own address, so the link code goes nowhere else.
  const base = `/r/${encodeURIComponent(token)}`;
  const photoSrc = (photoId: string, size: "small" | "full") =>
    `${base}/photo/${encodeURIComponent(photoId)}?size=${size}`;
  const logoSrc = await readLogoSrc();

  return (
    <PageShell>
      <h1 className="sr-only">Your job report</h1>
      <JobReportView doc={report.doc} photoSrc={photoSrc} logoSrc={logoSrc} />
      <p>
        <PdfLink href={`${base}/pdf`} />
      </p>
    </PageShell>
  );
}
