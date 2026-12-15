import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { auditFor, makeIssuedInvoice, manager, owner } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { COMMISSION_MESSAGES as C } from "./labels";
import { approveStatement, markStatementPaid, reopenStatement } from "./lifecycle";
import { NOW, client, pay, scene, statementId, view } from "./scene";
import { setCommission } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** March, April and May 2099 exist; one once-off payment of R1 000 was received on 5 March. */
async function march(tx: Tx) {
  const m = await scene(tx, { startsOn: "2099-03-01" });
  const c = await client(tx);
  const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-03-31" });
  const p = await pay(tx, {
    customerId: c.customerId,
    invoiceId: inv,
    on: "2099-03-05",
    amount: 100000,
  });
  return {
    m,
    c,
    inv,
    p,
    mar: await statementId(tx, m.id, "2099-03-01"),
    apr: await statementId(tx, m.id, "2099-04-01"),
    may: await statementId(tx, m.id, "2099-05-01"),
  };
}

const voidPayment = (tx: Tx, paymentId: string) =>
  tx.payment.update({
    where: { id: paymentId },
    data: { voidedAt: new Date(), voidedById: randomUUID(), voidReason: "ZZ E2E" },
    select: { id: true },
  });

describe.skipIf(!dbTestsEnabled)("approving a statement", () => {
  it("freezes the draft as lines, records who and when, and logs counts only", async () => {
    await withRollback(async (tx) => {
      const { m, p, mar } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.status).toBe("APPROVED");
      expect(v.items).toHaveLength(1);
      expect(v.totalCents).toBe(10000);
      const head = await tx.commissionStatement.findUniqueOrThrow({
        where: { id: mar },
        select: { approvedById: true, approvedAt: true },
      });
      expect(head.approvedById).toBe(owner.id);
      expect(head.approvedAt).not.toBeNull();
      const lines = await tx.commissionLine.findMany({ where: { statementId: mar } });
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        rule: "ONCE_OFF",
        paymentAllocationId: p.allocationId,
        allocatedCents: 100000,
        baseCents: 100000,
        rateBps: 1000,
        commissionCents: 10000,
        reversesLineId: null,
      });
      const log = (await auditFor(tx, "commission_statement", mar)).filter(
        (l) => l.action === "commission.statement_approved",
      );
      expect(log).toHaveLength(1);
      expect(log[0]!.after).toEqual({ month: "2099-03-01", lines: 1 });
    });
  });

  it("keeps an approved statement as it was and moves a later payment to the next month", async () => {
    await withRollback(async (tx) => {
      const { m, c, mar } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      const later = await makeIssuedInvoice(tx, {
        customerId: c.customerId,
        dueDate: "2099-03-31",
      });
      await pay(tx, {
        customerId: c.customerId,
        invoiceId: later,
        on: "2099-03-20",
        amount: 50000,
      });
      expect((await view(tx, m.id, "2099-03-01")).items).toHaveLength(1);
      const april = await view(tx, m.id, "2099-04-01");
      expect(april.items).toHaveLength(1);
      expect(april.items[0]).toMatchObject({ receivedOn: "2099-03-20", commissionCents: 5000 });
    });
  });

  it("can approve an empty month, once the month before it is approved", async () => {
    await withRollback(async (tx) => {
      const { m, mar, apr } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      await approveStatement(tx, owner, apr, NOW);
      const v = await view(tx, m.id, "2099-04-01");
      expect(v.status).toBe("APPROVED");
      expect(v.items).toEqual([]);
      expect(v.totalCents).toBe(0);
    });
  });

  it("refuses a month that has not ended, an earlier draft, and a statement already approved or paid", async () => {
    await withRollback(async (tx) => {
      const { mar, apr, may } = await march(tx);
      await expect(approveStatement(tx, owner, may, NOW)).rejects.toThrow(C.monthNotEnded);
      await expect(approveStatement(tx, owner, apr, NOW)).rejects.toThrow(C.earlierDraft);
      await approveStatement(tx, owner, mar, NOW);
      await expect(approveStatement(tx, owner, mar, NOW)).rejects.toThrow(C.statementNotDraft);
      await markStatementPaid(tx, owner, { statementId: mar, paidOn: "2099-04-15" }, NOW);
      await expect(approveStatement(tx, owner, mar, NOW)).rejects.toThrow(C.statementPaid);
    });
  });

  it("refuses an unknown id, a non-owner and a switched-off commission", async () => {
    await withRollback(async (tx) => {
      const { m, mar } = await march(tx);
      await expect(approveStatement(tx, owner, randomUUID(), NOW)).rejects.toThrow(
        C.statementNotFound,
      );
      await expect(approveStatement(tx, owner, "nope", NOW)).rejects.toThrow(C.statementNotFound);
      await expect(approveStatement(tx, manager, mar, NOW)).rejects.toThrow();
      await setCommission(tx, { managerId: m.id, startsOn: null });
      await expect(approveStatement(tx, owner, mar, NOW)).rejects.toThrow(C.notEnabled);
    });
  });

  it("takes the commission lock", async () => {
    await withRollback(async (tx) => {
      const { mar } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      const rows = await tx.$queryRaw<{ n: bigint }[]>(
        Prisma.sql`select count(*) as n from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()`,
      );
      expect(Number(rows[0]!.n)).toBeGreaterThan(0);
    });
  });

  it("counts only the part of an allocation that grew after it was counted", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx, { startsOn: "2099-03-01" });
      const c = await client(tx);
      const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-03-31" });
      const p = await pay(tx, {
        customerId: c.customerId,
        invoiceId: inv,
        on: "2099-03-05",
        amount: 100000,
        allocated: 40000,
      });
      await approveStatement(tx, owner, await statementId(tx, m.id, "2099-03-01"), NOW);
      await tx.paymentAllocation.update({
        where: { id: p.allocationId },
        data: { amountCents: 100000 },
        select: { id: true },
      });
      const apr = await statementId(tx, m.id, "2099-04-01");
      await approveStatement(tx, owner, apr, NOW);
      const lines = await tx.commissionLine.findMany({
        where: { paymentAllocationId: p.allocationId },
        orderBy: { allocatedCents: "asc" },
      });
      expect(lines.map((l) => l.allocatedCents)).toEqual([40000, 60000]);
      expect(lines.reduce((sum, l) => sum + l.commissionCents, 0)).toBe(10000);
    });
  });

  it("takes money back once, on the next statement, and again if that statement is reopened", async () => {
    await withRollback(async (tx) => {
      const { m, p, mar, apr } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      const original = await tx.commissionLine.findFirstOrThrow({ where: { statementId: mar } });
      await voidPayment(tx, p.paymentId);
      expect((await view(tx, m.id, "2099-04-01")).totalCents).toBe(-10000);
      await approveStatement(tx, owner, apr, NOW);
      const back = await tx.commissionLine.findFirstOrThrow({ where: { statementId: apr } });
      expect(back).toMatchObject({
        rule: "CLAWBACK",
        reversesLineId: original.id,
        paymentAllocationId: null,
        allocatedCents: -100000,
        baseCents: -100000,
        commissionCents: -10000,
      });
      expect((await view(tx, m.id, "2099-05-01")).items).toEqual([]);
      await reopenStatement(tx, owner, { statementId: apr, reason: "check" });
      expect((await view(tx, m.id, "2099-04-01")).totalCents).toBe(-10000);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("marking a statement paid", () => {
  it("needs an approved statement and a date from the end of the month to today", async () => {
    await withRollback(async (tx) => {
      const { m, mar } = await march(tx);
      await expect(
        markStatementPaid(tx, owner, { statementId: mar, paidOn: "2099-04-15" }, NOW),
      ).rejects.toThrow(C.statementNotApproved);
      await approveStatement(tx, owner, mar, NOW);
      for (const paidOn of ["2099-03-30", "2099-06-01", "15 April"]) {
        await expect(
          markStatementPaid(tx, owner, { statementId: mar, paidOn }, NOW),
        ).rejects.toThrow(C.badPayDate);
      }
      await markStatementPaid(tx, owner, { statementId: mar, paidOn: "2099-04-15" }, NOW);
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.status).toBe("PAID");
      expect(v.paidOn).toBe("2099-04-15");
      await expect(
        markStatementPaid(tx, owner, { statementId: mar, paidOn: "2099-04-15" }, NOW),
      ).rejects.toThrow(C.statementPaid);
      const log = (await auditFor(tx, "commission_statement", mar)).filter(
        (l) => l.action === "commission.statement_paid",
      );
      expect(log.map((l) => l.after)).toEqual([{ paidOn: "2099-04-15" }]);
    });
  });

  it("is owner only", async () => {
    await withRollback(async (tx) => {
      const { mar } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      await expect(
        markStatementPaid(tx, manager, { statementId: mar, paidOn: "2099-04-15" }, NOW),
      ).rejects.toThrow();
    });
  });
});

describe.skipIf(!dbTestsEnabled)("reopening a statement", () => {
  it("takes an approved statement back to a draft, deletes the lines and logs the reason", async () => {
    await withRollback(async (tx) => {
      const { m, mar } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      await reopenStatement(tx, owner, { statementId: mar, reason: "  Wrong client  " });
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.status).toBe("DRAFT");
      expect(v.approvedAt).toBeNull();
      expect(v.items).toHaveLength(1);
      expect(await tx.commissionLine.count({ where: { statementId: mar } })).toBe(0);
      const log = (await auditFor(tx, "commission_statement", mar)).filter(
        (l) => l.action === "commission.statement_reopened",
      );
      expect(log.map((l) => l.after)).toEqual([{ reason: "Wrong client" }]);
      await approveStatement(tx, owner, mar, NOW);
      expect(await tx.commissionLine.count({ where: { statementId: mar } })).toBe(1);
    });
  });

  it("refuses a draft, a paid statement, a missing reason and an unknown id", async () => {
    await withRollback(async (tx) => {
      const { mar } = await march(tx);
      await expect(reopenStatement(tx, owner, { statementId: mar, reason: "x" })).rejects.toThrow(
        C.statementNotApproved,
      );
      await approveStatement(tx, owner, mar, NOW);
      await expect(reopenStatement(tx, owner, { statementId: mar, reason: "   " })).rejects.toThrow(
        C.reasonNeeded,
      );
      await expect(
        reopenStatement(tx, owner, { statementId: randomUUID(), reason: "x" }),
      ).rejects.toThrow(C.statementNotFound);
      await markStatementPaid(tx, owner, { statementId: mar, paidOn: "2099-04-15" }, NOW);
      await expect(reopenStatement(tx, owner, { statementId: mar, reason: "x" })).rejects.toThrow(
        C.statementPaid,
      );
    });
  });

  it("is refused while a later month is approved or paid, and allowed again after that is reopened", async () => {
    await withRollback(async (tx) => {
      const { mar, apr } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      await approveStatement(tx, owner, apr, NOW);
      await expect(reopenStatement(tx, owner, { statementId: mar, reason: "x" })).rejects.toThrow(
        C.laterStatement,
      );
      await reopenStatement(tx, owner, { statementId: apr, reason: "x" });
      await reopenStatement(tx, owner, { statementId: mar, reason: "x" });
    });
  });

  it("is owner only", async () => {
    await withRollback(async (tx) => {
      const { mar } = await march(tx);
      await approveStatement(tx, owner, mar, NOW);
      await expect(
        reopenStatement(tx, manager, { statementId: mar, reason: "x" }),
      ).rejects.toThrow();
    });
  });
});
