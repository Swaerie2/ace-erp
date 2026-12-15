import { getDb, loadPayslipDocument } from "@ace/core";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { logoForPdf } from "@/lib/invoice-pdf";
import { renderPayslipPdf } from "@/lib/wages-pdf";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ sheetId: string; memberId: string }> },
) {
  const staff = await requireStaff(["OWNER"]); // every route starts with this
  const { sheetId, memberId } = await params;
  if (!z.uuid().safeParse(sheetId).success || !z.uuid().safeParse(memberId).success) {
    return new Response("Not found", { status: 404 });
  }
  const actor = await toActor(staff);
  const loaded = await loadPayslipDocument(getDb(), actor, sheetId, memberId);
  if (!loaded) return new Response("Not found", { status: 404 });
  const bytes = await renderPayslipPdf(loaded.doc, await logoForPdf(actor));
  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${loaded.filename}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
