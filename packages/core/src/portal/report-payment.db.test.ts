import { describe, expect, it } from "vitest";
import { SPECIAL_CHARACTERS } from "../invoices/schemas";
import { auditFor, makeIssuedInvoice, makePayment, tag } from "../invoices/test-helpers";
import { addDays, fromDateString, toDateString, todaySA } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { listPortalInvoices } from "./invoices";
import { REPORT_PAYMENT_MESSAGES, isWaitingReportDuplicate, reportPayment } from "./report-payment";
import { addPortalContact, asPortal, makeClient, scopeOf } from "./test-helpers";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

// No quotes are issued in this file: invoices and payments are written directly (Module 5a helpers), and
// reportPayment always runs as the ace_portal role, so a column or right the role lacks fails loudly.

const M = REPORT_PAYMENT_MESSAGES;
const REF = "ZZ-CLIENT-BANKREF-77";
const future = () => addDays(todaySA(), 20);
const ok = (reference = REF) => ({ paidOn: todaySA(), reference });

async function setAlertEmail(tx: Tx, alertEmail: string) {
  await tx.invoiceSettings.update({
    where: { id: "singleton" },
    data: { alertEmail },
    select: { id: true },
  });
}

function reportsOf(tx: Tx, invoiceId: string) {
  return tx.paymentReport.findMany({
    where: { invoiceId },
    select: {
      invoiceId: true,
      reportedByContactId: true,
      paidOn: true,
      reference: true,
      status: true,
      resolvedAt: true,
      resolvedById: true,
    },
  });
}

/**
 * The same transaction, except that the "is a report already waiting?" read finds nothing: what the second of
 * two taps at once sees when the first tap's report is not committed yet. Only the database's partial unique
 * index can then stop the second report.
 */
function blindToWaitingReports(tx: Tx): Tx {
  const bind = (target: object, prop: PropertyKey) => {
    const value: unknown = Reflect.get(target, prop);
    return typeof value === "function"
      ? (value as (...a: unknown[]) => unknown).bind(target)
      : value;
  };
  return new Proxy(tx, {
    get(target, prop) {
      if (prop !== "paymentReport") return bind(target, prop);
      return new Proxy(target.paymentReport, {
        get(delegate, p) {
          if (p === "findFirst" || p === "findMany")
            return async () => (p === "findFirst" ? null : []);
          return bind(delegate, p);
        },
      });
    },
  });
}

