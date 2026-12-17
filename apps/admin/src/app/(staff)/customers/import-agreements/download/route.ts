import { buildAgreementSheet, getDb, listImportableProperties, todaySA } from "@ace/core";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";

export async function GET() {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const rows = await listImportableProperties(getDb(), actor);
  return new Response(buildAgreementSheet(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="ace-monthly-agreements-${todaySA()}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
