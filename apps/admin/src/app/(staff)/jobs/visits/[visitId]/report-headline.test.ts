import { describe, expect, it } from "vitest";
import { reportHeadline } from "./report-headline";

const AT = new Date("2099-06-15T08:00:00.000Z");
const format = (at: Date) => `at ${at.toISOString()}`;

describe("reportHeadline", () => {
  it("says when it was sent, or just Sent when the time is missing", () => {
    expect(reportHeadline({ reportStatus: "SENT", reportSentAt: AT, recipients: 2 }, format)).toBe(
      `Sent at ${AT.toISOString()}.`,
    );
    expect(
      reportHeadline({ reportStatus: "SENT", reportSentAt: null, recipients: 2 }, format),
    ).toBe("Sent.");
  });

  it("tells nobody ticked now from nobody ticked at completion", () => {
    expect(
      reportHeadline({ reportStatus: "NO_RECIPIENTS", reportSentAt: null, recipients: 0 }, format),
    ).toBe("No one is ticked to receive job reports.");
    expect(
      reportHeadline({ reportStatus: "NO_RECIPIENTS", reportSentAt: null, recipients: 1 }, format),
    ).toBe("Report not sent. No one was ticked when the job was completed.");
  });

  it("says Report not sent otherwise", () => {
    for (const reportStatus of ["NOT_SENT", "FAILED"] as const) {
      expect(reportHeadline({ reportStatus, reportSentAt: null, recipients: 3 }, format)).toBe(
        "Report not sent.",
      );
    }
  });
});
