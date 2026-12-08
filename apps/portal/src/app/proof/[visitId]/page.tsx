import { getPortalDb } from "@ace/core";
import { getPortalReport } from "@ace/core/portal";
import { JobReportView } from "@ace/ui/job-report-document";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PdfLink } from "@/components/quote-outcome";
import { SignedInShell } from "@/components/signed-in-shell";
import { logoSrc as readLogoSrc } from "@/lib/logo";
import { requireSession } from "@/lib/session";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Your job report from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function ProofReportPage({
  params,
}: {
  params: Promise<{ visitId: string }>;
}) {
  const session = await requireSession();
  const { visitId } = await params;
  // The scope is enforced inside the query: a job that is not the person's, not finished, or a malformed id
  // is null, and every one of those is the same "not found".
  const report = await getPortalReport(getPortalDb(), session.scope, visitId);
  if (!report) notFound();

  const base = `/proof/${encodeURIComponent(visitId)}`;
  const photoSrc = (photoId: string, size: "small" | "full") =>
    `${base}/photo/${encodeURIComponent(photoId)}?size=${size}`;
  const logoSrc = await readLogoSrc();

  return (
    <SignedInShell>
      <Link
        href="/proof"
        prefetch={false}
        className="inline-flex min-h-10 items-center text-sm font-semibold text-forest underline"
      >
        Back to proof of service
      </Link>
      <h1 className="sr-only">Your job report</h1>
      <JobReportView doc={report.doc} photoSrc={photoSrc} logoSrc={logoSrc} />
      <p>
        <PdfLink href={`${base}/pdf`} />
      </p>
    </SignedInShell>
  );
}
