import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeIssuedInvoice, manager, owner } from "../invoices/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { COMMISSION_MESSAGES as C } from "./labels";
import { NOW, client, pay, scene, statementId, view } from "./scene";
import {
  ensureCommissionStatements,
  getCommissionStatement,
  listCommissionStatements,
} from "./statement";
import {
  approveRow,
  makeInvoiceWithLateFee,
  makeLineRow,
  makeManagerUser,
  setCommission,
} from "./test-helpers";

type Tx = Prisma.TransactionClient;

describe.skipIf(!dbTestsEnabled)("opening the months", () => {
  it("opens every month from the start date to this month, once", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      await setCommission(tx, { managerId: m.id });
      expect(await ensureCommissionStatements(tx, owner, NOW)).toBe(5);
      expect(await ensureCommissionStatements(tx, owner, NOW)).toBe(0);
      const rows = await listCommissionStatements(tx, owner);
      const mine = rows.filter((r) => r.earnerName === m.name);
      expect(mine.map((r) => r.monthLabel)).toEqual([
        "May 2099",
        "April 2099",
        "March 2099",
        "February 2099",
        "January 2099",
      ]);
      expect(mine.every((r) => r.status === "DRAFT")).toBe(true);
    });
  });

  it("opens nothing while commission is off or has not started", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      await setCommission(tx, { managerId: m.id, startsOn: null });
      expect(await ensureCommissionStatements(tx, owner, NOW)).toBe(0);
      await setCommission(tx, { managerId: null });
      expect(await ensureCommissionStatements(tx, owner, NOW)).toBe(0);
      await setCommission(tx, { managerId: m.id, startsOn: "2100-01-01" });
      expect(await ensureCommissionStatements(tx, owner, NOW)).toBe(0);
    });
  });

  it("is owner only", async () => {
    await withRollback(async (tx) => {
      await expect(ensureCommissionStatements(tx, manager, NOW)).rejects.toThrow();
      await expect(listCommissionStatements(tx, manager)).rejects.toThrow();
      await expect(getCommissionStatement(tx, manager, randomUUID())).rejects.toThrow();
    });
  });

  it("shows a switched-off draft as empty", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx);
      await setCommission(tx, { managerId: m.id, startsOn: null });
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.enabled).toBe(false);
      expect(v.items).toEqual([]);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("the draft: which payments earn what", () => {
  it("pays the once-off rate on an owner-sourced once-off invoice, to the commission manager", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx);
      const c = await client(tx);
      const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-03-31" });
      await pay(tx, { customerId: c.customerId, invoiceId: inv, on: "2099-03-05", amount: 100000 });
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.items).toHaveLength(1);
      expect(v.items[0]).toMatchObject({
        rule: "ONCE_OFF",
        allocatedCents: 100000,
        baseCents: 100000,
        rateBps: 1000,
        commissionCents: 10000,
        receivedOn: "2099-03-05",
        customerName: c.displayName,
        isClawback: false,
      });
      expect(v.totalCents).toBe(10000);
      expect((await view(tx, m.id, "2099-02-01")).items).toEqual([]);
    });
  });

  it("leaves late-fee lines out of the base", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx);
      const c = await client(tx);
      const overdue = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: "2099-01-31",
      });
      const inv = await makeInvoiceWithLateFee(tx, {
        customerId: c.customerId,
        forInvoiceId: overdue,
        serviceCents: 100000,
        lateFeeCents: 5000,
        dueDate: "2099-03-31",
      });
      await pay(tx, { customerId: c.customerId, invoiceId: inv, on: "2099-03-05", amount: 52500 });
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.items[0]).toMatchObject({
        allocatedCents: 52500,
        baseCents: 50000,
        commissionCents: 5000,
      });
    });
  });

  it("pays the monthly rate on a manager-brought client for the first months only", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx, { firstYearMonths: 2 });
      const c = await client(tx, m.id);
      for (const [month, on] of [
        ["2099-01", "2099-03-02"],
        ["2099-02", "2099-03-03"],
        ["2099-03", "2099-03-04"],
      ] as const) {
        const inv = await makeIssuedInvoice(tx, {
          customerId: c.customerId,
          kind: "MONTHLY",
          serviceMonth: month,
          dueDate: `${month}-28`,
          totalCents: 200000,
        });
        await pay(tx, { customerId: c.customerId, invoiceId: inv, on, amount: 200000 });
      }
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.items.map((i) => [i.rule, i.receivedOn, i.commissionCents])).toEqual([
        ["MANAGER_MONTHLY", "2099-03-02", 30000],
        ["MANAGER_MONTHLY", "2099-03-03", 30000],
      ]);
    });
  });

  it("pays an owner-brought monthly client once, on the first monthly invoice, for every payment on it", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx);
      const c = await client(tx);
      const first = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        kind: "MONTHLY",
        serviceMonth: "2099-01",
        dueDate: "2099-01-28",
        totalCents: 200000,
      });
      const second = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        kind: "MONTHLY",
        serviceMonth: "2099-02",
        dueDate: "2099-02-28",
        totalCents: 200000,
      });
      await pay(tx, {
        customerId: c.customerId,
        invoiceId: first,
        on: "2099-03-02",
        amount: 100000,
      });
      await pay(tx, {
        customerId: c.customerId,
        invoiceId: first,
        on: "2099-03-03",
        amount: 100000,
      });
      await pay(tx, {
        customerId: c.customerId,
        invoiceId: second,
        on: "2099-03-04",
        amount: 200000,
      });
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.items.map((i) => [i.rule, i.commissionCents])).toEqual([
        ["OWNER_FIRST_INVOICE", 10000],
        ["OWNER_FIRST_INVOICE", 10000],
      ]);
    });
  });

  it("ignores voided payments, payments before the start date and clients of someone else", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx);
      const other = await makeManagerUser(tx);
      const c = await client(tx);
      const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-03-31" });
      await pay(tx, {
        customerId: c.customerId,
        invoiceId: inv,
        on: "2099-03-05",
        amount: 100000,
        voided: true,
      });
      const early = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: "2098-12-31",
      });
      await pay(tx, {
        customerId: c.customerId,
        invoiceId: early,
        on: "2098-12-30",
        amount: 100000,
      });
      const theirs = await client(tx, other.id);
      const inv2 = await makeIssuedInvoice(tx, {
        customerId: theirs.customerId,
        dueDate: "2099-03-31",
      });
      await pay(tx, {
        customerId: theirs.customerId,
        invoiceId: inv2,
        on: "2099-03-06",
        amount: 100000,
      });
      expect((await view(tx, m.id, "2099-03-01")).items).toEqual([]);
    });
  });

  it("takes a payment into the next month while an earlier month is still a draft, never twice", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx, { startsOn: "2099-02-01" });
      const c = await client(tx);
      const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-03-31" });
      await pay(tx, { customerId: c.customerId, invoiceId: inv, on: "2099-03-10", amount: 100000 });
      // March is still a draft, so April does not list March's payment.
      expect((await view(tx, m.id, "2099-03-01")).items).toHaveLength(1);
      expect((await view(tx, m.id, "2099-04-01")).items).toEqual([]);
      // Once March is approved without taking it, April picks it up.
      await approveRow(tx, await statementId(tx, m.id, "2099-03-01"));
      expect((await view(tx, m.id, "2099-04-01")).items).toHaveLength(1);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("the draft: money counted before and money taken back", () => {
  /** February approved with one line of 40 000 for an allocation that later grows to 100 000. */
  async function februaryCounted(tx: Tx) {
    const m = await scene(tx, { startsOn: "2099-02-01" });
    const c = await client(tx);
    const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-02-28" });
    const p = await pay(tx, {
      customerId: c.customerId,
      invoiceId: inv,
      on: "2099-02-10",
      amount: 100000,
      allocated: 40000,
    });
    const feb = await statementId(tx, m.id, "2099-02-01");
    await approveRow(tx, feb);
    const line = await makeLineRow(tx, feb, c.customerId, inv, {
      paymentAllocationId: p.allocationId,
      receivedOn: fromDateString("2099-02-10"),
      allocatedCents: 40000,
      baseCents: 40000,
      commissionCents: 4000,
    });
    return { m, c, inv, p, feb, line };
  }

  it("counts only the part of an allocation that has not been counted", async () => {
    await withRollback(async (tx) => {
      const { m, p } = await februaryCounted(tx);
      expect((await view(tx, m.id, "2099-03-01")).items).toEqual([]);
      await tx.paymentAllocation.update({
        where: { id: p.allocationId },
        data: { amountCents: 100000 },
        select: { id: true },
      });
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.items).toHaveLength(1);
      expect(v.items[0]).toMatchObject({
        allocatedCents: 60000,
        baseCents: 60000,
        commissionCents: 6000,
      });
    });
  });

  it("shows a frozen statement from its lines", async () => {
    await withRollback(async (tx) => {
      const { m } = await februaryCounted(tx);
      const v = await view(tx, m.id, "2099-02-01");
      expect(v.status).toBe("APPROVED");
      expect(v.items).toHaveLength(1);
      expect(v.totalCents).toBe(4000);
    });
  });

  it("takes back the commission when the payment is voided, on the earliest draft only, once", async () => {
    await withRollback(async (tx) => {
      const { m, feb, line, c, inv } = await februaryCounted(tx);
      await tx.payment.update({
        where: {
          id: (await tx.paymentAllocation.findFirstOrThrow({ where: { invoiceId: inv } }))
            .paymentId,
        },
        data: { voidedAt: new Date(), voidedById: randomUUID(), voidReason: "ZZ E2E" },
        select: { id: true },
      });
      const march = await view(tx, m.id, "2099-03-01");
      expect(march.items).toHaveLength(1);
      expect(march.items[0]).toMatchObject({
        rule: "CLAWBACK",
        isClawback: true,
        allocatedCents: -40000,
        baseCents: -40000,
        commissionCents: -4000,
        reversesLineId: line.id,
      });
      expect(march.totalCents).toBe(-4000);
      // April has an earlier draft (March), so the clawback is shown only on March.
      expect((await view(tx, m.id, "2099-04-01")).items).toEqual([]);
      // Once a clawback line exists for it, nothing is taken back again.
      await makeLineRow(tx, feb, c.customerId, inv, {
        rule: "CLAWBACK",
        paymentAllocationId: null,
        reversesLineId: line.id,
        receivedOn: fromDateString("2099-02-10"),
        allocatedCents: -40000,
        baseCents: -40000,
        commissionCents: -4000,
      });
      expect((await view(tx, m.id, "2099-03-01")).items).toEqual([]);
    });
  });

  it("takes the commission back when the payment is taken off the invoice", async () => {
    await withRollback(async (tx) => {
      const { m, p } = await februaryCounted(tx);
      await tx.paymentAllocation.delete({ where: { id: p.allocationId }, select: { id: true } });
      const march = await view(tx, m.id, "2099-03-01");
      expect(march.items.map((i) => [i.rule, i.commissionCents])).toEqual([["CLAWBACK", -4000]]);
    });
  });

  it("lists totals for drafts and for frozen statements", async () => {
    await withRollback(async (tx) => {
      const { m } = await februaryCounted(tx);
      const rows = (await listCommissionStatements(tx, owner)).filter(
        (r) => r.earnerName === m.name,
      );
      const byMonth = Object.fromEntries(rows.map((r) => [r.monthLabel, r]));
      expect(byMonth["February 2099"]).toMatchObject({
        status: "APPROVED",
        totalCents: 4000,
        itemCount: 1,
      });
      expect(byMonth["March 2099"]).toMatchObject({ status: "DRAFT", totalCents: 0, itemCount: 0 });
      expect(byMonth["February 2099"]!.payDate).toBe("2099-03-15");
    });
  });

  it("refuses an unknown statement id", async () => {
    await withRollback(async (tx) => {
      await expect(getCommissionStatement(tx, owner, randomUUID())).rejects.toThrow(
        C.statementNotFound,
      );
      await expect(getCommissionStatement(tx, owner, "nope")).rejects.toThrow(C.statementNotFound);
    });
  });
});
