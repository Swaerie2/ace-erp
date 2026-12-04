import { randomInt } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Prisma } from "../generated/prisma/client";
import { dbTestsEnabled, withRollback } from "../testing/rollback";

const TABLES = [
  "invoice_settings",
  "invoice_counters",
  "invoices",
  "invoice_lines",
  "payments",
  "payment_allocations",
  "payment_reports",
  "invoice_links",
];

type Tx = Prisma.TransactionClient;
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

async function customer(tx: Tx): Promise<string> {
  const c = await tx.customer.create({
    data: { type: "COMPANY", displayName: "ZZ E2E Invoice Protection" },
    select: { id: true },
  });
  return c.id;
}

async function draft(
  tx: Tx,
  customerId: string,
  data: Partial<Prisma.InvoiceUncheckedCreateInput> = {},
) {
  return tx.invoice.create({
    data: { customerId, billToCustomerId: customerId, kind: "ONCE_OFF", ...data },
    select: { id: true },
  });
}

async function issued(
  tx: Tx,
  customerId: string,
  data: Partial<Prisma.InvoiceUncheckedCreateInput> = {},
) {
  return draft(tx, customerId, {
    status: "ISSUED",
    numberYear: 2099,
    numberSeq: randomInt(1, 2_000_000_000),
    dueDate: day("2099-01-31"),
    issuedAt: new Date(),
    totalCents: 1000,
    ...data,
  });
}

