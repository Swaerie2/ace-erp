import { describe, expect, it } from "vitest";
import { buildCommissionStatementDocument, commissionPdfFilename } from "./documents";
import type { CommissionStatementItem, CommissionStatementView } from "./statement";
import type { WagesBusiness } from "../wages/documents";

const business: WagesBusiness = {
  legalName: "ZZ Legal (Pty) Ltd",
  tradingName: "ACE Garden Services",
  registrationNumber: "2026/000000/07",
  phone: "000 000 0000",
  email: "info@example.com",
  website: "www.example.com",
  address: "1 ZZ Test Road, Testville, 0000",
};

const item = (over: Partial<CommissionStatementItem> = {}): CommissionStatementItem => ({
  key: "k1",
  allocationId: "11111111-1111-4111-8111-111111111111",
  reversesLineId: null,
  rule: "ONCE_OFF",
  ruleWord: "Once-off invoice",
  customerId: "22222222-2222-4222-8222-222222222222",
  customerName: "ZZ E2E Customer",
  invoiceId: "33333333-3333-4333-8333-333333333333",
  invoiceReference: "INV-2099-0001",
  receivedOn: "2099-03-05",
  allocatedCents: 100000,
  baseCents: 95238,
  rateBps: 1000,
  commissionCents: 9524,
  isClawback: false,
  ...over,
});

const view = (over: Partial<CommissionStatementView> = {}): CommissionStatementView => ({
  id: "44444444-4444-4444-8444-444444444444",
  staffUserId: "55555555-5555-4555-8555-555555555555",
  staffName: "ZZ E2E Manager",
  month: "2099-03-01",
  monthLabel: "March 2099",
  end: "2099-03-31",
  payDate: "2099-04-15",
  status: "APPROVED",
  approvedAt: "2099-04-02T08:00:00.000Z",
  paidOn: null,
  enabled: true,
  items: [item()],
  totalCents: 9524,
  ...over,
});

const NOW = new Date("2099-04-02T10:00:00Z");

describe("buildCommissionStatementDocument", () => {
  it("words the rows and the total", () => {
    const doc = buildCommissionStatementDocument(view(), business, NOW);
    expect(doc.earnerName).toBe("ZZ E2E Manager");
    expect(doc.monthLabel).toBe("March 2099");
    expect(doc.statusLabel).toBe("Approved");
    expect(doc.draftNote).toBeNull();
    expect(doc.rows).toHaveLength(1);
    expect(doc.rows[0]).toMatchObject({
      customer: "ZZ E2E Customer",
      invoice: "INV-2099-0001",
      what: "Once-off invoice",
      paid: "R1,000.00",
      counted: "R952.38",
      rate: "10%",
      commission: "R95.24",
      isClawback: false,
    });
    expect(doc.totalCaption).toBe("Total commission");
    expect(doc.totalLabel).toBe("R95.24");
  });

  it("shows the draft warning and the paid date", () => {
    expect(
      buildCommissionStatementDocument(view({ status: "DRAFT" }), business, NOW).draftNote,
    ).toBe("Draft: the figures change until the statement is approved.");
    const paid = buildCommissionStatementDocument(
      view({ status: "PAID", paidOn: "2099-04-15" }),
      business,
      NOW,
    );
    expect(paid.statusLabel).toMatch(/^Paid on /);
  });

  it("shows money taken back with a minus sign and an owed-back total", () => {
    const back = item({
      key: "k2",
      allocationId: null,
      reversesLineId: "66666666-6666-4666-8666-666666666666",
      rule: "CLAWBACK",
      ruleWord: "Payment taken back",
      allocatedCents: -40000,
      baseCents: -40000,
      commissionCents: -4000,
      isClawback: true,
    });
    const doc = buildCommissionStatementDocument(
      view({ items: [back], totalCents: -4000 }),
      business,
      NOW,
    );
    expect(doc.rows[0]).toMatchObject({
      paid: "-R400.00",
      commission: "-R40.00",
      isClawback: true,
    });
    expect(doc.totalCaption).toBe("Owed back to ACE");
    expect(doc.totalLabel).toBe("R40.00");
  });

  it("holds no dash characters", () => {
    const text = JSON.stringify(buildCommissionStatementDocument(view(), business, NOW));
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("commissionPdfFilename", () => {
  it("names the month and the person, in plain letters", () => {
    expect(commissionPdfFilename("2099-03-01", "ZZ E2E Manager")).toBe(
      "commission-2099-03-zz-e2e-manager.pdf",
    );
    expect(commissionPdfFilename("2099-03-01", "Søren Łukasz")).toBe(
      "commission-2099-03-soren-lukasz.pdf",
    );
    expect(commissionPdfFilename("2099-03-01", "???")).toBe("commission-2099-03-manager.pdf");
  });
});