describe.skipIf(!dbTestsEnabled)("reportPayment, run as ace_portal", () => {
  it("records a waiting report with the right columns, a fixed-words audit line, and hands back the alert address", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
        totalCents: 50000,
      });
      await setAlertEmail(tx, "  zz.alerts@example.com  ");

      const result = await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        return reportPayment(tx, scope, invoiceId, { paidOn: todaySA(), reference: REF });
      });
      expect(result).toEqual({ outcome: "REPORTED", alertTo: "zz.alerts@example.com" });

      const rows = await reportsOf(tx, invoiceId);
      expect(rows).toEqual([
        {
          invoiceId,
          reportedByContactId: c.contactId,
          paidOn: fromDateString(todaySA()),
          reference: REF,
          status: "WAITING",
          resolvedAt: null,
          resolvedById: null,
        },
      ]);

      const audit = await tx.auditLog.findMany({
        where: { entityType: "invoice", entityId: invoiceId },
        select: {
          actorType: true,
          actorId: true,
          action: true,
          after: true,
          ip: true,
          userAgent: true,
        },
      });
      expect(audit).toEqual([
        {
          actorType: "CUSTOMER",
          actorId: c.customerId,
          action: "invoice.payment_reported",
          after: { invoiceId },
          ip: null,
          userAgent: null,
        },
      ]);
      const text = JSON.stringify(audit);
      expect(text).not.toContain(REF);
      expect(text).not.toContain(c.email);
      expect(text).not.toContain("zz.alerts");

      // The portal list now shows the report as waiting.
      const list = await asPortal(tx, async () =>
        listPortalInvoices(tx, await scopeOf(tx, c.email)),
      );
      expect(list.groups.flatMap((g) => g.invoices).find((i) => i.id === invoiceId)).toMatchObject({
        reportWaiting: true,
      });
    });
  });

  it("gives no alert address when none is set", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
      });
      await setAlertEmail(tx, "");
      const result = await asPortal(tx, async () =>
        reportPayment(tx, await scopeOf(tx, c.email), invoiceId, ok()),
      );
      expect(result).toEqual({ outcome: "REPORTED", alertTo: null });
    });
  });

  it("lets the agency (the paying party) report on a complex's invoice, and refuses the complex's trustee", async () => {
    await withRollback(async (tx) => {
      const agency = await makeClient(tx);
      const complex = await makeClient(tx, { managedById: agency.customerId });
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: complex.customerId,
        billToCustomerId: agency.customerId,
        dueDate: future(),
      });
      await asPortal(tx, async () => {
        const trustee = await reportPayment(tx, await scopeOf(tx, complex.email), invoiceId, ok());
        expect(trustee).toEqual({ outcome: "REFUSED", message: M.notPayer });
        const byAgency = await reportPayment(tx, await scopeOf(tx, agency.email), invoiceId, ok());
        expect(byAgency.outcome).toBe("REPORTED");
      });
      const rows = await reportsOf(tx, invoiceId);
      expect(rows.map((r) => r.reportedByContactId)).toEqual([agency.contactId]);
      const audit = await auditFor(tx, "invoice", invoiceId);
      expect(audit).toEqual([
        { action: "invoice.payment_reported", after: { invoiceId }, actorId: agency.customerId },
      ]);
    });
  });

  it("refuses a paid invoice and a cancelled (void) one", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const paid = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
        totalCents: 30000,
      });
      await makePayment(tx, {
        payerCustomerId: c.customerId,
        amountCents: 30000,
        receivedOn: todaySA(),
        allocations: [{ invoiceId: paid, amountCents: 30000 }],
      });
      // Paid only by a payment that was later voided: still owed, so a report is allowed.
      const voidedPayment = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
        totalCents: 20000,
      });
      await makePayment(tx, {
        payerCustomerId: c.customerId,
        amountCents: 20000,
        receivedOn: todaySA(),
        voided: true,
        allocations: [{ invoiceId: voidedPayment, amountCents: 20000 }],
      });
      const voided = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: future() });
      await tx.invoice.update({
        where: { id: voided },
        data: { status: "VOID", voidedAt: new Date(), voidReason: "ZZ void" },
        select: { id: true },
      });
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        expect(await reportPayment(tx, scope, paid, ok())).toEqual({
          outcome: "REFUSED",
          message: "This invoice is already paid.",
        });
        expect(await reportPayment(tx, scope, voided, ok())).toEqual({
          outcome: "REFUSED",
          message: M.cancelled,
        });
        expect((await reportPayment(tx, scope, voidedPayment, ok())).outcome).toBe("REPORTED");
      });
      expect(await reportsOf(tx, paid)).toEqual([]);
      expect(await reportsOf(tx, voided)).toEqual([]);
    });
  });

  it("refuses a second report while one is waiting, and allows a new one once staff dismissed it", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
      });
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        expect((await reportPayment(tx, scope, invoiceId, ok())).outcome).toBe("REPORTED");
        expect(await reportPayment(tx, scope, invoiceId, ok("ZZ-SECOND"))).toEqual({
          outcome: "REFUSED",
          message:
            "You have already told us you paid this invoice. We will confirm it once we see it in the bank.",
        });
      });
      await tx.paymentReport.updateMany({
        where: { invoiceId },
        data: { status: "DISMISSED", resolvedAt: new Date() },
      });
      await asPortal(tx, async () => {
        const again = await reportPayment(
          tx,
          await scopeOf(tx, c.email),
          invoiceId,
          ok("ZZ-THIRD"),
        );
        expect(again.outcome).toBe("REPORTED");
      });
      expect((await reportsOf(tx, invoiceId)).map((r) => r.status).sort()).toEqual([
        "DISMISSED",
        "WAITING",
      ]);
    });
  });

  it("maps the database's one-waiting-report rule (two taps at once) to the same refusal", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
      });
      // The first tap's report, written directly.
      await tx.paymentReport.create({
        data: {
          invoiceId,
          reportedByContactId: c.contactId,
          paidOn: fromDateString(todaySA()),
          reference: "ZZ-FIRST-TAP",
        },
        select: { id: true },
      });
      const scope = await asPortal(tx, () => scopeOf(tx, c.email));
      await tx.$executeRawUnsafe(`SET LOCAL ROLE "ace_portal"`);
      // The second tap does not see the first report, so only the unique index refuses it. Postgres has then
      // aborted the transaction, so nothing else runs in this test.
      const result = await reportPayment(blindToWaitingReports(tx), scope, invoiceId, ok());
      expect(result).toEqual({ outcome: "REFUSED", message: M.alreadyWaiting });
    });
  });

  it("recognises the real one-waiting error and not another unique error on the same table", async () => {
    const insertTwice = (sameId: boolean) =>
      withRollback(async (tx) => {
        const c = await makeClient(tx);
        const invoiceId = await makeIssuedInvoice(tx, {
          customerId: c.customerId,
          dueDate: future(),
        });
        const row = await tx.paymentReport.create({
          data: { invoiceId, paidOn: fromDateString(todaySA()), reference: "ZZ-1" },
          select: { id: true },
        });
        // Same id (the primary key) on a dismissed report, or a second waiting report.
        return tx.paymentReport
          .create({
            data: sameId
              ? {
                  id: row.id,
                  invoiceId,
                  paidOn: fromDateString(todaySA()),
                  status: "DISMISSED",
                  resolvedAt: new Date(),
                }
              : { invoiceId, paidOn: fromDateString(todaySA()), reference: "ZZ-2" },
            select: { id: true },
          })
          .then(
            () => null,
            (error: unknown) => error,
          );
      });
    const waiting = await insertTwice(false);
    expect((waiting as { code?: unknown } | null)?.code).toBe("P2002");
    expect(isWaitingReportDuplicate(waiting)).toBe(true);
    const primaryKey = await insertTwice(true);
    expect((primaryKey as { code?: unknown } | null)?.code).toBe("P2002");
    expect(isWaitingReportDuplicate(primaryKey)).toBe(false);
  });

  it("refuses a date in the future or before the invoice was issued", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const issuedOn = addDays(todaySA(), -10);
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
        issuedOn,
      });
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        expect(
          await reportPayment(tx, scope, invoiceId, {
            paidOn: addDays(todaySA(), 1),
            reference: REF,
          }),
        ).toEqual({ outcome: "REFUSED", message: "The date cannot be in the future." });
        expect(
          await reportPayment(tx, scope, invoiceId, {
            paidOn: addDays(issuedOn, -1),
            reference: REF,
          }),
        ).toEqual({ outcome: "REFUSED", message: M.beforeIssue });
        // "Today" is South African: just after midnight in Johannesburg is still the previous UTC day.
        const justAfterMidnightSA = new Date(`${todaySA()}T00:30:00+02:00`);
        expect(
          await reportPayment(
            tx,
            scope,
            invoiceId,
            { paidOn: todaySA(), reference: REF },
            { now: justAfterMidnightSA },
          ),
        ).toMatchObject({ outcome: "REPORTED" });
      });
      expect((await reportsOf(tx, invoiceId)).map((r) => toDateString(r.paidOn))).toEqual([
        todaySA(),
      ]);
    });
  });

  it("allows the issue date itself", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const issuedOn = addDays(todaySA(), -3);
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
        issuedOn,
      });
      const result = await asPortal(tx, async () =>
        reportPayment(tx, await scopeOf(tx, c.email), invoiceId, {
          paidOn: issuedOn,
          reference: REF,
        }),
      );
      expect(result.outcome).toBe("REPORTED");
    });
  });

  it("refuses an out-of-scope, unknown or malformed invoice id with the not-found words", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const stranger = await makeClient(tx);
      const theirs = await makeIssuedInvoice(tx, {
        customerId: stranger.customerId,
        dueDate: future(),
      });
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        const notFound = { outcome: "REFUSED", message: "That invoice could not be found." };
        expect(await reportPayment(tx, scope, theirs, ok())).toEqual(notFound);
        expect(
          await reportPayment(tx, scope, "00000000-0000-4000-8000-000000000000", ok()),
        ).toEqual(notFound);
        expect(await reportPayment(tx, scope, "not-a-uuid", ok())).toEqual(notFound);
      });
      expect(await reportsOf(tx, theirs)).toEqual([]);
    });
  });

  it("refuses the id of a DRAFT invoice with the not-found words (the database hides drafts)", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const draft = await tx.invoice.create({
        data: {
          customerId: c.customerId,
          billToCustomerId: c.customerId,
          kind: "ONCE_OFF",
          lines: {
            create: [{ sortOrder: 1, kind: "ONCE_OFF", description: "ZZ draft", amountCents: 100 }],
          },
        },
        select: { id: true },
      });
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        expect(await reportPayment(tx, scope, draft.id, ok())).toEqual({
          outcome: "REFUSED",
          message: "That invoice could not be found.",
        });
      });
      expect(await reportsOf(tx, draft.id)).toEqual([]);
    });
  });

  it("refuses a reference with control or invisible characters, or one that is too long", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
      });
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        for (const reference of ["ZZ\u0000REF", "ZZ\nREF", "ZZ\u202EREF", "ZZ\u200BREF"]) {
          expect(await reportPayment(tx, scope, invoiceId, ok(reference)), reference).toEqual({
            outcome: "REFUSED",
            message: SPECIAL_CHARACTERS,
          });
        }
        expect((await reportPayment(tx, scope, invoiceId, ok("x".repeat(61)))).outcome).toBe(
          "REFUSED",
        );
        expect((await reportPayment(tx, scope, invoiceId, ok("   "))).outcome).toBe("REFUSED");
      });
      expect(await reportsOf(tx, invoiceId)).toEqual([]);
    });
  });

  it("allows 10 tries per person in the window and refuses the 11th, counting refused tries too", async () => {
    await withRollback(async (tx) => {
      const c = await makeClient(tx);
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: future(),
      });
      const now = new Date();
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        const tomorrow = { paidOn: addDays(todaySA(now), 1), reference: REF };
        for (let n = 0; n < 10; n += 1) {
          expect((await reportPayment(tx, scope, invoiceId, tomorrow, { now })).outcome).toBe(
            "REFUSED",
          );
        }
        expect(await reportPayment(tx, scope, invoiceId, ok(), { now })).toEqual({
          outcome: "REFUSED",
          message: M.tooMany,
        });
      });
      expect(await reportsOf(tx, invoiceId)).toEqual([]);
      expect(await auditFor(tx, "invoice", invoiceId)).toEqual([]);
    });
  });

  it("after a complex moves agency: the old agency may report on what it pays, the new agency may not", async () => {
    await withRollback(async (tx) => {
      const a = await makeClient(tx);
      const d = await makeClient(tx);
      const complex = await makeClient(tx, { managedById: a.customerId });
      const paidByA = await makeIssuedInvoice(tx, {
        customerId: complex.customerId,
        billToCustomerId: a.customerId,
        dueDate: future(),
      });
      await tx.customer.update({
        where: { id: complex.customerId },
        data: { managedById: d.customerId },
        select: { id: true },
      });
      await asPortal(tx, async () => {
        expect(await reportPayment(tx, await scopeOf(tx, d.email), paidByA, ok())).toEqual({
          outcome: "REFUSED",
          message: "That invoice could not be found.",
        });
        expect((await reportPayment(tx, await scopeOf(tx, a.email), paidByA, ok())).outcome).toBe(
          "REPORTED",
        );
      });
      expect((await reportsOf(tx, paidByA)).map((r) => r.reportedByContactId)).toEqual([
        a.contactId,
      ]);
    });
  });

  it("re-checks the person's scope under the lock: anonymised or access removed since the scope was read", async () => {
    await withRollback(async (tx) => {
      const gone = await makeClient(tx);
      const goneInvoice = await makeIssuedInvoice(tx, {
        customerId: gone.customerId,
        dueDate: future(),
      });
      const removed = await makeClient(tx);
      const removedInvoice = await makeIssuedInvoice(tx, {
        customerId: removed.customerId,
        dueDate: future(),
      });
      const staleGone = await asPortal(tx, () => scopeOf(tx, gone.email));
      const staleRemoved = await asPortal(tx, () => scopeOf(tx, removed.email));

      await tx.customer.update({
        where: { id: gone.customerId },
        data: { anonymisedAt: new Date() },
        select: { id: true },
      });
      await tx.contact.update({
        where: { id: removed.contactId },
        data: { portalAccess: false },
        select: { id: true },
      });

      await asPortal(tx, async () => {
        const notFound = { outcome: "REFUSED", message: "That invoice could not be found." };
        expect(await reportPayment(tx, staleGone, goneInvoice, ok())).toEqual(notFound);
        expect(await reportPayment(tx, staleRemoved, removedInvoice, ok())).toEqual(notFound);
      });
      expect(await reportsOf(tx, goneInvoice)).toEqual([]);
      expect(await reportsOf(tx, removedInvoice)).toEqual([]);
    });
  });

  it("uses the person's own contact at the paying customer when the email has contacts at two customers", async () => {
    await withRollback(async (tx) => {
      const first = await makeClient(tx);
      const both = `${tag()}.both@example.com`;
      const atFirst = await addPortalContact(tx, first.customerId, { email: both });
      const second = await makeClient(tx);
      const atSecond = await addPortalContact(tx, second.customerId, { email: both });
      const invoiceId = await makeIssuedInvoice(tx, {
        customerId: second.customerId,
        dueDate: future(),
      });
      await asPortal(tx, async () => {
        expect((await reportPayment(tx, await scopeOf(tx, both), invoiceId, ok())).outcome).toBe(
          "REPORTED",
        );
      });
      const rows = await reportsOf(tx, invoiceId);
      expect(rows.map((r) => r.reportedByContactId)).toEqual([atSecond.contactId]);
      expect(rows.map((r) => r.reportedByContactId)).not.toContain(atFirst.contactId);
    });
  });
});
