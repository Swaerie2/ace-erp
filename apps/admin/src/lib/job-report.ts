import "server-only";
import {
  deliverJobReport,
  DomainError,
  getDb,
  getJobReportState,
  inTx,
  JOB_REPORT_PDF_NAME,
  loadJobReport,
  readPhoto,
  selectPdfPhotos,
  sendEmail,
  supabasePhotoStorage,
  type JobActor,
  type PhotoStorage,
  type JobReportDeps,
  type JobReportRender,
} from "@ace/core";
import { JobReportPdf } from "@ace/ui/job-report-pdf";
import { renderToBuffer } from "@react-pdf/renderer";
import { after } from "next/server";
import { logoForPdf, withLogoFallback } from "@/lib/invoice-pdf";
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
    runTx: inTx,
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

/** How many photo files the office PDF reads at once. */
const PDF_PHOTO_READS = 6;

/** The photo storage did not answer while the office PDF was being made. Carries no detail. */
export class PhotoStorageUnavailable extends Error {
  constructor() {
    super("The photo storage did not answer.");
    this.name = "PhotoStorageUnavailable";
  }
}

/**
 * The office's "Download PDF" for a completed job: the same PDF the email carries (logo, and the small photos
 * that fit), read as the staff member asking. Null when the job is unknown or not completed. A photo removed
 * or refused in the meantime is left out and counted; a storage that does not answer throws
 * PhotoStorageUnavailable, for the route to answer 500.
 */
export async function officeJobReportPdf(
  who: Extract<JobActor, { kind: "staff" }>,
  visitId: string,
): Promise<{ bytes: Uint8Array; filename: string } | null> {
  const db = getDb();
  let date: string;
  try {
    const state = await getJobReportState(db, who.actor, visitId);
    if (state.visitStatus !== "COMPLETED") return null;
    date = state.date;
  } catch (error) {
    if (error instanceof DomainError) return null;
    throw error;
  }
  const loaded = await loadJobReport(db, who.actor, visitId);
  if (!loaded) return null;
  const chosen = selectPdfPhotos(loaded.doc.groups, loaded.photoSizes);
  let storage: PhotoStorage;
  try {
    storage = supabasePhotoStorage();
  } catch {
    throw new PhotoStorageUnavailable();
  }
  const ids = [...chosen.include];
  const photos = new Map<string, Uint8Array>();
  let missing = 0;
  for (let start = 0; start < ids.length; start += PDF_PHOTO_READS) {
    const batch = ids.slice(start, start + PDF_PHOTO_READS);
    const found = await Promise.all(
      batch.map(async (id) => {
        try {
          return await readPhoto(db, storage, who, id, "small");
        } catch (error) {
          if (error instanceof DomainError) return null;
          throw new PhotoStorageUnavailable();
        }
      }),
    );
    batch.forEach((id, i) => {
      const bytes = found[i];
      if (bytes) photos.set(id, bytes);
      else missing += 1;
    });
  }
  const logo = await logoForPdf(who.actor);
  const bytes = await renderJobReportPdf(loaded.doc, logo, photos, chosen.omitted + missing);
  return { bytes, filename: JOB_REPORT_PDF_NAME(date) };
}
