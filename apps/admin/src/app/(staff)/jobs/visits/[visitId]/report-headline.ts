import type { JobReportState } from "@ace/core";

/**
 * The first line of the office job page's Report email section. `formatTime` writes the send time (the page
 * passes formatDateTimeSA), so this stays a plain function that can be tested on its own.
 */
export function reportHeadline(
  state: Pick<JobReportState, "reportStatus" | "reportSentAt" | "recipients">,
  formatTime: (at: Date) => string,
): string {
  if (state.reportStatus === "SENT") {
    return state.reportSentAt ? `Sent ${formatTime(state.reportSentAt)}.` : "Sent.";
  }
  if (state.reportStatus === "NO_RECIPIENTS") {
    // Someone has been ticked since: say why it was not sent, not that nobody is ticked now.
    return state.recipients > 0
      ? "Report not sent. No one was ticked when the job was completed."
      : "No one is ticked to receive job reports.";
  }
  return "Report not sent.";
}
