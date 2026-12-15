import { exportInvoicesCsv } from "@ace/core";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { downloadExport } from "@/lib/export-download";

/** The invoices file for the accountant, as a CSV download. */
export async function GET(request: Request) {
  const staff = await requireStaff(["OWNER"]); // every route starts with this
  return downloadExport(request, await toActor(staff), exportInvoicesCsv);
}
