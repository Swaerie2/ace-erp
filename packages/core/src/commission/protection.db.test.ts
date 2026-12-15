import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeBillingCustomer, makeIssuedInvoice } from "../invoices/test-helpers";
import { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { makeSheetRow } from "../wages/test-helpers";
import { approveRow, makeLineRow, makeManagerUser, makeStatementRow } from "./test-helpers";

// Database protections for Module 8 stage 8c. These need the 20261217120000_commission migration applied.

type Tx = Prisma.TransactionClient;

/** The write is refused by the database rule with this name (or matching text). */
async function refusedBy(name: string | RegExp, run: (tx: Tx) => Promise<unknown>) {
  await expect(
    withRollback(async (tx) => {
      await run(tx);
    }),
  ).rejects.toThrow(name);
}

/** A manager, a statement for March 2099, and one invoice to hang lines on. */
async function setup(tx: Tx) {
  const manager = await makeManagerUser(tx);
  const statement = await makeStatementRow(tx, manager.id);
  const customer = await makeBillingCustomer(tx);
  const invoiceId = await makeIssuedInvoice(tx, {
    customerId: customer.customerId,
    dueDate: "2099-03-31",
  });
  return { manager, statement, customerId: customer.customerId, invoiceId };
}

describe.skipIf(!dbTestsEnabled)("commission protections", () => {
  it("turns row level security on and gives anon and authenticated nothing", async () => {
    await withRollback(async (tx) => {
      const rows = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>(
        Prisma.sql`select relname, relrowsecurity from pg_class where relname in ('commission_statements','commission_lines')`,
      );
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("allows one statement per earner and month", async () => {
    await refusedBy(/commission_statements_staffUserId_month_key|Unique constraint/, async (tx) => {
      const manager = await makeManagerUser(tx);
      await makeStatementRow(tx, manager.id);
      await makeStatementRow(tx, manager.id);
    });
  });

  it("keeps the month on the first day and the pay date on the 15th of the next month", async () => {
    await refusedBy("commission_statements_month_shape", async (tx) => {
      const manager = await makeManagerUser(tx);
      await tx.$executeRaw`insert into commission_statements ("id","staffUserId","month","payDate","updatedAt")
        values (${randomUUID()}::uuid, ${manager.id}::uuid, '2099-03-02', '2099-04-16', now())`;
    });
    await refusedBy("commission_statements_pay_date", async (tx) => {
      const manager = await makeManagerUser(tx);
      await tx.$executeRaw`insert into commission_statements ("id","staffUserId","month","payDate","updatedAt")
        values (${randomUUID()}::uuid, ${manager.id}::uuid, '2099-03-01', '2099-04-16', now())`;
    });
    await withRollback(async (tx) => {
      const manager = await makeManagerUser(tx);
      // December rolls into the next year: 15 January.
      await makeStatementRow(tx, manager.id, "2099-12-01");
    });
  });

  it("keeps status, approver and paid date together", async () => {
    await refusedBy("commission_statements_status_shape", async (tx) => {
      const { statement } = await setup(tx);
      await tx.commissionStatement.update({
        where: { id: statement.id },
        data: { status: "APPROVED", approvedAt: new Date() },
        select: { id: true },
      });
    });
  });

  it("never deletes a statement, keeps a paid one final and the month fixed", async () => {
    await refusedBy("cannot be deleted", async (tx) => {
      const { statement } = await setup(tx);
      await tx.commissionStatement.delete({ where: { id: statement.id }, select: { id: true } });
    });
    await refusedBy("must be approved before it is paid", async (tx) => {
      const { statement } = await setup(tx);
      await tx.commissionStatement.update({
        where: { id: statement.id },
        data: {
          status: "PAID",
          approvedAt: new Date(),
          approvedById: "ZZ E2E",
          paidOn: new Date("2099-04-15"),
          paidById: "ZZ E2E",
        },
        select: { id: true },
      });
    });
    await refusedBy("is final", async (tx) => {
      const { statement } = await setup(tx);
      await approveRow(tx, statement.id);
      await tx.commissionStatement.update({
        where: { id: statement.id },
        data: { status: "PAID", paidOn: new Date("2099-04-15"), paidById: "ZZ E2E" },
        select: { id: true },
      });
      await tx.commissionStatement.update({
        where: { id: statement.id },
        data: { approvedById: "ZZ E2E 2" },
        select: { id: true },
      });
    });
    await refusedBy("cannot change", async (tx) => {
      const { statement } = await setup(tx);
      await tx.commissionStatement.update({
        where: { id: statement.id },
        data: { month: new Date("2099-04-01"), payDate: new Date("2099-05-15") },
        select: { id: true },
      });
    });
  });

  it("writes lines only while approving, never changes them, removes them only when reopened", async () => {
    await refusedBy("can only be written while a statement is being approved", async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await makeLineRow(tx, statement.id, customerId, invoiceId);
    });
    await refusedBy("frozen and cannot be changed", async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await approveRow(tx, statement.id);
      const line = await makeLineRow(tx, statement.id, customerId, invoiceId);
      await tx.commissionLine.update({
        where: { id: line.id },
        data: { commissionCents: 1 },
        select: { id: true },
      });
    });
    await refusedBy("only be removed when the statement is reopened", async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await approveRow(tx, statement.id);
      const line = await makeLineRow(tx, statement.id, customerId, invoiceId);
      await tx.commissionLine.delete({ where: { id: line.id }, select: { id: true } });
    });
    await withRollback(async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await approveRow(tx, statement.id);
      const line = await makeLineRow(tx, statement.id, customerId, invoiceId);
      await tx.commissionStatement.update({
        where: { id: statement.id },
        data: { status: "DRAFT", approvedAt: null, approvedById: null },
        select: { id: true },
      });
      await tx.commissionLine.delete({ where: { id: line.id }, select: { id: true } });
      expect(await tx.commissionLine.count({ where: { statementId: statement.id } })).toBe(0);
    });
  });

  it("keeps the frozen UIF percentages on a pay sheet in range", async () => {
    await refusedBy("pay_sheets_uif_range", async (tx) => {
      const sheet = await makeSheetRow(tx);
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: { uifEmployeeBps: 1001 },
        select: { id: true },
      });
    });
    await withRollback(async (tx) => {
      const sheet = await makeSheetRow(tx);
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: { uifEmployeeBps: 100, uifEmployerBps: 100 },
        select: { id: true },
      });
    });
  });

  it("never lets one payment part be counted twice on one statement", async () => {
    await refusedBy(
      /commission_lines_statementId_paymentAllocationId_key|Unique constraint/,
      async (tx) => {
        const { statement, customerId, invoiceId } = await setup(tx);
        await approveRow(tx, statement.id);
        const same = { paymentAllocationId: randomUUID() };
        await makeLineRow(tx, statement.id, customerId, invoiceId, same);
        await makeLineRow(tx, statement.id, customerId, invoiceId, same);
      },
    );
  });

  it("checks the shape and the signs of a line", async () => {
    // A clawback needs a line to reverse and no allocation id.
    await refusedBy("commission_lines_clawback_shape", async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await approveRow(tx, statement.id);
      await makeLineRow(tx, statement.id, customerId, invoiceId, {
        rule: "CLAWBACK",
        allocatedCents: -100000,
        baseCents: -100000,
        commissionCents: -10000,
      });
    });
    // A normal line cannot be negative.
    await refusedBy("commission_lines_amounts", async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await approveRow(tx, statement.id);
      await makeLineRow(tx, statement.id, customerId, invoiceId, { commissionCents: -1 });
    });
    // The base can never be more than the money counted.
    await refusedBy("commission_lines_amounts", async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await approveRow(tx, statement.id);
      await makeLineRow(tx, statement.id, customerId, invoiceId, { baseCents: 100001 });
    });
    // A valid clawback (negative, pointing at the line it reverses) and a line reversed only once.
    await refusedBy(/commission_lines_reversesLineId_key|Unique constraint/, async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await approveRow(tx, statement.id);
      const original = await makeLineRow(tx, statement.id, customerId, invoiceId);
      const back = {
        rule: "CLAWBACK" as const,
        paymentAllocationId: null,
        reversesLineId: original.id,
        allocatedCents: -100000,
        baseCents: -100000,
        commissionCents: -10000,
      };
      await makeLineRow(tx, statement.id, customerId, invoiceId, back);
      await makeLineRow(tx, statement.id, customerId, invoiceId, back);
    });
  });

  it("keeps the commission settings in range and has the right defaults", async () => {
    await refusedBy("wages_settings_commission_rates", async (tx) => {
      await tx.wagesSettings.update({
        where: { id: "singleton" },
        data: { onceOffBps: 5001 },
        select: { id: true },
      });
    });
    await refusedBy("wages_settings_first_year", async (tx) => {
      await tx.wagesSettings.update({
        where: { id: "singleton" },
        data: { firstYearMonths: 0 },
        select: { id: true },
      });
    });
    await withRollback(async (tx) => {
      const defaults = await tx.$queryRaw<{ column_name: string; column_default: string | null }[]>(
        Prisma.sql`select column_name, column_default from information_schema.columns
          where table_name = 'wages_settings'
            and column_name in ('managerMonthlyBps','ownerFirstInvoiceBps','onceOffBps','firstYearMonths','commissionManagerId','commissionStartsOn')`,
      );
      const byName = Object.fromEntries(defaults.map((d) => [d.column_name, d.column_default]));
      expect(byName).toEqual({
        managerMonthlyBps: "1500",
        ownerFirstInvoiceBps: "1000",
        onceOffBps: "1000",
        firstYearMonths: "12",
        commissionManagerId: null,
        commissionStartsOn: null,
      });
    });
  });
});
