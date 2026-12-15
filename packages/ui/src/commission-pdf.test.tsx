import type { CommissionStatementDocument } from "@ace/core";
import { renderToBuffer } from "@react-pdf/renderer";
import { describe, expect, it } from "vitest";
import { CommissionStatementPdf } from "./commission-pdf";
import { pageCount, pdfText, squeeze } from "./testing/pdf";

// Made-up data only. These render the real layout to bytes, so a layout that throws fails here.

const business = {
  legalName: "ZZ Legal (Pty) Ltd",
  tradingName: "ACE Garden Services",
  registrationNumber: "2026/000000/07",
  phone: "000 000 0000",
  email: "info@example.com",
  website: "www.example.com",
  address: "1 ZZ Test Road, Testville, 0000",
};

function statement(
  rowCount: number,
  over: Partial<CommissionStatementDocument> = {},
): CommissionStatementDocument {
  return {
    business,
    earnerName: "ZZ E2E Manager",
    monthLabel: "March 2099",
    payDateLabel: "15 Apr 2099",
    statusLabel: "Approved",
    draftNote: null,
    generatedDate: "2 Apr 2099",
    rows: Array.from({ length: rowCount }, (_, i) => ({
      key: String(i),
      date: "5 Mar 2099",
      customer: `ZZ E2E Customer ${i + 1}`,
      invoice: `INV-2099-${String(i + 1).padStart(4, "0")}`,
      what: "Once-off invoice",
      paid: "R1,000.00",
      counted: "R1,000.00",
      rate: "10%",
      commission: "R100.00",
      isClawback: false,
    })),
    totalCaption: "Total commission",
    totalLabel: `R${rowCount * 100}.00`,
    basisNote: "Commission is worked out on money ACE has received. Late fees are left out.",
    ...over,
  };
}

describe("CommissionStatementPdf", () => {
  it("draws the person, the month, each payment and the total", async () => {
    const buffer = await renderToBuffer(CommissionStatementPdf({ doc: statement(3) }));
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    const text = pdfText(buffer);
    for (const part of [
      "Commission statement",
      "March 2099",
      "ZZ E2E Manager",
      "ZZ Legal (Pty) Ltd",
      "ZZ E2E Customer 1",
      "ZZ E2E Customer 3",
      "INV-2099-0003",
      "Total commission",
      "R300.00",
      "Late fees are left out",
    ]) {
      expect(text, part).toContain(squeeze(part));
    }
  });

  it("says when nothing was counted", async () => {
    const buffer = await renderToBuffer(
      CommissionStatementPdf({ doc: statement(0, { totalLabel: "R0.00" }) }),
    );
    expect(pdfText(buffer)).toContain(squeeze("No payments were counted this month."));
  });

  it("shows the draft warning and an owed-back total", async () => {
    const buffer = await renderToBuffer(
      CommissionStatementPdf({
        doc: statement(1, {
          statusLabel: "Draft",
          draftNote: "Draft: the figures change until the statement is approved.",
          totalCaption: "Owed back to ACE",
        }),
      }),
    );
    const text = pdfText(buffer);
    expect(text).toContain(squeeze("Draft: the figures change until the statement is approved."));
    expect(text).toContain(squeeze("Owed back to ACE"));
  });

  it("flows a long statement over several pages", async () => {
    const buffer = await renderToBuffer(CommissionStatementPdf({ doc: statement(70) }));
    expect(pageCount(buffer)).toBeGreaterThan(1);
    expect(pdfText(buffer)).toContain(squeeze("ZZ E2E Customer 70"));
  });

  it("draws in Poppins and Inter with a numbered contact footer", async () => {
    const buffer = await renderToBuffer(CommissionStatementPdf({ doc: statement(2) }));
    const raw = buffer.toString("latin1");
    expect(raw).toMatch(/\+Poppins-Bold/);
    expect(raw).toMatch(/\+Inter-Regular/);
    expect(pdfText(buffer)).toMatch(/Page1of\d+/);
  });

  it("renders without an address", async () => {
    const buffer = await renderToBuffer(
      CommissionStatementPdf({ doc: statement(1, { business: { ...business, address: null } }) }),
    );
    expect(buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
  });
});
