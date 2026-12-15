import type { PayslipDocument, SheetDocument } from "@ace/core";
import { renderToBuffer } from "@react-pdf/renderer";
import { describe, expect, it } from "vitest";
import { pageCount, pdfText, squeeze } from "./testing/pdf";
import { PayslipPdf, SheetPdf } from "./wages-pdf";

// Made-up data only. These render the real layouts to bytes, so a layout that throws fails here.

const business = {
  legalName: "ZZ Legal (Pty) Ltd",
  tradingName: "ACE Garden Services",
  registrationNumber: "2026/000000/07",
  phone: "000 000 0000",
  email: "info@example.com",
  website: "www.example.com",
  address: "1 ZZ Test Road, Testville, 0000",
};

function sheet(rowCount: number, over: Partial<SheetDocument> = {}): SheetDocument {
  return {
    business,
    periodLabel: "16 to 31 March 2099",
    payDateLabel: "31 Mar 2099",
    statusLabel: "Paid",
    draftNote: null,
    generatedDate: "2 Apr 2099",
    rows: Array.from({ length: rowCount }, (_, i) => ({
      key: String(i),
      name: `ZZ E2E Worker ${i + 1}`,
      jobTitle: "Garden worker",
      days: "8 full, 2 half",
      gross: "R3,150.00",
      uifEmployee: "R31.50",
      deductions: "R100.00",
      net: "R3,018.50",
    })),
    totals: {
      workers: String(rowCount),
      gross: "R3,150.00",
      uifEmployee: "R31.50",
      uifEmployer: "R31.50",
      deductions: "R100.00",
      net: "R3,018.50",
    },
    uifRateNote: "UIF: 1% is taken from the worker and 1% is added by the employer.",
    uifReference: "ZZ-E2E-REF",
    ...over,
  };
}

function payslip(over: Partial<PayslipDocument> = {}): PayslipDocument {
  return {
    business,
    workerName: "ZZ E2E Anna",
    jobTitle: "Garden worker",
    periodLabel: "16 to 31 March 2099",
    payDateLabel: "31 Mar 2099",
    paidOnLabel: "31 Mar 2099",
    earnings: [
      { key: "d1", description: "Full days", detail: "8 x R350.00", amount: "R2,800.00" },
      {
        key: "d2",
        description: "Half days",
        detail: "2 x R175.00 (half of R350.00)",
        amount: "R350.00",
      },
      { key: "a1", description: "Bonus", detail: "Good work", amount: "R200.00" },
    ],
    grossLabel: "R3,350.00",
    deductions: [
      { key: "uif", description: "UIF", detail: "1% of gross pay", amount: "R33.50" },
      { key: "a2", description: "Cash advance", detail: "Taxi money", amount: "R50.00" },
    ],
    totalDeductionsLabel: "R83.50",
    netLabel: "R3,266.50",
    employerUif: { rateNote: "1% of gross pay, paid by the employer", amount: "R33.50" },
    uifReference: "ZZ-E2E-REF",
    ...over,
  };
}

describe("SheetPdf", () => {
  it("draws the period, each worker and the totals", async () => {
    const buffer = await renderToBuffer(SheetPdf({ doc: sheet(3) }));
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    const text = pdfText(buffer);
    for (const part of [
      "Pay sheet",
      "16 to 31 March 2099",
      "ZZ E2E Worker 1",
      "ZZ E2E Worker 3",
      "R3,018.50",
      "Employer UIF",
      "ZZ-E2E-REF",
      "Total (3 workers)",
    ]) {
      expect(text, part).toContain(squeeze(part));
    }
  });

  it("says one worker, not one workers, on a one-worker sheet", async () => {
    const buffer = await renderToBuffer(SheetPdf({ doc: sheet(1) }));
    const text = pdfText(buffer);
    expect(text).toContain(squeeze("Total (1 worker)"));
    expect(text).not.toContain(squeeze("1 workers"));
  });

  it("flows a long sheet over several pages", async () => {
    const buffer = await renderToBuffer(SheetPdf({ doc: sheet(70) }));
    expect(pageCount(buffer)).toBeGreaterThan(1);
    expect(pdfText(buffer)).toContain(squeeze("ZZ E2E Worker 70"));
  });

  it("shows the draft warning", async () => {
    const buffer = await renderToBuffer(
      SheetPdf({
        doc: sheet(1, {
          statusLabel: "Draft",
          draftNote: "Draft: the figures change until the sheet is approved.",
        }),
      }),
    );
    expect(pdfText(buffer)).toContain(
      squeeze("Draft: the figures change until the sheet is approved."),
    );
  });

  it("draws in Poppins and Inter with a numbered contact footer", async () => {
    const buffer = await renderToBuffer(SheetPdf({ doc: sheet(2) }));
    const raw = buffer.toString("latin1");
    expect(raw).toMatch(/\+Poppins-Bold/);
    expect(raw).toMatch(/\+Inter-Regular/);
    expect(raw).not.toMatch(/\/BaseFont \/Helvetica/);
    expect(pdfText(buffer)).toMatch(/Page1of\d+/);
  });
});

describe("PayslipPdf", () => {
  it("draws the worker, the earnings, the deductions, the net pay and the employer's UIF", async () => {
    const buffer = await renderToBuffer(PayslipPdf({ doc: payslip() }));
    const text = pdfText(buffer);
    for (const part of [
      "Payslip",
      "ZZ E2E Anna",
      "Garden worker",
      "ZZ Legal (Pty) Ltd",
      "1 ZZ Test Road, Testville, 0000",
      "Full days",
      "8 x R350.00",
      "Bonus",
      "Cash advance",
      "R3,350.00",
      "R83.50",
      "Net pay",
      "R3,266.50",
      "ZZ-E2E-REF",
    ]) {
      expect(text, part).toContain(squeeze(part));
    }
  });

  it("renders without a UIF reference or an address", async () => {
    const buffer = await renderToBuffer(
      PayslipPdf({
        doc: payslip({ uifReference: null, business: { ...business, address: null } }),
      }),
    );
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(pdfText(buffer)).not.toContain(squeeze("UIF reference"));
  });

  it("stays on one page for an ordinary payslip", async () => {
    const buffer = await renderToBuffer(PayslipPdf({ doc: payslip() }));
    expect(pageCount(buffer)).toBe(1);
  });
});
