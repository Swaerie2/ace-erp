import { checkRateLimit, getPortalDb } from "@ace/core";
import { getInvoiceViaLink, recordInvoiceLinkView } from "@ace/core/portal";
import { InvoiceDocumentView } from "@ace/ui/invoice-document";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BarePage, PageShell, TooManyRequests } from "@/components/notices";
import { PdfLink } from "@/components/quote-outcome";
import { clientInvoiceDoc } from "@/lib/invoice-display";
import { logoSrc as readLogoSrc } from "@/lib/logo";
import { getVisitor } from "@/lib/visitor";

// Titles and descriptions never hold customer details or the link code.
export const metadata: Metadata = {
  title: "Your invoice from ACE Garden Services",
  description: "A private invoice from ACE Garden Services.",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function InvoiceLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const visitor = await getVisitor();
  // Link previews, crawlers and clients with no browser string: no invoice data is read and no view is recorded.
  if (visitor.isBot) return <BarePage kind="invoice" />;

  const db = getPortalDb();
  // A page cannot answer with HTTP 429, so over the limit the visitor sees a plain notice instead.
  if (!(await checkRateLimit(db, "view", visitor.ipHash)).allowed) return <TooManyRequests />;

  const invoice = await getInvoiceViaLink(db, token);
  // The same page for wrong, unknown, revoked, expired, anonymised and draft: null says nothing more.
  if (!invoice) notFound();
  // Best effort: a failed view note never stops the client reading the invoice. Fixed words only.
  try {
    await recordInvoiceLinkView(db, token);
  } catch {
    console.error("An invoice link view could not be recorded.");
  }

  const pdfHref = `/i/${encodeURIComponent(token)}/pdf`;
  const logoSrc = await readLogoSrc();

  return (
    <PageShell>
      <h1 className="sr-only">Your invoice</h1>
      <InvoiceDocumentView doc={clientInvoiceDoc(invoice.doc)} logoSrc={logoSrc} />
      <p>
        <PdfLink href={pdfHref} />
      </p>
      <section className="rounded-2xl bg-forest/5 p-5 ring-1 ring-forest/15 sm:p-6">
        <p className="text-charcoal">To tell us you have paid or to see your statement, sign in.</p>
        <Link
          href="/sign-in"
          prefetch={false}
          className="mt-3 inline-flex min-h-11 items-center rounded-full bg-forest px-6 py-2.5 font-display text-sm font-semibold text-cream hover:bg-forest-deep"
        >
          Sign in
        </Link>
      </section>
    </PageShell>
  );
}
