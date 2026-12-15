import "server-only";
import type { PdfLogo, CommissionStatementDocument } from "@ace/core";
import { CommissionStatementPdf } from "@ace/ui/commission-pdf";
import { renderToBuffer } from "@react-pdf/renderer";
import { withLogoFallback } from "@/lib/invoice-pdf";

// Called as a function (not createElement) so the element is typed as the Document renderToBuffer expects;
// the layout must stay hook-free.
export async function renderCommissionStatementPdf(
  doc: CommissionStatementDocument,
  logo?: PdfLogo | null,
): Promise<Uint8Array<ArrayBuffer>> {
  return withLogoFallback(logo, (l) => renderToBuffer(CommissionStatementPdf({ doc, logo: l })));
}
