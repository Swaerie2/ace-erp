import { getDb, loadCommissionStatementDocument } from "@ace/core";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { renderCommissionStatementPdf } from "@/lib/commission-pdf";
import { logoForPdf } from "@/lib/invoice-pdf";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ statementId: string }> },
) {
  const staff = await requireStaff(["OWNER"]); // every route starts with this
  const { statementId } = await params;
  if (!z.uuid().safeParse(statementId).success) return new Response("Not found", { status: 404 });
  const actor = await toActor(staff);
  const loaded = await loadCommissionStatementDocument(getDb(), actor, statementId);
  if (!loaded) return new Response("Not found", { status: 404 });
  const bytes = await renderCommissionStatementPdf(loaded.doc, await logoForPdf(actor));
  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${loaded.filename}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
