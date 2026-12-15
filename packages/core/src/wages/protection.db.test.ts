import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { makeMember, makeTeam } from "../jobs/test-helpers";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";

// Database protections for Module 8 stage 8b. These need the 20261216120000_wages migration applied.

const TABLES = ["worker_rates", "pay_sheets", "pay_sheet_lines", "pay_adjustments"];

type Tx = Prisma.TransactionClient;

/** The write is refused by the database rule with this name (or matching text). */
async function refusedBy(name: string | RegExp, run: (tx: Tx) => Promise<unknown>) {
  await expect(
    withRollback(async (tx) => {
      await run(tx);
    }),
  ).rejects.toThrow(name);
}

/** A draft sheet for the second half of March 2099, with the given changes. */
async function makeSheet(tx: Tx, over: Partial<Prisma.PaySheetUncheckedCreateInput> = {}) {
  return tx.paySheet.create({
    data: {
      id: randomUUID(),
      periodStart: fromDateString("2099-03-16"),
      periodEnd: fromDateString("2099-03-31"),
      payDate: fromDateString("2099-03-31"),
      ...over,
    },
    select: { id: true },
  });
}

async function approve(tx: Tx, id: string) {
  await tx.paySheet.update({
    where: { id },
    data: { status: "APPROVED", approvedAt: new Date(), approvedById: "ZZ E2E" },
    select: { id: true },
  });
}

const LINE = {
  fullDays: 2,
  halfDays: 0,
  dayDetail: [],
  daysPayCents: 70000,
  extraGrossCents: 0,
  grossCents: 70000,
  uifEmployeeCents: 700,
  uifEmployerCents: 700,
  deductionsCents: 0,
  netCents: 69300,
};

async function makeLine(
  tx: Tx,
  sheetId: string,
  memberId: string,
  over: Partial<Prisma.PaySheetLineUncheckedCreateInput> = {},
) {
  return tx.paySheetLine.create({
    data: {
      sheetId,
      memberId,
      workerName: "ZZ E2E Worker",
      jobTitle: "Garden worker",
      ...LINE,
      ...over,
    },
    select: { id: true },
  });
}

async function makeAdjustment(
  tx: Tx,
  sheetId: string,
  memberId: string,
  over: Partial<Prisma.PayAdjustmentUncheckedCreateInput> = {},
) {
  return tx.payAdjustment.create({
    data: {
      sheetId,
      memberId,
      kind: "BONUS",
      amountCents: 10000,
      note: "ZZ E2E note",
      createdById: "ZZ E2E",
      ...over,
    },
    select: { id: true },
  });
}

async function makeWorkerId(tx: Tx) {
  return makeMember(tx, await makeTeam(tx));
}

