import { MANAGEMENT } from "@ace/core";
import { z } from "zod";
import { requireStaff } from "@/lib/auth";
import { staffJobActor } from "@/lib/job-actor";
import { officeJobReportPdf, PhotoStorageUnavailable } from "@/lib/job-report";

// "Download PDF" on the office job page: the report PDF of a completed job, as the email carries it.

const PRIVATE = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { ...PRIVATE, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function GET(_request: Request, { params }: { params: Promise<{ visitId: string }> }) {
  const staff = await requireStaff(MANAGEMENT); // every route starts with this
  const { visitId } = await params;
  if (!z.uuid().safeParse(visitId).success) return text("Not found", 404);
  const who = await staffJobActor(staff);
  let pdf: Awaited<ReturnType<typeof officeJobReportPdf>>;
  try {
    pdf = await officeJobReportPdf(who, visitId.toLowerCase());
  } catch (error) {
    if (!(error instanceof PhotoStorageUnavailable)) throw error;
    console.error("A job report PDF could not read its photos from storage.");
    return text(error.message, 500);
  }
  if (!pdf) return text("Not found", 404);
  return new Response(new Uint8Array(pdf.bytes), {
    headers: {
      ...PRIVATE,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${pdf.filename}"`,
    },
  });
}
