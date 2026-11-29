import { getPortalDb, todaySA } from "@ace/core";
import { getPortalInvoice } from "@ace/core/portal";
import { InvoiceDocumentView } from "@ace/ui/invoice-document";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice } from "@/components/notices";
import { PdfLink } from "@/components/quote-outcome";
import { SignedInShell } from "@/components/signed-in-shell";
import { clientInvoiceDoc, dayLabel } from "@/lib/invoice-display";
import { logoSrc as readLogoSrc } from "@/lib/logo";
import { first } from "@/lib/search-params";
import { requireSession } from "@/lib/session";
import { reportPaymentAction } from "./actions";
import { ReportForm } from "./report-form";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Your invoice from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function PortalInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const session = await requireSession();
  const { id } = await params;
  const sp = await searchParams;
  // The scope is enforced inside the query: an invoice that is not the person's (or a malformed id) is null.
  const invoice = await getPortalInvoice(getPortalDb(), session.scope, id);
  if (!invoice) notFound();

  const doc = clientInvoiceDoc(invoice.doc);
  const pdfHref = `/invoices/${encodeURIComponent(id)}/pdf`;
  const logoSrc = await readLogoSrc();
  const justReported = first(sp.notice) === "reported";

  return (
    <SignedInShell>
      <Link
        href="/invoices"
        prefetch={false}
        className="inline-flex min-h-10 items-center text-sm font-semibold text-forest underline"
      >
        Back to your invoices
      </Link>
      <h1 className="sr-only">Your invoice</h1>
      {/* A waiting report comes first: canReport does not look at waiting reports. */}
      {invoice.reportWaiting ? (
        <Notice
          headingLevel={2}
          title={justReported ? "Thank you for telling us" : "Payment reported"}
          tone={justReported ? "good" : "info"}
        >
          <p>
            You told us on {dayLabel(invoice.reportWaiting.createdAt)} that you paid. We will
            confirm it once we see it in the bank.
          </p>
          <p>Date you paid: {dayLabel(invoice.reportWaiting.paidOn)}.</p>
        </Notice>
      ) : null}
      <InvoiceDocumentView doc={doc} logoSrc={logoSrc} />
      <p>
        <PdfLink href={pdfHref} />
      </p>
      {!invoice.reportWaiting && invoice.canReport ? (
        <ReportForm action={reportPaymentAction.bind(null, id)} today={todaySA()} />
      ) : null}
    </SignedInShell>
  );
}
