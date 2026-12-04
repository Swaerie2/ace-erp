import { describe, expect, it } from "vitest";
import * as enums from "../generated/prisma/enums";
import {
  NOT_DONE_REASONS,
  NOT_DONE_REASON_LABELS,
  PHOTO_PHASES,
  PHOTO_PHASE_LABELS,
  PHOTO_STATES,
  PHOTO_STATE_LABELS,
  REPORT_SEND_STATUSES,
  REPORT_SEND_STATUS_LABELS,
  ROUND_FREQUENCIES,
  ROUND_FREQUENCY_LABELS,
  SIGN_OFF_KINDS,
  SIGN_OFF_KIND_LABELS,
  SITE_NO_SIGN_REASONS,
  SITE_NO_SIGN_REASON_LABELS,
  VISIT_SOURCES,
  VISIT_SOURCE_LABELS,
  VISIT_STATUSES,
  VISIT_STATUS_LABELS,
} from "./labels";

const SETS: [string, Record<string, string>, readonly string[], Record<string, string>][] = [
  ["RoundFrequency", enums.RoundFrequency, ROUND_FREQUENCIES, ROUND_FREQUENCY_LABELS],
  ["VisitStatus", enums.VisitStatus, VISIT_STATUSES, VISIT_STATUS_LABELS],
  ["VisitSource", enums.VisitSource, VISIT_SOURCES, VISIT_SOURCE_LABELS],
  ["PhotoPhase", enums.PhotoPhase, PHOTO_PHASES, PHOTO_PHASE_LABELS],
  ["PhotoState", enums.PhotoState, PHOTO_STATES, PHOTO_STATE_LABELS],
  ["SignOffKind", enums.SignOffKind, SIGN_OFF_KINDS, SIGN_OFF_KIND_LABELS],
  ["SiteNoSignReason", enums.SiteNoSignReason, SITE_NO_SIGN_REASONS, SITE_NO_SIGN_REASON_LABELS],
  ["NotDoneReason", enums.NotDoneReason, NOT_DONE_REASONS, NOT_DONE_REASON_LABELS],
  ["ReportSendStatus", enums.ReportSendStatus, REPORT_SEND_STATUSES, REPORT_SEND_STATUS_LABELS],
];

describe("job labels", () => {
  it.each(SETS)("%s: every database value has a plain label", (_name, dbEnum, values, labels) => {
    const expected = Object.values(dbEnum);
    expect([...values]).toEqual(expected);
    expect(Object.keys(labels).sort()).toEqual([...expected].sort());
    for (const label of Object.values(labels)) {
      expect(label.trim()).not.toBe("");
      expect(label).not.toMatch(/[_–—]/);
    }
  });

  it("uses the agreed words", () => {
    expect(ROUND_FREQUENCY_LABELS).toEqual({
      WEEKLY: "Weekly",
      FORTNIGHTLY: "Every 2 weeks",
      MONTHLY: "Monthly",
      QUARTERLY: "Every 3 months",
      HALF_YEARLY: "Every 6 months",
      YEARLY: "Yearly",
    });
    expect(VISIT_STATUS_LABELS).toEqual({
      PLANNED: "Planned",
      IN_PROGRESS: "In progress",
      COMPLETED: "Completed",
      MISSED: "Missed",
      SKIPPED: "Skipped",
      CANCELLED: "Cancelled",
    });
    expect(NOT_DONE_REASON_LABELS.LOCKED_GATE).toBe("Locked gate");
    expect(SITE_NO_SIGN_REASON_LABELS).toEqual({
      NOBODY: "Nobody on site",
      DECLINED: "Declined to sign",
    });
    expect(REPORT_SEND_STATUS_LABELS).toEqual({
      NOT_SENT: "Report not sent yet",
      SENT: "Report sent",
      FAILED: "Report not sent",
      NO_RECIPIENTS: "No one is ticked to receive job reports",
    });
  });
});
