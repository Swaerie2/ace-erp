import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { fromDateString, todaySA } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { recordPayment } from "./payments";
import {
  countWaitingReports,
  dismissPaymentReport,
  getPaymentReport,
  listPaymentReports,
} from "./reports";
import { auditFor, crew, makeBillingCustomer, makeIssuedInvoice, manager } from "./test-helpers";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

/** Stage 5b writes reports from the portal; here they are made directly. */
async function report(tx: Tx, invoiceId: string) {
  const r = await tx.paymentReport.create({
    data: { invoiceId, paidOn: fromDateString("2026-11-20"), reference: "ZZ CLIENT REF 9" },
    select: { id: true },
  });
  return r.id;
}

describe.skipIf(!dbTestsEnabled)("waiting reports count", () => {
  it("counts only WAITING reports, for owner and manager, and refuses crew", async () => {
    await withRollback(async (tx) => {
      const before = await countWaitingReports(tx, manager);
      const c = await makeBillingCustomer(tx);
      const mk = () =>
        makeIssuedInvoice(tx, {
          customerId: c.customerId,
          dueDate: "2099-01-31",
          totalCents: 1000,
        });
      const [a, b, d, e] = [await mk(), await mk(), await mk(), await mk()];
      const waitingA = await report(tx, a);
      await report(tx, b);
      const confirmed = await report(tx, d);
      const dismissed = await report(tx, e);
      expect(await countWaitingReports(tx, manager)).toBe(before + 4);
      await tx.paymentReport.update({
        where: { id: confirmed },
        data: { status: "CONFIRMED", resolvedAt: new Date(), resolvedById: manager.id },
      });
      await tx.paymentReport.update({
        where: { id: dismissed },
        data: { status: "DISMISSED", resolvedAt: new Date(), resolvedById: manager.id },
      });
      expect(await countWaitingReports(tx, manager)).toBe(before + 2);
      expect(await countWaitingReports(tx, { id: manager.id, role: "OWNER" })).toBe(before + 2);
      await dismissPaymentReport(tx, manager, waitingA);
      expect(await countWaitingReports(tx, manager)).toBe(before + 1);
      await expect(countWaitingReports(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("reported payments", () => {
  it("are listed while waiting, and confirming records the payment in the same step", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx);
      const inv = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: "2099-01-31",
        totalCents: 50000,
      });
      const id = await report(tx, inv);
      await expect(listPaymentReports(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
      const waiting = await listPaymentReports(tx, manager);
      const row = waiting.find((r) => r.id === id);
      expect(row).toMatchObject({
        status: "WAITING",
        paidOn: "2026-11-20",
        reference: "ZZ CLIENT REF 9",
      });
      expect(row?.invoice.billTo.id).toBe(c.customerId);
      expect(await getPaymentReport(tx, manager, id)).toMatchObject({
        invoiceId: inv,
        billToCustomerId: c.customerId,
      });

      const payment = await recordPayment(tx, manager, {
        payerCustomerId: c.customerId,
        receivedOn: todaySA(),
        amountCents: 50000,
        reference: null,
        note: null,
        allocations: [{ invoiceId: inv, amountCents: 50000 }],
        reportId: id,
      });
      const after = await tx.paymentReport.findUniqueOrThrow({ where: { id } });
      expect(after.status).toBe("CONFIRMED");
      expect(after.resolvedById).toBe(manager.id);
      const audit = await auditFor(tx, "invoice", inv);
      expect(audit.map((l) => l.action).sort()).toEqual([
        "invoice.payment_allocated",
        "invoice.report_confirmed",
      ]);
      expect(audit.find((l) => l.action === "invoice.report_confirmed")?.after).toEqual({
        reportId: id,
        paymentId: payment.id,
      });
      expect(JSON.stringify(audit)).not.toContain("ZZ CLIENT REF 9");
      expect((await listPaymentReports(tx, manager)).some((r) => r.id === id)).toBe(false);
      expect(
        (await listPaymentReports(tx, manager, { status: "ALL" })).some((r) => r.id === id),
      ).toBe(true);

      await expect(
        recordPayment(tx, manager, {
          payerCustomerId: c.customerId,
          receivedOn: todaySA(),
          amountCents: 100,
          reference: null,
          note: null,
          allocations: [],
          reportId: id,
        }),
      ).rejects.toThrow("This report has already been dealt with.");
    });
  });

  it("dismisses a report once, and refuses a report on someone else's invoice", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx);
      const other = await makeBillingCustomer(tx);
      const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-01-31" });
      const id = await report(tx, inv);
      await expect(
        recordPayment(tx, manager, {
          payerCustomerId: other.customerId,
          receivedOn: todaySA(),
          amountCents: 100,
          reference: null,
          note: null,
          allocations: [],
          reportId: id,
        }),
      ).rejects.toThrow("That invoice is not billed to this payer.");
      await dismissPaymentReport(tx, manager, id);
      const row = await tx.paymentReport.findUniqueOrThrow({ where: { id } });
      expect(row.status).toBe("DISMISSED");
      expect(row.resolvedAt).toBeInstanceOf(Date);
      await expect(dismissPaymentReport(tx, manager, id)).rejects.toThrow(
        "This report has already been dealt with.",
      );
      const audit = await auditFor(tx, "invoice", inv);
      expect(audit).toEqual([
        { action: "invoice.report_dismissed", after: { reportId: id }, actorId: manager.id },
      ]);
    });
  });
});
