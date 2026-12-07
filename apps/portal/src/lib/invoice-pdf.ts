import "server-only";
import type { InvoiceDocument, JobReportDocument, PdfLogo, StatementDocument } from "@ace/core";
import { InvoicePdf, StatementPdf } from "@ace/ui/invoice-pdf";
import { JobReportPdf } from "@ace/ui/job-report-pdf";
import { renderToBuffer } from "@react-pdf/renderer";
import { logoForPdf } from "@/lib/logo";

/**
 * Renders with the company logo when there is one, and if that fails, once more without it: a PDF must never
 * fail because of a bad logo (a logo that cannot be read is already null here). Only fixed words are logged,
 * never the error or the picture. A failure without a logo is thrown.
 */
async function withLogoFallback(
  render: (logo: PdfLogo | null) => Promise<Buffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const logo = await logoForPdf();
  if (logo) {
    try {
      return new Uint8Array(await render(logo));
    } catch {
      console.error("The company logo could not be drawn, so the PDF was made without it.");
    }
  }
  return new Uint8Array(await render(null));
}

// Called as functions (not createElement) so the element is typed as the Document renderToBuffer expects;
// the layouts stay hook-free.

/** The invoice PDF. Pass the client's view of the document (see clientInvoiceDoc). */
export function renderInvoicePdf(doc: InvoiceDocument): Promise<Uint8Array<ArrayBuffer>> {
  return withLogoFallback((logo) => renderToBuffer(InvoicePdf({ doc, logo })));
}

export function renderStatementPdf(doc: StatementDocument): Promise<Uint8Array<ArrayBuffer>> {
  return withLogoFallback((logo) => renderToBuffer(StatementPdf({ doc, logo })));
}

/** The job report PDF with the small photos given; `omitted` counts the report's photos left out. */
export function renderJobReportPdf(
  doc: JobReportDocument,
  photos: ReadonlyMap<string, Uint8Array>,
  omitted: number,
): Promise<Uint8Array<ArrayBuffer>> {
  return withLogoFallback((logo) => renderToBuffer(JobReportPdf({ doc, logo, photos, omitted })));
}