describe.skipIf(!dbTestsEnabled)("invoice database protections", () => {
  it("has row level security on for every invoice table", async () => {
    await withRollback(async (tx) => {
      const rls = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
        select relname, relrowsecurity from pg_class
        where relname in ('invoice_settings', 'invoice_counters', 'invoices', 'invoice_lines',
                          'payments', 'payment_allocations', 'payment_reports', 'invoice_links')`;
      expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
      for (const row of rls) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("gives the public roles no table access, and the portal role no table-wide access (its column grants are frozen in portal-role.db.test.ts)", async () => {
    await withRollback(async (tx) => {
      const roles = await tx.$queryRaw<{ rolname: string }[]>`
        select rolname from pg_roles where rolname in ('anon', 'authenticated', 'ace_portal')`;
      expect(roles.map((r) => r.rolname).sort()).toEqual(["ace_portal", "anon", "authenticated"]);
      for (const { rolname } of roles) {
        for (const table of TABLES) {
          for (const p of ["select", "insert", "update", "delete"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_table_privilege(${rolname}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${rolname} ${p} on ${table}`).toBe(false);
          }
        }
      }
      const [col] = await tx.$queryRaw<{ allowed: boolean }[]>`
        select has_column_privilege('ace_portal', 'customers', 'billingTiming', 'select') as allowed`;
      expect(col?.allowed).toBe(false);
    });
  });

  it("gives the portal role exactly the invoice columns it needs, and never the hidden ones", async () => {
    await withRollback(async (tx) => {
      const can = async (table: string, column: string, privilege: string) => {
        const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
          select has_column_privilege('ace_portal', ${table}, ${column}, ${privilege}) as allowed`;
        return row?.allowed === true;
      };
      for (const [table, column] of [
        ["invoices", "bankSnapshot"],
        ["invoices", "totalCents"],
        ["invoices", "recipientName"],
        ["invoice_lines", "description"],
        ["payments", "amountCents"],
        ["payments", "voidedAt"],
        ["payment_allocations", "amountCents"],
        ["payment_reports", "status"],
        ["invoice_links", "tokenHash"],
        ["invoice_settings", "alertEmail"],
      ] as const) {
        expect(await can(table, column, "select"), `select ${table}.${column}`).toBe(true);
      }
      for (const [table, column] of [
        ["invoices", "contentHash"],
        ["invoices", "voidReason"],
        ["invoices", "issuedById"],
        ["invoices", "emailStatus"],
        ["payments", "reference"],
        ["payments", "note"],
        ["payments", "voidReason"],
        ["payment_reports", "reference"],
        ["invoice_links", "createdById"],
        ["invoice_settings", "bankName"],
        ["invoice_settings", "accountNumber"],
        ["invoice_counters", "lastSeq"],
        ["contacts", "whatsappOk"],
      ] as const) {
        expect(await can(table, column, "select"), `select ${table}.${column}`).toBe(false);
      }
      // The portal can write only a new payment report and the two link view times; never an invoice or a payment.
      for (const [table, column] of [
        ["invoices", "totalCents"],
        ["invoices", "status"],
        ["invoice_lines", "amountCents"],
        ["payments", "amountCents"],
        ["payment_allocations", "amountCents"],
        ["invoice_settings", "alertEmail"],
      ] as const) {
        for (const p of ["update", "insert"]) {
          expect(await can(table, column, p), `${p} ${table}.${column}`).toBe(false);
        }
      }
      expect(await can("payment_reports", "paidOn", "insert")).toBe(true);
      expect(await can("payment_reports", "resolvedAt", "insert")).toBe(false);
      expect(await can("payment_reports", "status", "update")).toBe(false);
      expect(await can("invoice_links", "firstViewedAt", "update")).toBe(true);
      expect(await can("invoice_links", "expiresAt", "update")).toBe(false);
    });
  });

  it("allows only one waiting payment report per invoice, and no report dated before 2000", async () => {
    await withRollback(async (tx) => {
      const indexes = await tx.$queryRaw<{ indexdef: string }[]>`
        select indexdef from pg_indexes where indexname = 'payment_reports_one_waiting_per_invoice'`;
      expect(indexes).toHaveLength(1);
      expect(indexes[0]?.indexdef).toMatch(/UNIQUE/);
      expect(indexes[0]?.indexdef).toMatch(/WAITING/);
      const checks = await tx.$queryRaw<{ conname: string }[]>`
        select conname from pg_constraint
        where conname in ('payment_reports_paid_on_sane', 'payment_reports_reference_length',
                          'invoice_links_expires_after_created', 'invoice_settings_alert_email_form')`;
      expect(checks.map((c) => c.conname).sort()).toEqual([
        "invoice_links_expires_after_created",
        "invoice_settings_alert_email_form",
        "payment_reports_paid_on_sane",
        "payment_reports_reference_length",
      ]);
    });
  });

  it("blocks the public API from reading invoices and payments", async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    expect(url && key).toBeTruthy();
    for (const table of ["invoices", "payments", "invoice_settings"]) {
      const res = await fetch(`${url}/rest/v1/${table}?select=*`, {
        headers: { apikey: key!, Authorization: `Bearer ${key}` },
      });
      expect([401, 403, 404], table).toContain(res.status);
    }
  });

  it("seeds the settings row with empty bank details, 14 due days and a R100 late fee", async () => {
    await withRollback(async (tx) => {
      const row = await tx.invoiceSettings.findUniqueOrThrow({ where: { id: "singleton" } });
      expect(row.onceOffDueDays).toBe(14);
      expect(row.lateFeeCents).toBe(10000);
      expect(row.bankName).toBe("");
      expect(row.accountHolder).toBe("");
      expect(row.accountNumber).toBe("");
      expect(row.branchCode).toBe("");
      expect(row.accountType).toBe("");
    });
  });

  it("gives every customer Pre billing by default", async () => {
    await withRollback(async (tx) => {
      const id = await customer(tx);
      const row = await tx.customer.findUniqueOrThrow({
        where: { id },
        select: { billingTiming: true },
      });
      expect(row.billingTiming).toBe("PRE");
    });
  });

  it("rejects a second settings row", async () => {
    await expect(
      withRollback((tx) => tx.invoiceSettings.create({ data: { id: "other" } })),
    ).rejects.toThrow(/invoice_settings_singleton/);
  });

  it("rejects a once-off due days setting above 90", async () => {
    await expect(
      withRollback((tx) =>
        tx.invoiceSettings.update({ where: { id: "singleton" }, data: { onceOffDueDays: 91 } }),
      ),
    ).rejects.toThrow(/invoice_settings_due_days_range/);
  });

  it("rejects a draft that has a number", async () => {
    await expect(
      withRollback(async (tx) => {
        await draft(tx, await customer(tx), { numberYear: 2099, numberSeq: 1 });
      }),
    ).rejects.toThrow(/invoices_number_iff_not_draft/);
  });

  it("rejects an issued invoice without a total", async () => {
    await expect(
      withRollback(async (tx) => {
        await issued(tx, await customer(tx), { totalCents: null });
      }),
    ).rejects.toThrow(/invoices_issued_complete/);
  });

  it("rejects a total of zero", async () => {
    await expect(
      withRollback(async (tx) => {
        await issued(tx, await customer(tx), { totalCents: 0 });
      }),
    ).rejects.toThrow(/invoices_total_positive/);
  });

  it("rejects a monthly invoice without a service month", async () => {
    await expect(
      withRollback(async (tx) => {
        await draft(tx, await customer(tx), { kind: "MONTHLY" });
      }),
    ).rejects.toThrow(/invoices_service_month_iff_monthly/);
  });

  it("rejects a service month that is not the first of the month", async () => {
    await expect(
      withRollback(async (tx) => {
        await draft(tx, await customer(tx), { kind: "MONTHLY", serviceMonth: day("2099-03-15") });
      }),
    ).rejects.toThrow(/invoices_service_month_first_day/);
  });

  it("rejects a void invoice without a void date", async () => {
    await expect(
      withRollback(async (tx) => {
        await issued(tx, await customer(tx), { status: "VOID" });
      }),
    ).rejects.toThrow(/invoices_void_iff_voided/);
  });

  it("allows only one live monthly invoice per customer and service month", async () => {
    await expect(
      withRollback(async (tx) => {
        const id = await customer(tx);
        const month = { kind: "MONTHLY" as const, serviceMonth: day("2099-04-01") };
        await draft(tx, id, month);
        await draft(tx, id, month);
      }),
    ).rejects.toThrow(
      /invoices_monthly_once_per_month|Unique constraint.*customerId.*serviceMonth/s,
    );
  });

  it("allows a new monthly invoice for the month when the earlier one is void", async () => {
    await withRollback(async (tx) => {
      const id = await customer(tx);
      const month = { kind: "MONTHLY" as const, serviceMonth: day("2099-05-01") };
      await issued(tx, id, { ...month, status: "VOID", voidedAt: new Date() });
      const second = await draft(tx, id, month);
      expect(second.id).toBeTruthy();
    });
  });

  it("rejects a line of zero", async () => {
    await expect(
      withRollback(async (tx) => {
        const inv = await draft(tx, await customer(tx));
        await tx.invoiceLine.create({
          data: {
            invoiceId: inv.id,
            sortOrder: 1,
            kind: "ONCE_OFF",
            description: "x",
            amountCents: 0,
          },
        });
      }),
    ).rejects.toThrow(/invoice_lines_amount_not_zero/);
  });

  it("rejects a negative line that is not an adjustment", async () => {
    await expect(
      withRollback(async (tx) => {
        const inv = await draft(tx, await customer(tx));
        await tx.invoiceLine.create({
          data: {
            invoiceId: inv.id,
            sortOrder: 1,
            kind: "SERVICE",
            description: "x",
            amountCents: -100,
          },
        });
      }),
    ).rejects.toThrow(/invoice_lines_negative_only_adjustment/);
  });

  it("allows a negative adjustment", async () => {
    await withRollback(async (tx) => {
      const inv = await draft(tx, await customer(tx));
      const line = await tx.invoiceLine.create({
        data: {
          invoiceId: inv.id,
          sortOrder: 1,
          kind: "ADJUSTMENT",
          description: "Discount",
          amountCents: -500,
        },
        select: { amountCents: true },
      });
      expect(line.amountCents).toBe(-500);
    });
  });

  it("rejects a late fee line that names no invoice", async () => {
    await expect(
      withRollback(async (tx) => {
        const inv = await draft(tx, await customer(tx));
        await tx.invoiceLine.create({
          data: {
            invoiceId: inv.id,
            sortOrder: 1,
            kind: "LATE_FEE",
            description: "Late payment fee",
            amountCents: 10000,
          },
        });
      }),
    ).rejects.toThrow(/invoice_lines_late_fee_target/);
  });

  it("rejects an empty line description", async () => {
    await expect(
      withRollback(async (tx) => {
        const inv = await draft(tx, await customer(tx));
        await tx.invoiceLine.create({
          data: {
            invoiceId: inv.id,
            sortOrder: 1,
            kind: "ONCE_OFF",
            description: "",
            amountCents: 100,
          },
        });
      }),
    ).rejects.toThrow(/invoice_lines_description_length/);
  });

  it("rejects a payment of zero", async () => {
    await expect(
      withRollback(async (tx) => {
        await tx.payment.create({
          data: {
            payerCustomerId: await customer(tx),
            receivedOn: day("2099-01-01"),
            amountCents: 0,
            recordedById: "staff",
          },
        });
      }),
    ).rejects.toThrow(/payments_amount_positive/);
  });

  it("rejects an allocation of zero", async () => {
    await expect(
      withRollback(async (tx) => {
        const id = await customer(tx);
        const inv = await issued(tx, id);
        const pay = await tx.payment.create({
          data: {
            payerCustomerId: id,
            receivedOn: day("2099-01-01"),
            amountCents: 100,
            recordedById: "staff",
          },
          select: { id: true },
        });
        await tx.paymentAllocation.create({
          data: { paymentId: pay.id, invoiceId: inv.id, amountCents: 0 },
        });
      }),
    ).rejects.toThrow(/payment_allocations_amount_positive/);
  });

  it("rejects a resolved payment report without a resolved date", async () => {
    await expect(
      withRollback(async (tx) => {
        const inv = await issued(tx, await customer(tx));
        await tx.paymentReport.create({
          data: { invoiceId: inv.id, paidOn: day("2099-01-01"), status: "CONFIRMED" },
        });
      }),
    ).rejects.toThrow(/payment_reports_resolved_iff_not_waiting/);
  });

  it("rejects an invoice counter below 1", async () => {
    await expect(
      withRollback((tx) => tx.invoiceCounter.create({ data: { year: 2098, lastSeq: 0 } })),
    ).rejects.toThrow(/invoice_counters_seq_positive/);
  });

  it("rejects two invoices with the same number", async () => {
    await expect(
      withRollback(async (tx) => {
        const id = await customer(tx);
        const numberSeq = randomInt(1, 2_000_000_000);
        await issued(tx, id, { numberSeq });
        await issued(tx, id, { numberSeq });
      }),
    ).rejects.toThrow(/invoices_numberYear_numberSeq_key|Unique constraint/);
  });

  it("rejects an invoice number with a year but no sequence", async () => {
    await expect(
      withRollback(async (tx) => {
        await issued(tx, await customer(tx), { numberSeq: null });
      }),
    ).rejects.toThrow(/invoices_number_pair/);
  });

  it("rejects an invoice number sequence below 1", async () => {
    await expect(
      withRollback(async (tx) => {
        await issued(tx, await customer(tx), { numberSeq: 0 });
      }),
    ).rejects.toThrow(/invoices_number_seq_positive/);
  });

  it("rejects a second allocation row for the same payment and invoice", async () => {
    await expect(
      withRollback(async (tx) => {
        const id = await customer(tx);
        const inv = await issued(tx, id);
        const pay = await tx.payment.create({
          data: {
            payerCustomerId: id,
            receivedOn: day("2099-01-01"),
            amountCents: 100,
            recordedById: "staff",
          },
          select: { id: true },
        });
        await tx.paymentAllocation.create({
          data: { paymentId: pay.id, invoiceId: inv.id, amountCents: 50 },
        });
        await tx.paymentAllocation.create({
          data: { paymentId: pay.id, invoiceId: inv.id, amountCents: 50 },
        });
      }),
    ).rejects.toThrow(/payment_allocations_paymentId_invoiceId_key|Unique constraint/);
  });

  it("rejects a line that names another invoice but is not a late fee", async () => {
    await expect(
      withRollback(async (tx) => {
        const id = await customer(tx);
        const overdue = await issued(tx, id);
        const inv = await draft(tx, id);
        await tx.invoiceLine.create({
          data: {
            invoiceId: inv.id,
            sortOrder: 1,
            kind: "SERVICE",
            description: "x",
            amountCents: 100,
            forInvoiceId: overdue.id,
          },
        });
      }),
    ).rejects.toThrow(/invoice_lines_for_invoice_ok/);
  });

  it("rejects a late fee charged against its own invoice", async () => {
    await expect(
      withRollback(async (tx) => {
        const inv = await draft(tx, await customer(tx));
        await tx.invoiceLine.create({
          data: {
            invoiceId: inv.id,
            sortOrder: 1,
            kind: "LATE_FEE",
            description: "Late payment fee",
            amountCents: 10000,
            forInvoiceId: inv.id,
          },
        });
      }),
    ).rejects.toThrow(/invoice_lines_for_invoice_ok/);
  });

  it("allows a late fee charged against another invoice", async () => {
    await withRollback(async (tx) => {
      const id = await customer(tx);
      const overdue = await issued(tx, id);
      const inv = await draft(tx, id);
      const line = await tx.invoiceLine.create({
        data: {
          invoiceId: inv.id,
          sortOrder: 1,
          kind: "LATE_FEE",
          description: "Late payment fee",
          amountCents: 10000,
          forInvoiceId: overdue.id,
        },
        select: { forInvoiceId: true },
      });
      expect(line.forInvoiceId).toBe(overdue.id);
    });
  });

  it("rejects a voided payment that does not say who voided it", async () => {
    await expect(
      withRollback(async (tx) => {
        await tx.payment.create({
          data: {
            payerCustomerId: await customer(tx),
            receivedOn: day("2099-01-01"),
            amountCents: 100,
            recordedById: "staff",
            voidedAt: new Date(),
          },
        });
      }),
    ).rejects.toThrow(/payments_void_pair/);
  });
});

// The portal's own database login (the ace_portal role) and the two row rules this module adds for it: it never
// sees a draft invoice, and it can add only a WAITING payment report for an ISSUED invoice. These need the
// 20261128120000_invoices_portal migration applied.
describe.skipIf(!dbTestsEnabled)("ace_portal row rules for invoices and payment reports", () => {
  const AS_PORTAL = `SET LOCAL ROLE "ace_portal"`;
  const RLS = /violates row-level security/i;
  const reportSql = (invoiceId: string, status: string, reference = "ZZ E2E ref") =>
    `insert into payment_reports ("id", "invoiceId", "paidOn", "reference", "status", "createdAt")
     values (gen_random_uuid(), '${invoiceId}', '2026-11-01', '${reference}', '${status}', now())`;

  it("cannot read a draft invoice, even by its id, but reads issued and void ones", async () => {
    await withRollback(async (tx) => {
      const c = await customer(tx);
      const d = await draft(tx, c);
      const i = await issued(tx, c);
      const v = await issued(tx, c, { status: "VOID", voidedAt: new Date() });
      await tx.$executeRawUnsafe(AS_PORTAL);
      const byId = async (id: string) =>
        (
          await tx.$queryRawUnsafe<{ id: string }[]>(
            `select "id" from invoices where "id" = '${id}'::uuid`,
          )
        ).length;
      expect(await byId(d.id)).toBe(0);
      expect(await byId(i.id)).toBe(1);
      expect(await byId(v.id)).toBe(1);
      // Reading everything shows no draft either.
      const all = await tx.$queryRawUnsafe<{ status: string }[]>(`select "status" from invoices`);
      expect(all.some((r) => r.status === "DRAFT")).toBe(false);
      await tx.$executeRawUnsafe(`RESET ROLE`);
    });
  });

  it("cannot read a draft invoice's lines or allocations, but reads an issued invoice's", async () => {
    await withRollback(async (tx) => {
      const c = await customer(tx);
      const d = await draft(tx, c);
      const i = await issued(tx, c);
      const pay = await tx.payment.create({
        data: {
          payerCustomerId: c,
          receivedOn: day("2099-01-01"),
          amountCents: 2000,
          recordedById: "staff",
        },
        select: { id: true },
      });
      for (const inv of [d, i]) {
        await tx.invoiceLine.create({
          data: {
            invoiceId: inv.id,
            sortOrder: 1,
            kind: "ONCE_OFF",
            description: "ZZ E2E line",
            amountCents: 1000,
          },
          select: { id: true },
        });
      }
      await tx.paymentAllocation.create({
        data: { paymentId: pay.id, invoiceId: d.id, amountCents: 500 },
        select: { id: true },
      });
      await tx.paymentAllocation.create({
        data: { paymentId: pay.id, invoiceId: i.id, amountCents: 500 },
        select: { id: true },
      });
      await tx.$executeRawUnsafe(AS_PORTAL);
      const count = async (table: string, invoiceId: string) =>
        (
          await tx.$queryRawUnsafe<{ id: string }[]>(
            `select "id" from ${table} where "invoiceId" = '${invoiceId}'::uuid`,
          )
        ).length;
      expect(await count("invoice_lines", d.id)).toBe(0);
      expect(await count("payment_allocations", d.id)).toBe(0);
      expect(await count("invoice_lines", i.id)).toBe(1);
      expect(await count("payment_allocations", i.id)).toBe(1);
      await tx.$executeRawUnsafe(`RESET ROLE`);
    });
  });

  it("can add a WAITING report for an issued invoice, and a 100 character reference", async () => {
    await withRollback(async (tx) => {
      const inv = await issued(tx, await customer(tx));
      await tx.$executeRawUnsafe(AS_PORTAL);
      await tx.$executeRawUnsafe(reportSql(inv.id, "WAITING", "x".repeat(100)));
      await tx.$executeRawUnsafe(`RESET ROLE`);
      expect(
        await tx.paymentReport.count({ where: { invoiceId: inv.id, status: "WAITING" } }),
      ).toBe(1);
    });
  });

  it("refuses a report that is not WAITING (the status rule, then the resolved rule)", async () => {
    for (const status of ["CONFIRMED", "DISMISSED"]) {
      await expect(
        withRollback(async (tx) => {
          const inv = await issued(tx, await customer(tx));
          await tx.$executeRawUnsafe(AS_PORTAL);
          await tx.$executeRawUnsafe(reportSql(inv.id, status));
        }),
        status,
      ).rejects.toThrow(/violates row-level security|payment_reports_resolved_iff_not_waiting/i);
    }
  });

  it("refuses a WAITING report for a draft, a void or a non-existent invoice", async () => {
    await expect(
      withRollback(async (tx) => {
        const d = await draft(tx, await customer(tx));
        await tx.$executeRawUnsafe(AS_PORTAL);
        await tx.$executeRawUnsafe(reportSql(d.id, "WAITING"));
      }),
    ).rejects.toThrow(RLS);
    await expect(
      withRollback(async (tx) => {
        const v = await issued(tx, await customer(tx), { status: "VOID", voidedAt: new Date() });
        await tx.$executeRawUnsafe(AS_PORTAL);
        await tx.$executeRawUnsafe(reportSql(v.id, "WAITING"));
      }),
    ).rejects.toThrow(RLS);
    await expect(
      withRollback(async (tx) => {
        await tx.$executeRawUnsafe(AS_PORTAL);
        await tx.$executeRawUnsafe(reportSql("00000000-0000-4000-8000-000000000000", "WAITING"));
      }),
    ).rejects.toThrow(RLS);
  });

  it("refuses a second WAITING report for the same invoice (one-waiting index)", async () => {
    await expect(
      withRollback(async (tx) => {
        const inv = await issued(tx, await customer(tx));
        await tx.$executeRawUnsafe(AS_PORTAL);
        await tx.$executeRawUnsafe(reportSql(inv.id, "WAITING"));
        await tx.$executeRawUnsafe(reportSql(inv.id, "WAITING"));
      }),
    ).rejects.toThrow(/payment_reports_one_waiting_per_invoice/);
  });

  it("refuses a reference longer than 100 characters, and a paid-on date before 2000", async () => {
    await expect(
      withRollback(async (tx) => {
        const inv = await issued(tx, await customer(tx));
        await tx.$executeRawUnsafe(AS_PORTAL);
        await tx.$executeRawUnsafe(reportSql(inv.id, "WAITING", "x".repeat(101)));
      }),
    ).rejects.toThrow(/payment_reports_reference_length/);
    await expect(
      withRollback(async (tx) => {
        const inv = await issued(tx, await customer(tx));
        await tx.$executeRawUnsafe(AS_PORTAL);
        await tx.$executeRawUnsafe(
          reportSql(inv.id, "WAITING").replace("'2026-11-01'", "'1999-12-31'"),
        );
      }),
    ).rejects.toThrow(/payment_reports_paid_on_sane/);
  });
});