describe.skipIf(!dbTestsEnabled)("wages database protections", () => {
  it("has row level security on", async () => {
    await withRollback(async (tx) => {
      const rls = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
        select relname, relrowsecurity from pg_class
        where relnamespace = 'public'::regnamespace and relname in (${Prisma.join(TABLES)})`;
      expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
      for (const row of rls) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("gives the public roles and the portal login nothing on the tables", async () => {
    await withRollback(async (tx) => {
      for (const role of ["anon", "authenticated", "ace_portal"]) {
        for (const table of TABLES) {
          for (const p of ["select", "insert", "update", "delete"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_table_privilege(${role}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on ${table}`).toBe(false);
          }
          for (const p of ["select", "insert", "update"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_any_column_privilege(${role}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on a column of ${table}`).toBe(false);
          }
        }
      }
    });
  });

  it("keeps a day rate between R0.01 and R100 000 and one rate per worker per date", async () => {
    const make = (tx: Tx, memberId: string, over: Partial<Prisma.WorkerRateUncheckedCreateInput>) =>
      tx.workerRate.create({
        data: {
          memberId,
          effectiveFrom: fromDateString("2099-01-01"),
          dayRateCents: 35000,
          createdById: "ZZ E2E",
          ...over,
        },
        select: { id: true },
      });
    await refusedBy("worker_rates_amount", async (tx) =>
      make(tx, await makeWorkerId(tx), { dayRateCents: 0 }),
    );
    await refusedBy("worker_rates_amount", async (tx) =>
      make(tx, await makeWorkerId(tx), { dayRateCents: 10000001 }),
    );
    await refusedBy(/worker_rates_memberId_effectiveFrom_key|Unique constraint/, async (tx) => {
      const memberId = await makeWorkerId(tx);
      await make(tx, memberId, {});
      await make(tx, memberId, {});
    });
    await withRollback(async (tx) => {
      const memberId = await makeWorkerId(tx);
      await make(tx, memberId, {});
      await make(tx, memberId, { effectiveFrom: fromDateString("2099-02-01") });
    });
  });

  it("accepts the two half-month shapes, in a short month too, and nothing else", async () => {
    await withRollback(async (tx) => {
      await makeSheet(tx);
      await makeSheet(tx, {
        periodStart: fromDateString("2099-03-01"),
        periodEnd: fromDateString("2099-03-15"),
        payDate: fromDateString("2099-03-15"),
      });
      await makeSheet(tx, {
        periodStart: fromDateString("2099-02-16"),
        periodEnd: fromDateString("2099-02-28"),
        payDate: fromDateString("2099-02-28"),
      });
      await makeSheet(tx, {
        periodStart: fromDateString("2096-02-16"),
        periodEnd: fromDateString("2096-02-29"),
        payDate: fromDateString("2096-02-29"),
      });
    });
    await refusedBy("pay_sheets_period_shape", (tx) =>
      makeSheet(tx, {
        periodStart: fromDateString("2099-03-02"),
        periodEnd: fromDateString("2099-03-16"),
        payDate: fromDateString("2099-03-16"),
      }),
    );
    await refusedBy("pay_sheets_period_shape", (tx) =>
      makeSheet(tx, {
        periodStart: fromDateString("2099-03-16"),
        periodEnd: fromDateString("2099-03-30"),
        payDate: fromDateString("2099-03-30"),
      }),
    );
    await refusedBy("pay_sheets_pay_date", (tx) =>
      makeSheet(tx, { payDate: fromDateString("2099-03-30") }),
    );
  });

  it("refuses a second sheet for the same period", async () => {
    await refusedBy(/pay_sheets_periodStart_key|Unique constraint/, async (tx) => {
      await makeSheet(tx);
      await makeSheet(tx);
    });
  });

  it("keeps the status and its dates together", async () => {
    await refusedBy("pay_sheets_status_shape", (tx) => makeSheet(tx, { status: "APPROVED" }));
    await refusedBy("pay_sheets_status_shape", (tx) =>
      makeSheet(tx, { approvedAt: new Date(), approvedById: "ZZ E2E" }),
    );
    await refusedBy("pay_sheets_status_shape", (tx) =>
      makeSheet(tx, {
        status: "PAID",
        approvedAt: new Date(),
        approvedById: "ZZ E2E",
      }),
    );
    await withRollback(async (tx) => {
      const sheet = await makeSheet(tx, {
        status: "PAID",
        approvedAt: new Date(),
        approvedById: "ZZ E2E",
        paidOn: fromDateString("2099-03-31"),
        paidById: "ZZ E2E",
      });
      expect(sheet.id).toBeTruthy();
    });
  });

  it("never deletes a sheet, never changes its period, and makes a paid sheet final", async () => {
    await refusedBy("pay sheets cannot be deleted", async (tx) => {
      const sheet = await makeSheet(tx);
      await tx.paySheet.delete({ where: { id: sheet.id } });
    });
    await refusedBy(/period of a pay sheet cannot change|pay_sheets_period_shape/, async (tx) => {
      const sheet = await makeSheet(tx);
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: {
          periodStart: fromDateString("2099-04-01"),
          periodEnd: fromDateString("2099-04-15"),
          payDate: fromDateString("2099-04-15"),
        },
      });
    });
    await refusedBy("a pay sheet must be approved before it is paid", async (tx) => {
      const sheet = await makeSheet(tx);
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: {
          status: "PAID",
          approvedAt: new Date(),
          approvedById: "ZZ E2E",
          paidOn: fromDateString("2099-03-31"),
          paidById: "ZZ E2E",
        },
      });
    });
    await refusedBy("a paid pay sheet is final", async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: { status: "PAID", paidOn: fromDateString("2099-03-31"), paidById: "ZZ E2E" },
      });
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: {
          status: "DRAFT",
          approvedAt: null,
          approvedById: null,
          paidOn: null,
          paidById: null,
        },
      });
    });
  });

  it("writes a frozen line only for an approved sheet, with sums that add up", async () => {
    await refusedBy("only be written while a sheet is being approved", async (tx) => {
      const sheet = await makeSheet(tx);
      await makeLine(tx, sheet.id, await makeWorkerId(tx));
    });
    await refusedBy("pay_sheet_lines_gross_sum", async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      await makeLine(tx, sheet.id, await makeWorkerId(tx), { grossCents: 70001 });
    });
    await refusedBy("pay_sheet_lines_net_sum", async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      await makeLine(tx, sheet.id, await makeWorkerId(tx), { netCents: 69301 });
    });
    await refusedBy("pay_sheet_lines_amounts", async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      await makeLine(tx, sheet.id, await makeWorkerId(tx), {
        grossCents: 0,
        daysPayCents: 0,
        uifEmployeeCents: 0,
        deductionsCents: 100,
        netCents: -100,
      });
    });
    await refusedBy("pay_sheet_lines_detail_array", async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      await makeLine(tx, sheet.id, await makeWorkerId(tx), { dayDetail: {} });
    });
    await withRollback(async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      const line = await makeLine(tx, sheet.id, await makeWorkerId(tx));
      expect(line.id).toBeTruthy();
    });
  });

  it("allows one frozen line per worker per sheet", async () => {
    await refusedBy(/pay_sheet_lines_sheetId_memberId_key|Unique constraint/, async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      const memberId = await makeWorkerId(tx);
      await makeLine(tx, sheet.id, memberId);
      await makeLine(tx, sheet.id, memberId);
    });
  });

  it("never changes a frozen line, and removes lines only when the sheet is reopened", async () => {
    await refusedBy("frozen and cannot be changed", async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      const line = await makeLine(tx, sheet.id, await makeWorkerId(tx));
      await tx.paySheetLine.update({ where: { id: line.id }, data: { fullDays: 3 } });
    });
    await refusedBy("only be removed when the sheet is reopened", async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      const line = await makeLine(tx, sheet.id, await makeWorkerId(tx));
      await tx.paySheetLine.delete({ where: { id: line.id } });
    });
    await withRollback(async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      await makeLine(tx, sheet.id, await makeWorkerId(tx));
      await tx.paySheet.update({
        where: { id: sheet.id },
        data: { status: "DRAFT", approvedAt: null, approvedById: null },
      });
      const removed = await tx.paySheetLine.deleteMany({ where: { sheetId: sheet.id } });
      expect(removed.count).toBe(1);
    });
  });

  it("keeps an adjustment between R0.01 and R100 000 with a note", async () => {
    await refusedBy("pay_adjustments_amount", async (tx) => {
      const sheet = await makeSheet(tx);
      await makeAdjustment(tx, sheet.id, await makeWorkerId(tx), { amountCents: 0 });
    });
    await refusedBy("pay_adjustments_note", async (tx) => {
      const sheet = await makeSheet(tx);
      await makeAdjustment(tx, sheet.id, await makeWorkerId(tx), { note: "   " });
    });
    await refusedBy("pay_adjustments_note", async (tx) => {
      const sheet = await makeSheet(tx);
      await makeAdjustment(tx, sheet.id, await makeWorkerId(tx), { note: "x".repeat(201) });
    });
  });

  it("changes adjustments only while the sheet is a draft, and never edits one", async () => {
    await withRollback(async (tx) => {
      const sheet = await makeSheet(tx);
      const memberId = await makeWorkerId(tx);
      const adjustment = await makeAdjustment(tx, sheet.id, memberId);
      await tx.payAdjustment.delete({ where: { id: adjustment.id } });
    });
    await refusedBy("only change while the pay sheet is a draft", async (tx) => {
      const sheet = await makeSheet(tx);
      await approve(tx, sheet.id);
      await makeAdjustment(tx, sheet.id, await makeWorkerId(tx));
    });
    await refusedBy("only change while the pay sheet is a draft", async (tx) => {
      const sheet = await makeSheet(tx);
      const adjustment = await makeAdjustment(tx, sheet.id, await makeWorkerId(tx));
      await approve(tx, sheet.id);
      await tx.payAdjustment.delete({ where: { id: adjustment.id } });
    });
    await refusedBy("cannot be edited", async (tx) => {
      const sheet = await makeSheet(tx);
      const adjustment = await makeAdjustment(tx, sheet.id, await makeWorkerId(tx));
      await tx.payAdjustment.update({ where: { id: adjustment.id }, data: { amountCents: 5 } });
    });
  });

  it("keeps the UIF settings sensible", async () => {
    await refusedBy("wages_settings_uif_rates", async (tx) => {
      await tx.wagesSettings.update({
        where: { id: "singleton" },
        data: { uifEmployeeBps: 1001 },
        select: { id: true },
      });
    });
    await refusedBy("wages_settings_uif_rates", async (tx) => {
      await tx.wagesSettings.update({
        where: { id: "singleton" },
        data: { uifEmployerBps: -1 },
        select: { id: true },
      });
    });
    await refusedBy("wages_settings_uif_reference", async (tx) => {
      await tx.wagesSettings.update({
        where: { id: "singleton" },
        data: { uifReference: "" },
        select: { id: true },
      });
    });
    // The column defaults, read from the schema, so this does not depend on the live row.
    await withRollback(async (tx) => {
      const cols = await tx.$queryRaw<{ column_name: string; column_default: string | null }[]>`
        SELECT column_name, column_default
        FROM information_schema.columns
        WHERE table_name = 'wages_settings'
          AND column_name IN ('uifEmployeeBps', 'uifEmployerBps', 'uifReference')`;
      const defaults = Object.fromEntries(cols.map((c) => [c.column_name, c.column_default]));
      expect(defaults).toEqual({
        uifEmployeeBps: "100",
        uifEmployerBps: "100",
        uifReference: null,
      });
    });
  });
});
