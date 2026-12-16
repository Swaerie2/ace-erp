import { describe, expect, it } from "vitest";
import {
  buildPayslipDocument,
  buildSheetDocument,
  payslipPdfFilename,
  sheetPdfFilename,
  type WagesBusiness,
} from "./documents";
import { computePay } from "./math";
import type { SheetLine, SheetView } from "./sheet";

const business: WagesBusiness = {
  legalName: "ZZ Legal (Pty) Ltd",
  tradingName: "ACE Garden Services",
  registrationNumber: "2026/000000/07",
  phone: "000 000 0000",
  email: "info@example.com",
  website: "www.example.com",
  address: "1 ZZ Test Road, Testville, 0000",
};

const pay = computePay({
  days: [
    { date: "2099-03-16", part: "FULL" },
    { date: "2099-03-17", part: "FULL" },
    { date: "2099-03-18", part: "FULL" },
    { date: "2099-03-19", part: "HALF" },
  ],
  rates: [
    { effectiveFrom: "2099-01-01", dayRateCents: 30000 },
    { effectiveFrom: "2099-03-18", dayRateCents: 35000 },
  ],
  adjustments: [
    { kind: "BONUS", amountCents: 20000 },
    { kind: "ADVANCE", amountCents: 5000 },
  ],
  uifEmployeeBps: 100,
  uifEmployerBps: 100,
});

const line: SheetLine = {
  memberId: "11111111-1111-4111-8111-111111111111",
  workerName: "ZZ E2E Anna",
  jobTitle: "Garden worker",
  ...pay,
  noCheckOutDays: 0,
  noLocationDays: 0,
  adjustments: [
    {
      id: "a1",
      memberId: "11111111-1111-4111-8111-111111111111",
      kind: "BONUS",
      amountCents: 20000,
      note: "Good work",
    },
    {
      id: "a2",
      memberId: "11111111-1111-4111-8111-111111111111",
      kind: "ADVANCE",
      amountCents: 5000,
      note: "Taxi money",
    },
  ],
  problems: [],
};

const view: SheetView = {
  id: "22222222-2222-4222-8222-222222222222",
  periodStart: "2099-03-16",
  periodEnd: "2099-03-31",
  payDate: "2099-03-31",
  label: "16 to 31 March 2099",
  status: "PAID",
  approvedAt: new Date("2099-03-31T10:00:00Z"),
  paidOn: "2099-03-31",
  uifEmployeeBps: 100,
  uifEmployerBps: 100,
  uifReference: "ZZ-E2E-REF",
  lines: [line],
  totals: {
    workers: 1,
    fullDays: pay.fullDays,
    halfDays: pay.halfDays,
    grossCents: pay.grossCents,
    uifEmployeeCents: pay.uifEmployeeCents,
    uifEmployerCents: pay.uifEmployerCents,
    deductionsCents: pay.deductionsCents,
    netCents: pay.netCents,
  },
  approveBlock: null,
};

const NOW = new Date("2099-04-02T05:00:00Z");

describe("buildSheetDocument", () => {
  it("labels every figure and the totals", () => {
    const doc = buildSheetDocument(view, business, NOW);
    expect(doc.periodLabel).toBe("16 to 31 March 2099");
    expect(doc.statusLabel).toBe("Paid");
    expect(doc.draftNote).toBeNull();
    expect(doc.rows).toHaveLength(1);
    expect(doc.rows[0]).toMatchObject({
      name: "ZZ E2E Anna",
      jobTitle: "Garden worker",
      days: "3 full, 1 half",
      gross: "R1,325.00",
      uifEmployee: "R13.25",
      deductions: "R50.00",
      net: "R1,261.75",
    });
    expect(doc.totals).toEqual({
      workers: "1",
      gross: "R1,325.00",
      uifEmployee: "R13.25",
      uifEmployer: "R13.25",
      deductions: "R50.00",
      net: "R1,261.75",
    });
    expect(doc.uifRateNote).toBe(
      "UIF: 1% is taken from the worker and 1% is added by the employer.",
    );
    expect(doc.uifReference).toBe("ZZ-E2E-REF");
  });

  it("warns on a draft", () => {
    const doc = buildSheetDocument({ ...view, status: "DRAFT", paidOn: null }, business, NOW);
    expect(doc.statusLabel).toBe("Draft");
    expect(doc.draftNote).toBe("Draft: the figures change until the sheet is approved.");
  });
});

describe("buildPayslipDocument", () => {
  it("groups days by rate and lists each extra line", () => {
    const doc = buildPayslipDocument(view, line, business);
    expect(doc.workerName).toBe("ZZ E2E Anna");
    expect(doc.jobTitle).toBe("Garden worker");
    expect(doc.periodLabel).toBe("16 to 31 March 2099");
    expect(doc.earnings.map((e) => [e.description, e.detail, e.amount])).toEqual([
      ["Full days", "2 x R300.00", "R600.00"],
      ["Full days", "1 x R350.00", "R350.00"],
      ["Half days", "1 x R175.00 (half of R350.00)", "R175.00"],
      ["Bonus", "Good work", "R200.00"],
    ]);
    expect(doc.grossLabel).toBe("R1,325.00");
    expect(doc.deductions.map((d) => [d.description, d.detail, d.amount])).toEqual([
      ["UIF", "1% of gross pay", "R13.25"],
      ["Cash advance", "Taxi money", "R50.00"],
    ]);
    expect(doc.totalDeductionsLabel).toBe("R63.25");
    expect(doc.netLabel).toBe("R1,261.75");
    expect(doc.employerUif).toEqual({
      rateNote: "1% of gross pay, paid by the employer",
      amount: "R13.25",
    });
    expect(doc.uifReference).toBe("ZZ-E2E-REF");
    expect(doc.business.legalName).toBe("ZZ Legal (Pty) Ltd");
  });

  it("adds up: gross less deductions is the net pay", () => {
    expect(line.grossCents - pay.uifEmployeeCents - pay.deductionsCents).toBe(line.netCents);
  });

  it("uses no em dash anywhere", () => {
    const text = JSON.stringify([
      buildPayslipDocument(view, line, business),
      buildSheetDocument(view, business, NOW),
    ]);
    expect(text).not.toContain("—");
  });
});

describe("file names", () => {
  it("names the sheet by its first day and the payslip by the pay date and a safe worker name", () => {
    expect(sheetPdfFilename("2099-03-16")).toBe("wages-2099-03-16.pdf");
    expect(payslipPdfFilename("2099-03-31", "ZZ E2E Anna")).toBe(
      "payslip-2099-03-31-zz-e2e-anna.pdf",
    );
    expect(payslipPdfFilename("2099-03-31", "  Zoë O'Neil / Jr  ")).toBe(
      "payslip-2099-03-31-zoe-o-neil-jr.pdf",
    );
    expect(payslipPdfFilename("2099-03-31", "Joël Dlamini")).toBe(
      "payslip-2099-03-31-joel-dlamini.pdf",
    );
    expect(payslipPdfFilename("2099-03-31", "Renée")).toBe("payslip-2099-03-31-renee.pdf");
    expect(payslipPdfFilename("2099-03-31", "Søren")).toBe("payslip-2099-03-31-soren.pdf");
    expect(payslipPdfFilename("2099-03-31", "Łukasz Đorđe")).toBe(
      "payslip-2099-03-31-lukasz-dorde.pdf",
    );
    expect(payslipPdfFilename("2099-03-31", "???")).toBe("payslip-2099-03-31-worker.pdf");
  });
});
