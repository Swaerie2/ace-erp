import "server-only";
import {
  deliverJobReport,
  getDb,
  sendEmail,
  supabasePhotoStorage,
  type JobActor,
  type JobReportDeps,
  type JobReportRender,
} from "@ace/core";
import { JobReportPdf } from "@ace/ui/job-report-pdf";
import { renderToBuffer } from "@react-pdf/renderer";
import { after } from "next/server";
import { withLogoFallback } from "@/lib/invoice-pdf";
import { getPrivateLinkBase } from "@/lib/portal-url";

/**
 * Draws the job report PDF with the logo and the small photos core picked. A logo that cannot be drawn is
 * left out (the PDF is drawn again without it); any other failure is thrown, and core then marks the report
 * as not sent. Called as a function, like the invoice PDF, so the layout stays hook-free.
 */
export const renderJobReportPdf: JobReportRender = (doc, logo, photos, omitted) =>
  withLogoFallback(logo, (l) => renderToBuffer(JobReportPdf({ doc, logo: l, photos, omitted })));

/** What sending a job report needs in the staff app: the normal connection, never a transaction. */
export function jobReportDeps(): JobReportDeps {
  return {
    store: getDb(),
    send: (message) => sendEmail(message),
    storage: supabasePhotoStorage(),
    render: renderJobReportPdf,
    linkBase: getPrivateLinkBase(),
  };
}

/**
 * After a job's completion has been saved: emails its report once the response has gone, as the same job
 * actor that completed it. Never throws and never touches the completion: a failure is logged with fixed
 * words (never the error, which may hold an address) and the office sees "Report not sent" with Resend.
 * A hand-over that ends (midnight) between the two leaves the report not sent, for the office to send.
 */
export function deliverJobReportLater(who: JobActor, visitId: string): void {
  try {
    after(async () => {
      try {
        await deliverJobReport(jobReportDeps(), who, visitId);
      } catch {
        console.error("A job report could not be sent after a job was completed.");
      }
    });
  } catch {
    console.error("A job report could not be scheduled after a job was completed.");
  }
}
