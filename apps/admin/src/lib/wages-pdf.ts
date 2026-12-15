import "server-only";
import type { PayslipDocument, PdfLogo, SheetDocument } from "@ace/core";
import { PayslipPdf, SheetPdf } from "@ace/ui/wages-pdf";
import { renderToBuffer } from "@react-pdf/renderer";
import { withLogoFallback } from "@/lib/invoice-pdf";

// Called as functions (not createElement) so the element is typed as the Document renderToBuffer expects;
// the layouts must stay hook-free.
export async function renderSheetPdf(
  doc: SheetDocument,
  logo?: PdfLogo | null,
): Promise<Uint8Array<ArrayBuffer>> {
  return withLogoFallback(logo, (l) => renderToBuffer(SheetPdf({ doc, logo: l })));
}

export async function renderPayslipPdf(
  doc: PayslipDocument,
  logo?: PdfLogo | null,
): Promise<Uint8Array<ArrayBuffer>> {
  return withLogoFallback(logo, (l) => renderToBuffer(PayslipPdf({ doc, logo: l })));
}
