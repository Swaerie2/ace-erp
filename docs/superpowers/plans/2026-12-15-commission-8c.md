# Stage 8c: Manager Commission Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Work out the manager's commission from real client payments, in monthly statements the owner approves, pays and sends as a PDF. Owner only. The same migration also stores the UIF percentages on approved pay sheets (an 8b follow-up the owner asked for).

**Architecture:** A statement is one calendar month for one earner (today the one manager). A draft is computed live from payment allocations on issued invoices, the client's "brought in by" and the commission settings. Approve freezes the lines; database triggers enforce the same rules a second time. A payment that is later voided or unallocated is paid back as a negative line on the next draft (clawback). Same shape as the 8b pay sheet.

**Tech Stack:** Next.js 16, React 19, Prisma 7 (`@prisma/adapter-pg`) on Supabase Postgres, zod 4, vitest, Tailwind 4, `@react-pdf/renderer`.

**Spec:** `docs/superpowers/specs/2026-12-15-attendance-wages-design.md` (section "8c: Commission", and the Testing, Known limits and Go-live sections). Read it first. Where this plan differs from the spec, the "Rulings made while planning" section below says so and why.

## Global Constraints

- **Owner only.** Every admin page, action and route under `/wages/commission` calls `requireStaff(["OWNER"])` (directly or through `runOwner`); every core entry point calls `assertRole(actor, OWNER_ONLY)`. The manager has no commission page and must never receive "brought in by", a rate, a statement or an amount: `getCustomer` leaves `broughtById` out, and the brought-by audit line is written with `entityType: "commission_link"` so it never appears on the customer's activity tab.
- **Money is whole cents; rounding is half up, per line.** `commission = percentOf(base, rateBps)` (from `wages/math`). `base = allocated x (invoice total - late-fee lines) / invoice total`, half up (use BigInt for the product). A late fee never earns commission.
- **Rates are settings** (basis points; 100 = 1%): `managerMonthlyBps` 1500, `ownerFirstInvoiceBps` 1000, `onceOffBps` 1000, `firstYearMonths` 12. Typed as percent text with `percentToBps` / `bpsToPercent` (from `wages/math`). Each rate is kept between 0% and 50%; months between 1 and 60.
- **Earned only on money actually paid:** a payment allocation on an `ISSUED` invoice whose payment is not voided. Payments received in a calendar month are paid out on the 15th of the next month. A statement of month M takes every eligible allocation received on or before the last day of M that is not yet on an approved or paid statement (a late-recorded payment rolls forward and is never lost).
- **Rule by invoice** (spec rules): once-off invoice earns `onceOffBps`, any client; monthly invoice of a client a manager brought in earns `managerMonthlyBps` for the first `firstYearMonths` months counted from the client's earliest issued monthly invoice month; monthly invoice of an owner-brought client earns `ownerFirstInvoiceBps`, only on that client's earliest issued monthly invoice (every payment against it); anything else earns nothing. The earner is `Customer.broughtById`, or for an owner-brought client the setting `commissionManagerId`.
- **Draft computed live; approve freezes lines** (status goes to APPROVED first, then the lines are inserted; reopen sets DRAFT first, then deletes the lines). Mark paid takes a typed date. A paid statement is final. Reopen is allowed for an approved, unpaid statement only, and only when no later month of the same earner is approved or paid.
- **Advisory lock:** salt 11 (`lockCommission`, one global key) for approve, mark paid, reopen, the settings and "brought in by". Salts 6 to 10 are taken. Use the literal salt number in SQL. No code path takes the commission lock together with another lock.
- **Audit:** `commission.*` lines hold ids, counts, dates and fixed words only; never a name or an amount. The reopen reason is the one text the spec asks to keep.
- **Nothing is sent automatically.** The owner downloads the statement PDF and sends it.
- **Copy:** no em dashes or en dashes in UI text, PDFs, tests that assert copy, or docs. Plain words. No new packages.
- **Pages:** Next.js 16 differs from older versions; read the relevant docs under `node_modules/next/dist/docs/` before writing Next code (`apps/admin/AGENTS.md`). Server actions redirect OUTSIDE try/catch and only fixed notice codes go in the address bar. Server components carry no event handlers.
- **Tests:** database tests run only through `node scripts/test-db.mjs <files>` from `packages/core`, on the shared DEV database in rolled-back transactions, with made-up data only ("ZZ E2E", `@example.com`, dates in 2099). Never run `ACE_DB_TESTS=1 vitest` directly. Every commission DB test first calls `setCommission(tx, ...)` (Task 1 helper) so it never depends on the live settings row and never sees real dev payments (commission is off until a start date is set, and tests use 2099).
- **Windows:** use `npm.cmd` / `npx.cmd` or Git Bash. Stage files by explicit path. Never touch `.prettierrc.json` or `.gitattributes`. Commits end with the line `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- **Frozen Module 8b and invoice code:** do not change invoice, payment or pay-sheet behaviour. The only edits outside the new `commission` folder are the ones named in the File Structure table.

## Rulings made while planning (the owner may overrule any of them)

1. **No uniqueness on the allocation id of a line.** The spec says a payment allocation is unique across lines. But `allocatePayment` can add to an existing allocation later (same payment, same invoice), which would never earn on the extra money. Instead each line records `allocatedCents`, and the money still to be counted for an allocation is `allocation amount - sum of allocatedCents of its earlier lines`. Double counting is still impossible (that sum is subtracted), and a clawback line points at the line it reverses (`reversesLineId`, unique).
2. **A start date and a named earner switch commission on.** New settings `commissionManagerId` (the one manager who earns) and `commissionStartsOn` (a date). Until both are set, no statement is made and nothing earns. Payments received before the start date earn nothing. Without this, the first draft would include every payment ever recorded, and owner-brought historic clients would suddenly owe commission on old payments.
3. **Statements exist for the commission manager only in the screens.** The rules and queries are written for any earner (the earner is `broughtById ?? commissionManagerId`), but the "Brought in by" dropdown offers only the owner (empty) and active staff with the MANAGER role, and statements are opened for the commission manager. A second manager would need a small follow-up.
4. **Statements are approved in month order.** Approving month M is refused while an earlier month of the same earner is still a draft. A later draft does not list items that the earlier draft will take (its list starts after the end of the latest earlier draft month). Clawbacks show only on the earliest draft.
5. **Approving needs the month to be over** (today is after its last day). An empty month can be approved too (nothing to pay), so months can always be closed in order. A negative total is allowed (it means the manager owes ACE; the PDF and page say "Owed back to ACE").
6. **"Earliest monthly invoice" means earliest issued** (`ISSUED`, not a draft and not void) monthly invoice by service month.
7. **Paid date** must be on or after the last day of the statement's month and not in the future.
9. **UIF percentages are frozen on approved pay sheets** (the owner asked for this 8b follow-up in the same migration). `pay_sheets` gets two nullable columns, written at approval and cleared on reopen. A sheet approved before the migration has none, so it keeps showing the current setting (nothing live had been approved yet).
8. **Months open by themselves.** When the owner opens the commission page, every month from the start date to this month (at most the last 36) gets a draft statement for the commission manager. There is no "open an older month" form; payments from before the first opened month roll into it.

## Notes for the controller (not for the implementers)

- After Task 1 is reviewed, show the owner the migration SQL and apply `20261217120000_commission` to the dev database only with their yes (then run the protection test). No implementer applies a migration.
- A real browser check of the commission screens (and the "Brought in by" card) writes to the shared dev database: ask the owner first, use made-up data only ("ZZ E2E"), and remember that a statement can never be deleted (the commission start date and manager stay off after the check, and the test customer is anonymised).
- Collected at the end for the owner: the "Rulings made while planning" list, the deferred minors, and the go-live list (apply the 8c migration and the earlier waiting ones to live; set the commission manager and start date; mark the manager's clients under "Brought in by"; check the first draft before approving).

## File Structure

| File | Responsibility |
|---|---|
| `packages/core/prisma/schema.prisma` (modify) | `Customer.broughtById`, six `WagesSettings` columns, two UIF columns on `PaySheet`, `CommissionStatement`, `CommissionLine`, two enums, back-relations on `StaffUser`, `Customer`, `Invoice` |
| `packages/core/prisma/migrations/20261217120000_commission/migration.sql` (create) | Tables, columns, CHECKs, RLS, REVOKEs, three guard triggers |
| `packages/core/src/commission/config.ts` (create) | Limits and defaults |
| `packages/core/src/commission/labels.ts` (create) | Rule words, status words, message sentences (no imports) |
| `packages/core/src/commission/months.ts` (create) | Pure month maths (start, end, pay date, label, months between) |
| `packages/core/src/commission/math.ts` (create) | `allocatedBase`, `chooseRule` (pure) |
| `packages/core/src/commission/schemas.ts` (create) | zod schemas for settings, mark paid, reopen, brought by |
| `packages/core/src/commission/store.ts` (create) | `CommissionStore`, `lockCommission`, `logCommissionEvent` |
| `packages/core/src/commission/settings.ts` (create) | Read and update the commission settings; list managers |
| `packages/core/src/commission/brought-by.ts` (create) | Get and set a customer's "brought in by" (owner only) |
| `packages/core/src/commission/draft.ts` (create) | The live draft: eligible items and clawbacks |
| `packages/core/src/commission/statement.ts` (create) | Views, `loadCommissionStatement`, `getCommissionStatement`, `ensureCommissionStatements`, `listCommissionStatements`, `commissionApproveBlocker` |
| `packages/core/src/commission/scene.ts` (create) | Shared set-up for the commission database tests |
| `packages/core/src/commission/lifecycle.ts` (create) | Approve, mark paid, reopen |
| `packages/core/src/commission/documents.ts` (create) | Statement PDF data and file name |
| `packages/core/src/commission/test-helpers.ts` (create) | Made-up rows for the DB tests |
| `packages/core/src/commission/index.ts` (create) | Exports |
| `packages/core/src/index.ts` (modify) | `export * from "./commission"` |
| `packages/core/src/customers/customers.ts` (modify) | `getCustomer` omits `broughtById` |
| `packages/core/src/customers/privacy-coverage.test.ts` (modify) | Classify every new column |
| `packages/core/src/wages/sheet.ts` and `lifecycle.ts` (modify), `wages/uif-freeze.db.test.ts` (create) | Approved sheets show the UIF percentages they were approved with |
| `packages/core/src/wages/documents.ts` (modify) | Export `businessOf` (loosened parameter type) |
| `packages/ui/src/commission-pdf.tsx` (create) + `packages/ui/package.json` (modify) | Statement PDF layout, `./commission-pdf` export |
| `apps/admin/src/lib/commission-notice.ts` and `.test.ts` (create) | Fixed notice codes and texts for the commission sentences |
| `apps/admin/src/app/(staff)/wages/run.ts` (modify) | `runOwner` takes an optional notice mapper (default unchanged) |
| `apps/admin/src/lib/commission-pdf.ts` (create) | `renderCommissionStatementPdf` |
| `apps/admin/src/app/(staff)/wages/wages-nav.tsx` (modify) | "Commission" link |
| `apps/admin/src/app/(staff)/wages/settings/{page,actions}.tsx` (modify) | Commission settings form |
| `apps/admin/src/app/(staff)/wages/commission/page.tsx` (create) | Statement list (opens the months, shows each status and total) |
| `apps/admin/src/app/(staff)/wages/commission/[statementId]/{page.tsx,actions.ts,pdf/route.ts}` (create) | Statement page, actions (approve, mark paid, reopen), PDF route |
| `apps/admin/src/app/(staff)/customers/actions.ts` (modify) | `setBroughtByAction` (owner only) |
| `apps/admin/src/app/(staff)/customers/[id]/{page.tsx,brought-by-card.tsx}` | "Brought in by" card, owner only |
| `apps/admin/src/app/(staff)/customers/commission-owner-only.test.ts` (create) | Guards that commission functions are used in the owner's places only |
| `docs/ARCHITECTURE.md` (modify) | "Module 8c: Commission" section |

---

### Task 1: Schema, migration, protection test, privacy classes

**Files:**
- Modify: `packages/core/prisma/schema.prisma`
- Create: `packages/core/prisma/migrations/20261217120000_commission/migration.sql`
- Create: `packages/core/src/commission/test-helpers.ts`
- Create: `packages/core/src/commission/protection.db.test.ts`
- Modify: `packages/core/src/customers/privacy-coverage.test.ts`

**Interfaces:**
- Produces (used by every later task): Prisma models `CommissionStatement`, `CommissionLine`; enums `CommissionRule`, `CommissionStatementStatus`; `Customer.broughtById`; `WagesSettings.managerMonthlyBps | ownerFirstInvoiceBps | onceOffBps | firstYearMonths | commissionManagerId | commissionStartsOn`; test helpers `makeManagerUser`, `makeStatementRow`, `makeLineRow`, `setCommission`.

**Do NOT apply the migration to any database.** The controller applies it with the owner's yes. The protection test needs it applied, so in this task you write it, run `prisma generate`, typecheck, and run the privacy test; the controller runs the protection test after applying.

- [ ] **Step 1: Add the schema**

In `packages/core/prisma/schema.prisma`:

1. In `model StaffUser`, add after `lastLoginAt`:

```prisma
  /// Module 8c: clients this person brought in (commission).
  broughtCustomers     Customer[]            @relation("CustomerBroughtBy")
  commissionStatements CommissionStatement[]
  commissionSettings   WagesSettings[]       @relation("CommissionManager")
```

2. In `model Customer`, add after `billingTiming` line:

```prisma
  /// Module 8c: the staff member who brought this client in, for commission. Empty = the owner. Owner only:
  /// `getCustomer` leaves it out, so the manager never receives it.
  broughtById         String?         @db.Uuid
```

and, with the other relations (after `payments       Payment[]`):

```prisma
  broughtBy       StaffUser?       @relation("CustomerBroughtBy", fields: [broughtById], references: [id], onDelete: Restrict)
  commissionLines CommissionLine[]
```

and add `@@index([broughtById])` next to the other `@@index` lines of `Customer`.

3. In `model Invoice`, add with the other relations (after `links        InvoiceLink[]`):

```prisma
  commissionLines CommissionLine[]
```

4. In `model WagesSettings`, add after `uifReference`:

```prisma
  /// Module 8c: rates in basis points (100 = 1%).
  managerMonthlyBps    Int       @default(1500)
  ownerFirstInvoiceBps Int       @default(1000)
  onceOffBps           Int       @default(1000)
  /// A manager-brought client earns the monthly rate for this many months from its first monthly invoice.
  firstYearMonths      Int       @default(12)
  /// The one staff member who earns commission. Empty = commission is off.
  commissionManagerId  String?   @db.Uuid
  /// Payments received before this date earn nothing. Empty = commission is off.
  commissionStartsOn   DateTime? @db.Date
```

and the relation line (after `updatedById`):

```prisma
  commissionManager StaffUser? @relation("CommissionManager", fields: [commissionManagerId], references: [id], onDelete: Restrict)
```

5. In `model PaySheet`, add after `paidById`:

```prisma
  /// UIF percentages (basis points) frozen when the sheet is approved. Empty on a draft, and on a sheet approved
  /// before these columns existed (the current setting is shown then).
  uifEmployeeBps Int?
  uifEmployerBps Int?
```

6. Append at the end of the file:

```prisma
enum CommissionStatementStatus {
  DRAFT
  APPROVED
  PAID
}

enum CommissionRule {
  MANAGER_MONTHLY
  OWNER_FIRST_INVOICE
  ONCE_OFF
  CLAWBACK
}

/// Module 8c: one calendar month of commission for one earner. A draft is computed live; approving writes the
/// frozen lines. Never deleted (a database trigger). The month is the first day; the pay date is the 15th of the
/// next month (CHECKs in the SQL migration).
model CommissionStatement {
  id           String                    @id @default(uuid()) @db.Uuid
  staffUserId  String                    @db.Uuid
  month        DateTime                  @db.Date
  payDate      DateTime                  @db.Date
  status       CommissionStatementStatus @default(DRAFT)
  approvedAt   DateTime?
  approvedById String?
  paidOn       DateTime?                 @db.Date
  paidById     String?
  createdAt    DateTime                  @default(now())
  updatedAt    DateTime                  @updatedAt

  staffUser StaffUser        @relation(fields: [staffUserId], references: [id], onDelete: Restrict)
  lines     CommissionLine[]

  @@unique([staffUserId, month])
  @@map("commission_statements")
}

/// Written only when the statement is approved (frozen). `paymentAllocationId` has no foreign key on purpose:
/// the allocation row may later be removed (unallocated) and the line must stay. A clawback line has no
/// allocation id and points at the line it reverses; its amounts are negative.
model CommissionLine {
  id                  String         @id @default(uuid()) @db.Uuid
  statementId         String         @db.Uuid
  rule                CommissionRule
  paymentAllocationId String?        @db.Uuid
  customerId          String         @db.Uuid
  invoiceId           String         @db.Uuid
  /// The date the payment was received (for a clawback: the date of the line it reverses).
  receivedOn          DateTime       @db.Date
  /// The money counted by this line (negative for a clawback).
  allocatedCents      Int
  /// allocatedCents scaled down to leave out late-fee lines.
  baseCents           Int
  rateBps             Int
  commissionCents     Int
  reversesLineId      String?        @unique @db.Uuid
  createdAt           DateTime       @default(now())

  statement  CommissionStatement @relation(fields: [statementId], references: [id], onDelete: Restrict)
  customer   Customer            @relation(fields: [customerId], references: [id], onDelete: Restrict)
  invoice    Invoice             @relation(fields: [invoiceId], references: [id], onDelete: Restrict)
  reverses   CommissionLine?     @relation("LineReversal", fields: [reversesLineId], references: [id], onDelete: Restrict)
  reversedBy CommissionLine?     @relation("LineReversal")

  /// One line per allocation per statement (clawbacks have no allocation id, so many are allowed).
  @@unique([statementId, paymentAllocationId])
  @@index([paymentAllocationId])
  @@index([customerId])
  @@index([invoiceId])
  @@map("commission_lines")
}
```

Run `npx.cmd prisma format` from `packages/core` (it only realigns), then `npm.cmd run db:generate -w @ace/core` (the repo's generate script; check `packages/core/package.json` for the exact name).

- [ ] **Step 2: Write the migration**

Create `packages/core/prisma/migrations/20261217120000_commission/migration.sql` with exactly:

```sql
-- Commission (stage 8c): who brought a client in, the commission settings, monthly statements and their frozen lines.

-- CreateEnum
CREATE TYPE "CommissionStatementStatus" AS ENUM ('DRAFT', 'APPROVED', 'PAID');

-- CreateEnum
CREATE TYPE "CommissionRule" AS ENUM ('MANAGER_MONTHLY', 'OWNER_FIRST_INVOICE', 'ONCE_OFF', 'CLAWBACK');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "broughtById" UUID;

-- AlterTable
ALTER TABLE "wages_settings" ADD COLUMN     "commissionManagerId" UUID,
ADD COLUMN     "commissionStartsOn" DATE,
ADD COLUMN     "firstYearMonths" INTEGER NOT NULL DEFAULT 12,
ADD COLUMN     "managerMonthlyBps" INTEGER NOT NULL DEFAULT 1500,
ADD COLUMN     "onceOffBps" INTEGER NOT NULL DEFAULT 1000,
ADD COLUMN     "ownerFirstInvoiceBps" INTEGER NOT NULL DEFAULT 1000;

-- AlterTable
ALTER TABLE "pay_sheets" ADD COLUMN     "uifEmployeeBps" INTEGER,
ADD COLUMN     "uifEmployerBps" INTEGER;

-- CreateTable
CREATE TABLE "commission_statements" (
    "id" UUID NOT NULL,
    "staffUserId" UUID NOT NULL,
    "month" DATE NOT NULL,
    "payDate" DATE NOT NULL,
    "status" "CommissionStatementStatus" NOT NULL DEFAULT 'DRAFT',
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "paidOn" DATE,
    "paidById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "commission_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_lines" (
    "id" UUID NOT NULL,
    "statementId" UUID NOT NULL,
    "rule" "CommissionRule" NOT NULL,
    "paymentAllocationId" UUID,
    "customerId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "receivedOn" DATE NOT NULL,
    "allocatedCents" INTEGER NOT NULL,
    "baseCents" INTEGER NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "commissionCents" INTEGER NOT NULL,
    "reversesLineId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "commission_statements_staffUserId_month_key" ON "commission_statements"("staffUserId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "commission_lines_reversesLineId_key" ON "commission_lines"("reversesLineId");

-- CreateIndex
CREATE UNIQUE INDEX "commission_lines_statementId_paymentAllocationId_key" ON "commission_lines"("statementId", "paymentAllocationId");

-- CreateIndex
CREATE INDEX "commission_lines_paymentAllocationId_idx" ON "commission_lines"("paymentAllocationId");

-- CreateIndex
CREATE INDEX "commission_lines_customerId_idx" ON "commission_lines"("customerId");

-- CreateIndex
CREATE INDEX "commission_lines_invoiceId_idx" ON "commission_lines"("invoiceId");

-- CreateIndex
CREATE INDEX "customers_broughtById_idx" ON "customers"("broughtById");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_broughtById_fkey" FOREIGN KEY ("broughtById") REFERENCES "staff_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wages_settings" ADD CONSTRAINT "wages_settings_commissionManagerId_fkey" FOREIGN KEY ("commissionManagerId") REFERENCES "staff_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_staffUserId_fkey" FOREIGN KEY ("staffUserId") REFERENCES "staff_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "commission_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_reversesLineId_fkey" FOREIGN KEY ("reversesLineId") REFERENCES "commission_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Protections and rules (same pattern as the earlier migrations)
-- ---------------------------------------------------------------------------
ALTER TABLE "commission_statements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "commission_lines" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['commission_statements', 'commission_lines'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- The portal login (ace_portal) gets NO grant on these tables, and no grant on customers."broughtById"
-- (its customer grants are column by column): commission is owner only.

ALTER TABLE "wages_settings" ADD CONSTRAINT "wages_settings_commission_rates" CHECK (
  "managerMonthlyBps" BETWEEN 0 AND 5000 AND "ownerFirstInvoiceBps" BETWEEN 0 AND 5000 AND "onceOffBps" BETWEEN 0 AND 5000
);
ALTER TABLE "wages_settings" ADD CONSTRAINT "wages_settings_first_year" CHECK ("firstYearMonths" BETWEEN 1 AND 60);

ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_uif_range" CHECK (
  ("uifEmployeeBps" IS NULL OR "uifEmployeeBps" BETWEEN 0 AND 1000)
  AND ("uifEmployerBps" IS NULL OR "uifEmployerBps" BETWEEN 0 AND 1000)
);

ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_month_shape" CHECK (EXTRACT(DAY FROM "month") = 1);
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_pay_date" CHECK (
  "payDate" = ("month" + interval '1 month' + interval '14 days')::date
);
ALTER TABLE "commission_statements" ADD CONSTRAINT "commission_statements_status_shape" CHECK (
  ("status" = 'DRAFT' AND "approvedAt" IS NULL AND "approvedById" IS NULL AND "paidOn" IS NULL AND "paidById" IS NULL)
  OR ("status" = 'APPROVED' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "paidOn" IS NULL AND "paidById" IS NULL)
  OR ("status" = 'PAID' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "paidOn" IS NOT NULL AND "paidById" IS NOT NULL)
);

ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_rate" CHECK ("rateBps" BETWEEN 0 AND 10000);
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_clawback_shape" CHECK (
  ("rule" = 'CLAWBACK' AND "reversesLineId" IS NOT NULL AND "paymentAllocationId" IS NULL)
  OR ("rule" <> 'CLAWBACK' AND "reversesLineId" IS NULL AND "paymentAllocationId" IS NOT NULL)
);
ALTER TABLE "commission_lines" ADD CONSTRAINT "commission_lines_amounts" CHECK (
  ("rule" = 'CLAWBACK' AND "allocatedCents" < 0 AND "baseCents" <= 0 AND "commissionCents" <= 0)
  OR ("rule" <> 'CLAWBACK' AND "allocatedCents" > 0 AND "baseCents" >= 0 AND "baseCents" <= "allocatedCents" AND "commissionCents" >= 0)
);

-- A statement is never deleted, a paid one is final, and its month never changes.
CREATE FUNCTION commission_statements_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'commission statements cannot be deleted';
  END IF;
  IF OLD."status" = 'PAID' THEN
    RAISE EXCEPTION 'a paid commission statement is final';
  END IF;
  IF NEW."month" <> OLD."month" OR NEW."payDate" <> OLD."payDate" OR NEW."staffUserId" <> OLD."staffUserId" THEN
    RAISE EXCEPTION 'the month and the earner of a commission statement cannot change';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'PAID' THEN
    RAISE EXCEPTION 'a commission statement must be approved before it is paid';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER commission_statements_guard
  BEFORE UPDATE OR DELETE ON "commission_statements"
  FOR EACH ROW EXECUTE FUNCTION commission_statements_guard();

-- Frozen lines: written only while the statement is APPROVED (just after approval), never changed, removed
-- only once the statement is back to DRAFT (reopen).
CREATE FUNCTION commission_lines_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE statement_status "CommissionStatementStatus";
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'commission lines are frozen and cannot be changed';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "status" INTO statement_status FROM "commission_statements" WHERE "id" = NEW."statementId";
    IF statement_status IS DISTINCT FROM 'APPROVED' THEN
      RAISE EXCEPTION 'commission lines can only be written while a statement is being approved';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "status" INTO statement_status FROM "commission_statements" WHERE "id" = OLD."statementId";
  IF statement_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'commission lines can only be removed when the statement is reopened';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER commission_lines_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "commission_lines"
  FOR EACH ROW EXECUTE FUNCTION commission_lines_guard();
```

Then verify the SQL against what Prisma would generate, WITHOUT touching any database: from `packages/core` run

```bash
git show main:packages/core/prisma/schema.prisma > ../../.superpowers/old-schema.prisma
npx.cmd prisma migrate diff --from-schema-datamodel ../../.superpowers/old-schema.prisma --to-schema-datamodel prisma/schema.prisma --script
```

(If this repo's Prisma 7 CLI wants a config file, follow the error message; the command must not connect to a database.) The output must match the `CREATE TYPE`, `ALTER TABLE ... ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX` and `ADD FOREIGN KEY` parts of the file above, apart from comment lines and order. Report every difference; fix the SQL file if the difference is a name or type slip (never the CHECK or trigger part). Delete `.superpowers/old-schema.prisma` afterwards (it is git-ignored scratch).

- [ ] **Step 3: Test helpers**

Create `packages/core/src/commission/test-helpers.ts`:

```ts
// Made-up rows for the commission tests, written inside the test's rolled-back transaction.

import { randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { monthFor } from "./months";

type Tx = Prisma.TransactionClient;

/** A made-up staff user (a manager unless told otherwise). */
export async function makeManagerUser(
  tx: Tx,
  role: "MANAGER" | "OWNER" | "CREW" = "MANAGER",
): Promise<{ id: string; name: string }> {
  const id = randomUUID();
  const name = `ZZ E2E ${role} ${id.slice(0, 6)}`;
  await tx.staffUser.create({
    data: { id, email: `zz.${id.slice(0, 8)}@example.com`, name, role },
    select: { id: true },
  });
  return { id, name };
}

/**
 * Turns commission on for a test: names the earner and sets a start date (default 1 January 2099, so no real
 * payment ever counts) and the standard rates unless changed.
 */
export async function setCommission(
  tx: Tx,
  over: Partial<{
    managerId: string | null;
    startsOn: string | null;
    managerMonthlyBps: number;
    ownerFirstInvoiceBps: number;
    onceOffBps: number;
    firstYearMonths: number;
  }> = {},
): Promise<void> {
  const startsOn = over.startsOn === undefined ? "2099-01-01" : over.startsOn;
  await tx.wagesSettings.update({
    where: { id: "singleton" },
    data: {
      commissionManagerId: over.managerId ?? null,
      commissionStartsOn: startsOn === null ? null : fromDateString(startsOn),
      managerMonthlyBps: over.managerMonthlyBps ?? 1500,
      ownerFirstInvoiceBps: over.ownerFirstInvoiceBps ?? 1000,
      onceOffBps: over.onceOffBps ?? 1000,
      firstYearMonths: over.firstYearMonths ?? 12,
    },
    select: { id: true },
  });
}

/** A draft statement row for the month that holds `date` (default March 2099). */
export async function makeStatementRow(
  tx: Tx,
  staffUserId: string,
  date = "2099-03-01",
  over: Partial<Prisma.CommissionStatementUncheckedCreateInput> = {},
): Promise<{ id: string; month: string; end: string; payDate: string }> {
  const m = monthFor(date);
  const row = await tx.commissionStatement.create({
    data: {
      id: randomUUID(),
      staffUserId,
      month: fromDateString(m.start),
      payDate: fromDateString(m.payDate),
      ...over,
    },
    select: { id: true },
  });
  return { id: row.id, month: m.start, end: m.end, payDate: m.payDate };
}

/** A frozen-style line row (the caller makes sure the statement is APPROVED when it is inserted). */
export async function makeLineRow(
  tx: Tx,
  statementId: string,
  customerId: string,
  invoiceId: string,
  over: Partial<Prisma.CommissionLineUncheckedCreateInput> = {},
): Promise<{ id: string }> {
  return tx.commissionLine.create({
    data: {
      statementId,
      rule: "ONCE_OFF",
      paymentAllocationId: randomUUID(),
      customerId,
      invoiceId,
      receivedOn: fromDateString("2099-03-05"),
      allocatedCents: 100000,
      baseCents: 100000,
      rateBps: 1000,
      commissionCents: 10000,
      ...over,
    },
    select: { id: true },
  });
}

/** Approves a draft statement row (status and approver in one statement, as the check requires). */
export async function approveRow(tx: Tx, id: string): Promise<void> {
  await tx.commissionStatement.update({
    where: { id },
    data: { status: "APPROVED", approvedAt: new Date(), approvedById: "ZZ E2E" },
    select: { id: true },
  });
}
```

(`setCommission({ managerId })` names the earner; `startsOn: null` leaves the start date empty, which switches commission off.) The file imports `./months`, which Task 2 creates; to keep Task 1 compiling, create `packages/core/src/commission/months.ts` now with the full content given in Task 2 Step 3, and in Task 2 you only add its test.

- [ ] **Step 4: Protection test**

Create `packages/core/src/commission/protection.db.test.ts`:

```ts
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
        data: { status: "PAID", approvedAt: new Date(), approvedById: "ZZ E2E", paidOn: new Date("2099-04-15"), paidById: "ZZ E2E" },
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
    await refusedBy(/commission_lines_statementId_paymentAllocationId_key|Unique constraint/, async (tx) => {
      const { statement, customerId, invoiceId } = await setup(tx);
      await approveRow(tx, statement.id);
      const same = { paymentAllocationId: randomUUID() };
      await makeLineRow(tx, statement.id, customerId, invoiceId, same);
      await makeLineRow(tx, statement.id, customerId, invoiceId, same);
    });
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
```

- [ ] **Step 5: Privacy coverage records**

In `packages/core/src/customers/privacy-coverage.test.ts`:

1. In `CUSTOMER`, add after `billingTiming`:

```ts
  broughtById:
    "kept: staff id of who brought the client in (commission), a staff fact and not personal data about the client",
```

2a. In `PAY_SHEET`, add after `paidById`:

```ts
  uifEmployeeBps: "kept: whole number, the UIF percentage frozen at approval",
  uifEmployerBps: "kept: whole number, the UIF percentage frozen at approval",
```

2. In `WAGES_SETTINGS`, add after `uifReference`:

```ts
  managerMonthlyBps: "kept: whole number setting",
  ownerFirstInvoiceBps: "kept: whole number setting",
  onceOffBps: "kept: whole number setting",
  firstYearMonths: "kept: whole number setting",
  commissionManagerId: "kept: staff id of the manager who earns commission, a business setting",
  commissionStartsOn: "kept: date commission starts counting, a business setting",
```

3. After `PAY_ADJUSTMENT` add:

```ts
// Module 8c: commission. Staff pay data about the manager; it names a customer only through ids.
const COMMISSION_STATEMENT: Record<string, Rule> = {
  id: "kept: identifier",
  staffUserId: "kept: staff id of the earner, not about the customer",
  month: "kept: first day of the month the statement is for",
  payDate: "kept: date the commission is paid",
  status: "kept: enum (draft, approved, paid)",
  approvedAt: "kept: timestamp",
  approvedById: "kept: staff id, not about the customer",
  paidOn: "kept: date the statement was paid",
  paidById: "kept: staff id, not about the customer",
  createdAt: "kept: timestamp",
  updatedAt: "kept: timestamp",
};

const COMMISSION_LINE: Record<string, Rule> = {
  id: "kept: identifier",
  statementId: "kept: identifier",
  rule: "kept: enum (which commission rule applied)",
  paymentAllocationId: "kept: identifier of the payment part, no name or contact detail",
  customerId: "kept: identifier, the name is read from the customer at display time",
  invoiceId: "kept: identifier",
  receivedOn: "kept: date a payment was received",
  allocatedCents: "kept: money amount, staff pay data",
  baseCents: "kept: money amount, staff pay data",
  rateBps: "kept: whole number, the rate that applied",
  commissionCents: "kept: money amount, staff pay data",
  reversesLineId: "kept: identifier",
  createdAt: "kept: timestamp",
};
```

4. In the `describe("personal data coverage", ...)` list, after the pay adjustments `check(...)` line, add:

```ts
  check("commission statements", Prisma.CommissionStatementScalarFieldEnum, COMMISSION_STATEMENT);
  check("commission lines", Prisma.CommissionLineScalarFieldEnum, COMMISSION_LINE);
```

(The existing `check` for wages settings and customers already points at `WAGES_SETTINGS` and `CUSTOMER`.)

- [ ] **Step 6: Checks**

Run, from `packages/core`: `npx.cmd vitest run src/customers/privacy-coverage.test.ts` (must pass). From the repo root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check` (run `npx.cmd prettier --write` on the files you created or changed; never on `.prettierrc.json`). Do not run the protection test (the migration is not applied yet).

- [ ] **Step 7: Commit**

```bash
git add packages/core/prisma/schema.prisma packages/core/prisma/migrations/20261217120000_commission/migration.sql packages/core/src/commission/test-helpers.ts packages/core/src/commission/months.ts packages/core/src/commission/protection.db.test.ts packages/core/src/customers/privacy-coverage.test.ts
git commit -m "feat(commission): schema, migration and protection test for stage 8c"
```

---

### Task 2: Pure code (config, labels, months, math, schemas)

**Files:**
- Create: `packages/core/src/commission/config.ts`, `labels.ts`, `months.ts` (already created in Task 1), `math.ts`, `schemas.ts`
- Test: `months.test.ts`, `math.test.ts`, `schemas.test.ts` (same folder)

**Interfaces:**
- Consumes: `percentOf`, `percentToBps`, `bpsToPercent` from `../wages/math`; `isValidDateString` from `../quotes/reference`.
- Produces: `monthFor(date): CommissionMonth`, `previousMonth`, `nextMonth`, `isMonthStart`, `monthLabel`, `monthsBetween`; `allocatedBase(allocated, total, lateFee)`; `chooseRule(input): RuleChoice | null`; `commissionSettingsSchema`, `markPaidSchema`, `reopenSchema`, `setBroughtBySchema`; `COMMISSION_MESSAGES`, `COMMISSION_RULE_WORDS`, `COMMISSION_STATUS_WORDS`.

- [ ] **Step 1: Write the failing tests**

`packages/core/src/commission/months.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  isMonthStart,
  monthFor,
  monthLabel,
  monthsBetween,
  nextMonth,
  previousMonth,
} from "./months";

describe("monthFor", () => {
  it("gives the first and last day and the 15th of the next month", () => {
    expect(monthFor("2099-03-17")).toEqual({
      start: "2099-03-01",
      end: "2099-03-31",
      payDate: "2099-04-15",
    });
  });
  it("handles February in a normal year and a leap year", () => {
    expect(monthFor("2099-02-10").end).toBe("2099-02-28");
    expect(monthFor("2096-02-10").end).toBe("2096-02-29");
  });
  it("pays a December month in January of the next year", () => {
    expect(monthFor("2099-12-31")).toEqual({
      start: "2099-12-01",
      end: "2099-12-31",
      payDate: "2100-01-15",
    });
  });
});

describe("previousMonth and nextMonth", () => {
  it("steps over a year end", () => {
    expect(previousMonth(monthFor("2100-01-05")).start).toBe("2099-12-01");
    expect(nextMonth(monthFor("2099-12-05")).start).toBe("2100-01-01");
  });
});

describe("isMonthStart", () => {
  it("accepts only the first day of a real month", () => {
    expect(isMonthStart("2099-03-01")).toBe(true);
    expect(isMonthStart("2099-03-02")).toBe(false);
    expect(isMonthStart("2099-13-01")).toBe(false);
    expect(isMonthStart("nope")).toBe(false);
  });
});

describe("monthLabel and monthsBetween", () => {
  it("writes the month in words", () => {
    expect(monthLabel({ start: "2099-03-01" })).toBe("March 2099");
  });
  it("counts whole months between two dates", () => {
    expect(monthsBetween("2099-01-01", "2099-01-01")).toBe(0);
    expect(monthsBetween("2099-01-01", "2099-12-01")).toBe(11);
    expect(monthsBetween("2099-01-01", "2100-01-01")).toBe(12);
    expect(monthsBetween("2099-03-01", "2099-01-01")).toBe(-2);
  });
});
```

`packages/core/src/commission/math.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { allocatedBase, chooseRule, type RuleInput } from "./math";

describe("allocatedBase", () => {
  it("is the whole amount when there is no late fee", () => {
    expect(allocatedBase(100000, 100000, 0)).toBe(100000);
  });
  it("leaves the late fee out in proportion, half up", () => {
    // 100000 x 100000 / 105000 = 95238.09...
    expect(allocatedBase(100000, 105000, 5000)).toBe(95238);
    // 50000 x 100000 / 105000 = 47619.04...
    expect(allocatedBase(50000, 105000, 5000)).toBe(47619);
  });
  it("rounds an exact half up", () => {
    // 2 x 1 / 4 = 0.5 -> 1
    expect(allocatedBase(2, 4, 3)).toBe(1);
  });
  it("is zero when nothing is left after the late fee or the total is not positive", () => {
    expect(allocatedBase(1000, 5000, 5000)).toBe(0);
    expect(allocatedBase(1000, 0, 0)).toBe(0);
  });
  it("does not overflow on big amounts", () => {
    expect(allocatedBase(2_000_000_000, 2_000_000_000, 1)).toBe(1_999_999_999);
  });
});

const RATES = { managerMonthlyBps: 1500, ownerFirstInvoiceBps: 1000, onceOffBps: 1000, firstYearMonths: 12 };
const M = "11111111-1111-4111-8111-111111111111";
const X = "22222222-2222-4222-8222-222222222222";
const FIRST = { invoiceId: "inv-first", month: "2099-01-01" };

const base = (over: Partial<RuleInput>): RuleInput => ({
  invoiceKind: "MONTHLY",
  invoiceId: "inv-first",
  serviceMonth: "2099-01-01",
  broughtById: null,
  commissionManagerId: M,
  firstMonthly: FIRST,
  rates: RATES,
  ...over,
});

describe("chooseRule: once-off", () => {
  it("earns the once-off rate for an owner-brought client, for the commission manager", () => {
    expect(chooseRule(base({ invoiceKind: "ONCE_OFF", serviceMonth: null, firstMonthly: null }))).toEqual({
      rule: "ONCE_OFF",
      earnerId: M,
      bps: 1000,
    });
  });
  it("earns the brought-in-by person for their own client", () => {
    expect(
      chooseRule(base({ invoiceKind: "ONCE_OFF", serviceMonth: null, firstMonthly: null, broughtById: X })),
    ).toEqual({ rule: "ONCE_OFF", earnerId: X, bps: 1000 });
  });
});

describe("chooseRule: manager-brought monthly client", () => {
  it("earns the monthly rate in the first month and the eleventh month after", () => {
    expect(chooseRule(base({ broughtById: M }))).toEqual({ rule: "MANAGER_MONTHLY", earnerId: M, bps: 1500 });
    expect(chooseRule(base({ broughtById: M, invoiceId: "inv-12", serviceMonth: "2099-12-01" }))?.rule).toBe(
      "MANAGER_MONTHLY",
    );
  });
  it("earns nothing from the twelfth month after the first invoice", () => {
    expect(chooseRule(base({ broughtById: M, invoiceId: "inv-13", serviceMonth: "2100-01-01" }))).toBeNull();
  });
  it("uses the firstYearMonths setting", () => {
    const six = { ...RATES, firstYearMonths: 6 };
    expect(chooseRule(base({ broughtById: M, rates: six, invoiceId: "i", serviceMonth: "2099-06-01" }))?.rule).toBe(
      "MANAGER_MONTHLY",
    );
    expect(chooseRule(base({ broughtById: M, rates: six, invoiceId: "i", serviceMonth: "2099-07-01" }))).toBeNull();
  });
});

describe("chooseRule: owner-brought monthly client", () => {
  it("earns once, on the first monthly invoice, for the commission manager", () => {
    expect(chooseRule(base({}))).toEqual({ rule: "OWNER_FIRST_INVOICE", earnerId: M, bps: 1000 });
  });
  it("earns nothing on later monthly invoices", () => {
    expect(chooseRule(base({ invoiceId: "inv-2", serviceMonth: "2099-02-01" }))).toBeNull();
  });
});

describe("chooseRule: nothing to earn", () => {
  it("is null without a first monthly invoice or a service month", () => {
    expect(chooseRule(base({ firstMonthly: null }))).toBeNull();
    expect(chooseRule(base({ serviceMonth: null }))).toBeNull();
  });
  it("is null when the rate is zero", () => {
    expect(
      chooseRule(base({ invoiceKind: "ONCE_OFF", serviceMonth: null, firstMonthly: null, rates: { ...RATES, onceOffBps: 0 } })),
    ).toBeNull();
  });
});
```

`packages/core/src/commission/schemas.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { COMMISSION_MESSAGES as C } from "./labels";
import {
  commissionSettingsSchema,
  markPaidSchema,
  reopenSchema,
  setBroughtBySchema,
} from "./schemas";

const UUID = "11111111-1111-4111-8111-111111111111";
const GOOD = {
  managerMonthlyBps: 1500,
  ownerFirstInvoiceBps: 1000,
  onceOffBps: 1000,
  firstYearMonths: 12,
  commissionManagerId: UUID,
  commissionStartsOn: "2099-01-01",
};

const message = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? null : r.error?.issues[0]?.message;

describe("commissionSettingsSchema", () => {
  it("accepts good settings, and an empty earner and date (commission off)", () => {
    expect(commissionSettingsSchema.safeParse(GOOD).success).toBe(true);
    expect(
      commissionSettingsSchema.safeParse({ ...GOOD, commissionManagerId: null, commissionStartsOn: null }).success,
    ).toBe(true);
  });
  it("keeps each rate between 0 and 50 percent", () => {
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, onceOffBps: 5001 }))).toBe(C.rateRule);
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, onceOffBps: -1 }))).toBe(C.rateRule);
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, onceOffBps: 10.5 }))).toBe(C.rateRule);
  });
  it("keeps the months between 1 and 60", () => {
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, firstYearMonths: 0 }))).toBe(C.monthsRule);
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, firstYearMonths: 61 }))).toBe(C.monthsRule);
  });
  it("refuses a bad earner id or date", () => {
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, commissionManagerId: "nope" }))).toBe(C.staffNotFound);
    expect(message(commissionSettingsSchema.safeParse({ ...GOOD, commissionStartsOn: "2099-02-30" }))).toBe(C.badDate);
  });
});

describe("markPaidSchema and reopenSchema", () => {
  it("need a real id and date, and a trimmed reason", () => {
    expect(markPaidSchema.safeParse({ statementId: UUID, paidOn: "2099-04-15" }).success).toBe(true);
    expect(message(markPaidSchema.safeParse({ statementId: "x", paidOn: "2099-04-15" }))).toBe(C.statementNotFound);
    expect(message(markPaidSchema.safeParse({ statementId: UUID, paidOn: "15 April" }))).toBe(C.badPayDate);
    expect(reopenSchema.parse({ statementId: UUID, reason: "  typo  " }).reason).toBe("typo");
    expect(message(reopenSchema.safeParse({ statementId: UUID, reason: "   " }))).toBe(C.reasonNeeded);
  });
});

describe("setBroughtBySchema", () => {
  it("takes a customer and a staff id or null (the owner)", () => {
    expect(setBroughtBySchema.safeParse({ customerId: UUID, staffUserId: UUID }).success).toBe(true);
    expect(setBroughtBySchema.safeParse({ customerId: UUID, staffUserId: null }).success).toBe(true);
    expect(message(setBroughtBySchema.safeParse({ customerId: "x", staffUserId: null }))).toBe(C.customerNotFound);
    expect(message(setBroughtBySchema.safeParse({ customerId: UUID, staffUserId: "x" }))).toBe(C.staffNotFound);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

From `packages/core`: `npx.cmd vitest run src/commission`. Expected: FAIL (modules not found: `./math`, `./labels`, `./schemas`). Keep the output for your report.

- [ ] **Step 3: Write the code**

`packages/core/src/commission/config.ts`:

```ts
/** Each commission rate is kept between 0% and 50% (a typing slip guard). */
export const MAX_COMMISSION_BPS = 5000;
export const MAX_FIRST_YEAR_MONTHS = 60;
/** The most months opened (and listed) at once. Older months roll into the first one. */
export const MAX_AUTO_MONTHS = 36;
export const COMMISSION_NOTE_MAX = 200;
```

`packages/core/src/commission/labels.ts`:

```ts
// No imports on purpose: browser-safe, and the admin notice mapping compares against these sentences.

export const COMMISSION_RULES = [
  "MANAGER_MONTHLY",
  "OWNER_FIRST_INVOICE",
  "ONCE_OFF",
  "CLAWBACK",
] as const;
export type CommissionRule = (typeof COMMISSION_RULES)[number];

/** Written for the person reading the statement (the manager). */
export const COMMISSION_RULE_WORDS: Record<CommissionRule, string> = {
  MANAGER_MONTHLY: "Your client, monthly invoice",
  OWNER_FIRST_INVOICE: "First monthly invoice of an ACE client",
  ONCE_OFF: "Once-off invoice",
  CLAWBACK: "Payment taken back",
};

export const COMMISSION_STATUSES = ["DRAFT", "APPROVED", "PAID"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];
export const COMMISSION_STATUS_WORDS: Record<CommissionStatus, string> = {
  DRAFT: "Draft",
  APPROVED: "Approved, waiting to be paid",
  PAID: "Paid",
};

/** Sentences the app compares against (to choose a fixed notice code) as well as shows. */
export const COMMISSION_MESSAGES = {
  statementNotFound: "That commission statement could not be found.",
  customerNotFound: "That customer could not be found.",
  staffNotFound: "That staff member could not be found.",
  notManager: "Choose an active manager.",
  notEnabled: "Choose who earns commission and the start date first.",
  badMonth: "That month is not allowed.",
  monthNotEnded: "This month has not ended yet.",
  earlierDraft: "Approve the earlier month first.",
  laterStatement: "A later month is already approved, so this one cannot be reopened.",
  statementNotDraft: "This statement is already approved. Reopen it first to change it.",
  statementNotApproved: "This statement has not been approved yet.",
  statementPaid: "A paid statement is final and cannot be changed.",
  badPayDate: "That payment date is not allowed.",
  badDate: "That date is not allowed.",
  reasonNeeded: "Give a reason (up to 200 characters).",
  rateRule: "Enter a percentage from 0 to 50.",
  monthsRule: "Enter a number of months from 1 to 60.",
} as const;

export type CommissionMessageKey = keyof typeof COMMISSION_MESSAGES;
```

`packages/core/src/commission/months.ts` (created in Task 1):

```ts
// Pure date maths for commission months. Dates are "YYYY-MM-DD" text. No imports.

export type CommissionMonth = { start: string; end: string; payDate: string };

const pad = (n: number): string => String(n).padStart(2, "0");
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function shiftDay(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The calendar month that holds `date`; its pay date is the 15th of the next month. */
export function monthFor(date: string): CommissionMonth {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const ym = date.slice(0, 7);
  const payYear = month === 12 ? year + 1 : year;
  const payMonth = month === 12 ? 1 : month + 1;
  return {
    start: `${ym}-01`,
    end: `${ym}-${pad(lastDayOfMonth(year, month))}`,
    payDate: `${payYear}-${pad(payMonth)}-15`,
  };
}

export function previousMonth(m: CommissionMonth): CommissionMonth {
  return monthFor(shiftDay(m.start, -1));
}

export function nextMonth(m: CommissionMonth): CommissionMonth {
  return monthFor(shiftDay(m.end, 1));
}

/** True for the 1st of a real month. */
export function isMonthStart(date: string): boolean {
  if (!/^\d{4}-\d{2}-01$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** "March 2099". */
export function monthLabel(month: { start: string }): string {
  return `${MONTHS[Number(month.start.slice(5, 7)) - 1] ?? ""} ${month.start.slice(0, 4)}`;
}

/** Whole months from `from` to `to` (both "YYYY-MM-DD"; only the year and month count). Negative when `to` is earlier. */
export function monthsBetween(from: string, to: string): number {
  return (
    (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
    (Number(to.slice(5, 7)) - Number(from.slice(5, 7)))
  );
}
```

`packages/core/src/commission/math.ts`:

```ts
import { percentOf } from "../wages/math";
import { monthsBetween } from "./months";

/**
 * The part of a payment that counts: `allocated` x (invoice total - late-fee lines) / invoice total, rounded
 * half up to the cent. A late fee never earns commission. Zero when nothing is left or the total is not positive.
 */
export function allocatedBase(allocatedCents: number, totalCents: number, lateFeeCents: number): number {
  if (totalCents <= 0 || allocatedCents <= 0) return 0;
  const net = totalCents - lateFeeCents;
  if (net <= 0) return 0;
  if (lateFeeCents <= 0) return allocatedCents;
  const total = BigInt(totalCents);
  const numerator = 2n * BigInt(allocatedCents) * BigInt(net) + total;
  return Number(numerator / (2n * total));
}

/** `base` x `bps` / 10 000, half up (the same rounding as the pay sheets). */
export const commissionOf = (baseCents: number, bps: number): number => percentOf(baseCents, bps);

export type RuleInput = {
  invoiceKind: "MONTHLY" | "ONCE_OFF";
  invoiceId: string;
  /** First day of the service month ("YYYY-MM-01"); monthly invoices only. */
  serviceMonth: string | null;
  /** The staff member who brought the client in; null = the owner. */
  broughtById: string | null;
  /** The one staff member who earns on owner-brought clients and once-offs. */
  commissionManagerId: string;
  /** The client's earliest issued monthly invoice. */
  firstMonthly: { invoiceId: string; month: string } | null;
  rates: {
    managerMonthlyBps: number;
    ownerFirstInvoiceBps: number;
    onceOffBps: number;
    firstYearMonths: number;
  };
};

export type RuleChoice = {
  rule: "MANAGER_MONTHLY" | "OWNER_FIRST_INVOICE" | "ONCE_OFF";
  earnerId: string;
  bps: number;
} | null;

/** Which commission rule applies to one invoice, who earns it and at what rate. Null when it earns nothing. */
export function chooseRule(input: RuleInput): RuleChoice {
  const { rates } = input;
  if (input.invoiceKind === "ONCE_OFF") {
    if (rates.onceOffBps <= 0) return null;
    return { rule: "ONCE_OFF", earnerId: input.broughtById ?? input.commissionManagerId, bps: rates.onceOffBps };
  }
  if (input.serviceMonth === null || input.firstMonthly === null) return null;
  if (input.broughtById !== null) {
    const months = monthsBetween(input.firstMonthly.month, input.serviceMonth);
    if (months < 0 || months >= rates.firstYearMonths || rates.managerMonthlyBps <= 0) return null;
    return { rule: "MANAGER_MONTHLY", earnerId: input.broughtById, bps: rates.managerMonthlyBps };
  }
  if (input.invoiceId !== input.firstMonthly.invoiceId || rates.ownerFirstInvoiceBps <= 0) return null;
  return {
    rule: "OWNER_FIRST_INVOICE",
    earnerId: input.commissionManagerId,
    bps: rates.ownerFirstInvoiceBps,
  };
}
```

`packages/core/src/commission/schemas.ts`:

```ts
import { z } from "zod";
import { isValidDateString } from "../quotes/reference";
import { COMMISSION_NOTE_MAX, MAX_COMMISSION_BPS, MAX_FIRST_YEAR_MONTHS } from "./config";
import { COMMISSION_MESSAGES as C } from "./labels";

const dateText = (message: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, message)
    .refine(isValidDateString, message);

const rate = z
  .number({ error: C.rateRule })
  .int(C.rateRule)
  .min(0, C.rateRule)
  .max(MAX_COMMISSION_BPS, C.rateRule);

export const commissionSettingsSchema = z.object({
  managerMonthlyBps: rate,
  ownerFirstInvoiceBps: rate,
  onceOffBps: rate,
  firstYearMonths: z
    .number({ error: C.monthsRule })
    .int(C.monthsRule)
    .min(1, C.monthsRule)
    .max(MAX_FIRST_YEAR_MONTHS, C.monthsRule),
  commissionManagerId: z.uuid({ error: C.staffNotFound }).nullable(),
  commissionStartsOn: dateText(C.badDate).nullable(),
});
export type CommissionSettingsInput = z.input<typeof commissionSettingsSchema>;

export const markPaidSchema = z.object({
  statementId: z.uuid({ error: C.statementNotFound }),
  paidOn: dateText(C.badPayDate),
});
export type MarkPaidInput = z.input<typeof markPaidSchema>;

export const reopenSchema = z.object({
  statementId: z.uuid({ error: C.statementNotFound }),
  reason: z.string().trim().min(1, C.reasonNeeded).max(COMMISSION_NOTE_MAX, C.reasonNeeded),
});
export type ReopenInput = z.input<typeof reopenSchema>;

export const setBroughtBySchema = z.object({
  customerId: z.uuid({ error: C.customerNotFound }),
  staffUserId: z.uuid({ error: C.staffNotFound }).nullable(),
});
export type SetBroughtByInput = z.input<typeof setBroughtBySchema>;
```

- [ ] **Step 4: Run the tests to see them pass**

From `packages/core`: `npx.cmd vitest run src/commission`. Expected: all pass. If a number in a test disagrees with the code, check the arithmetic by hand and report which is wrong before changing anything.

- [ ] **Step 5: Checks and commit**

From the repo root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check` (use `npx.cmd prettier --write` on your files).

```bash
git add packages/core/src/commission/config.ts packages/core/src/commission/labels.ts packages/core/src/commission/math.ts packages/core/src/commission/schemas.ts packages/core/src/commission/months.test.ts packages/core/src/commission/math.test.ts packages/core/src/commission/schemas.test.ts
git commit -m "feat(commission): month maths, rule choice, base maths and schemas"
```

---
### Task 3: Store, settings, "brought in by"

**Files:**
- Create: `packages/core/src/commission/store.ts`, `settings.ts`, `brought-by.ts`, `index.ts`
- Create tests: `settings.test.ts` (pure), `settings.db.test.ts`, `brought-by.db.test.ts`
- Modify: `packages/core/src/index.ts` (add `export * from "./commission";`), `packages/core/src/customers/customers.ts` (`getCustomer` leaves `broughtById` out)

**Interfaces:**
- Consumes: Task 1 schema and helpers (`makeManagerUser`, `setCommission`); Task 2 `COMMISSION_MESSAGES`, `commissionSettingsSchema`, `setBroughtBySchema`, types `CommissionSettingsInput`, `SetBroughtByInput`. From elsewhere: `assertRole`, `DomainError`, `OWNER_ONLY`, `Actor` (`../customers/access`); `lockCustomer` (`../customers/store`); `WAGES_SETTINGS_ID` (`../attendance/config`); `logWagesEvent` (`../wages/store`); `toDateString`, `fromDateString` (`../quotes/reference`).
- Produces:
  - `type CommissionStore`, `lockCommission(store: Pick<Db,"$executeRaw">): Promise<void>`, `logCommissionEvent(store, actor, action, entityType, entityId, after?)`.
  - `type CommissionSettingsView = { managerMonthlyBps: number; ownerFirstInvoiceBps: number; onceOffBps: number; firstYearMonths: number; commissionManagerId: string | null; commissionStartsOn: string | null }`.
  - `type CommissionRates = Pick<CommissionSettingsView, "managerMonthlyBps" | "ownerFirstInvoiceBps" | "onceOffBps" | "firstYearMonths">`.
  - `readCommissionSettings(store: Pick<Db,"wagesSettings">): Promise<CommissionSettingsView>` (no role check), `getCommissionSettings(store, actor)` (owner), `updateCommissionSettings(store: CommissionStore, actor, input: CommissionSettingsInput): Promise<void>` (owner), `listCommissionStaff(store: Pick<Db,"staffUser">, actor): Promise<{ id: string; name: string }[]>` (owner; active managers), `commissionOn(s: CommissionSettingsView): { managerId: string; startsOn: string } | null`.
  - `getBroughtBy(store: Pick<Db,"customer">, actor, customerId: string): Promise<string | null>`, `setBroughtBy(store: CommissionStore, actor, input: SetBroughtByInput): Promise<void>`.

The database tests need the Task 1 migration applied to the dev database. The controller does that (with the owner's yes) before this task is dispatched; run DB tests only through `node scripts/test-db.mjs <files>` from `packages/core`.

- [ ] **Step 1: Write the failing tests**

`packages/core/src/commission/settings.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { commissionOn, type CommissionSettingsView } from "./settings";

const base: CommissionSettingsView = {
  managerMonthlyBps: 1500,
  ownerFirstInvoiceBps: 1000,
  onceOffBps: 1000,
  firstYearMonths: 12,
  commissionManagerId: "11111111-1111-4111-8111-111111111111",
  commissionStartsOn: "2099-01-01",
};

describe("commissionOn", () => {
  it("is on only when both the earner and the start date are set", () => {
    expect(commissionOn(base)).toEqual({ managerId: base.commissionManagerId, startsOn: "2099-01-01" });
    expect(commissionOn({ ...base, commissionManagerId: null })).toBeNull();
    expect(commissionOn({ ...base, commissionStartsOn: null })).toBeNull();
  });
});
```

`packages/core/src/commission/settings.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { auditFor, manager, owner } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { COMMISSION_MESSAGES as C } from "./labels";
import {
  getCommissionSettings,
  listCommissionStaff,
  readCommissionSettings,
  updateCommissionSettings,
} from "./settings";
import { makeManagerUser, setCommission } from "./test-helpers";

const input = (managerId: string | null, over: Record<string, unknown> = {}) => ({
  managerMonthlyBps: 1500,
  ownerFirstInvoiceBps: 1000,
  onceOffBps: 1000,
  firstYearMonths: 12,
  commissionManagerId: managerId,
  commissionStartsOn: "2099-01-01",
  ...over,
});

describe.skipIf(!dbTestsEnabled)("commission settings", () => {
  it("saves the settings, reads them back and logs only the field names", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      await setCommission(tx, { managerId: null, startsOn: null });
      await updateCommissionSettings(tx, owner, input(m.id, { onceOffBps: 1200 }));
      expect(await getCommissionSettings(tx, owner)).toEqual({
        managerMonthlyBps: 1500,
        ownerFirstInvoiceBps: 1000,
        onceOffBps: 1200,
        firstYearMonths: 12,
        commissionManagerId: m.id,
        commissionStartsOn: "2099-01-01",
      });
      const lines = (await auditFor(tx, "commission_settings", "singleton")).filter(
        (l) => l.action === "commission.settings_changed",
      );
      expect(lines).toHaveLength(1);
      const fields = (lines[0]!.after as { fields: string[] }).fields;
      expect([...fields].sort()).toEqual(["commissionManagerId", "commissionStartsOn", "onceOffBps"]);
    });
  });

  it("writes and logs nothing when nothing changed", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      await setCommission(tx, { managerId: m.id });
      await updateCommissionSettings(tx, owner, input(m.id));
      const lines = await auditFor(tx, "commission_settings", "singleton");
      expect(lines.filter((l) => l.action === "commission.settings_changed")).toHaveLength(0);
    });
  });

  it("can switch commission off again by clearing the earner and the date", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      await setCommission(tx, { managerId: m.id });
      await updateCommissionSettings(
        tx,
        owner,
        input(null, { commissionStartsOn: null }),
      );
      const s = await readCommissionSettings(tx);
      expect(s.commissionManagerId).toBeNull();
      expect(s.commissionStartsOn).toBeNull();
    });
  });

  it("only accepts an active manager as the earner", async () => {
    await withRollback(async (tx) => {
      const boss = await makeManagerUser(tx, "OWNER");
      await expect(updateCommissionSettings(tx, owner, input(boss.id))).rejects.toThrow(C.notManager);
    });
    await withRollback(async (tx) => {
      const gone = await makeManagerUser(tx);
      await tx.staffUser.update({ where: { id: gone.id }, data: { active: false }, select: { id: true } });
      await expect(updateCommissionSettings(tx, owner, input(gone.id))).rejects.toThrow(C.notManager);
    });
    await withRollback(async (tx) => {
      await expect(
        updateCommissionSettings(tx, owner, input("11111111-1111-4111-8111-111111111111")),
      ).rejects.toThrow(C.notManager);
    });
  });

  it("refuses a rate or a month count out of range", async () => {
    await withRollback(async (tx) => {
      await expect(updateCommissionSettings(tx, owner, input(null, { onceOffBps: 5001 }))).rejects.toThrow(C.rateRule);
      await expect(updateCommissionSettings(tx, owner, input(null, { firstYearMonths: 0 }))).rejects.toThrow(C.monthsRule);
    });
  });

  it("is owner only, for reading, saving and listing the managers", async () => {
    await withRollback(async (tx) => {
      await expect(getCommissionSettings(tx, manager)).rejects.toThrow();
      await expect(updateCommissionSettings(tx, manager, input(null))).rejects.toThrow();
      await expect(listCommissionStaff(tx, manager)).rejects.toThrow();
    });
  });

  it("lists active managers only", async () => {
    await withRollback(async (tx) => {
      const a = await makeManagerUser(tx);
      const boss = await makeManagerUser(tx, "OWNER");
      const gone = await makeManagerUser(tx);
      await tx.staffUser.update({ where: { id: gone.id }, data: { active: false }, select: { id: true } });
      const ids = (await listCommissionStaff(tx, owner)).map((s) => s.id);
      expect(ids).toContain(a.id);
      expect(ids).not.toContain(boss.id);
      expect(ids).not.toContain(gone.id);
    });
  });
});
```

`packages/core/src/commission/brought-by.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { getCustomer, listCustomerActivity } from "../customers/customers";
import { auditFor, makeBillingCustomer, manager, owner } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { getBroughtBy, setBroughtBy } from "./brought-by";
import { COMMISSION_MESSAGES as C } from "./labels";
import { makeManagerUser } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("brought in by", () => {
  it("is empty (the owner) by default, can be set to a manager and back", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      const c = await makeBillingCustomer(tx);
      expect(await getBroughtBy(tx, owner, c.customerId)).toBeNull();
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: m.id });
      expect(await getBroughtBy(tx, owner, c.customerId)).toBe(m.id);
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: null });
      expect(await getBroughtBy(tx, owner, c.customerId)).toBeNull();
    });
  });

  it("logs a change under commission_link and not on the customer's own activity", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      const c = await makeBillingCustomer(tx);
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: m.id });
      const lines = await auditFor(tx, "commission_link", c.customerId);
      expect(lines.filter((l) => l.action === "commission.brought_by_changed")).toHaveLength(1);
      const activity = await listCustomerActivity(tx, manager, c.customerId);
      expect(JSON.stringify(activity)).not.toContain("brought_by");
      expect(JSON.stringify(activity)).not.toContain(m.id);
    });
  });

  it("writes and logs nothing when the value is unchanged", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx);
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: null });
      expect(await auditFor(tx, "commission_link", c.customerId)).toHaveLength(0);
    });
  });

  it("only accepts an active manager, and knows its customers", async () => {
    await withRollback(async (tx) => {
      const boss = await makeManagerUser(tx, "OWNER");
      const c = await makeBillingCustomer(tx);
      await expect(
        setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: boss.id }),
      ).rejects.toThrow(C.notManager);
      await expect(
        setBroughtBy(tx, owner, {
          customerId: "11111111-1111-4111-8111-111111111111",
          staffUserId: null,
        }),
      ).rejects.toThrow(C.customerNotFound);
      await expect(getBroughtBy(tx, owner, "11111111-1111-4111-8111-111111111111")).rejects.toThrow(
        C.customerNotFound,
      );
    });
  });

  it("is owner only", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx);
      await expect(getBroughtBy(tx, manager, c.customerId)).rejects.toThrow();
      await expect(
        setBroughtBy(tx, manager, { customerId: c.customerId, staffUserId: null }),
      ).rejects.toThrow();
    });
  });

  it("never reaches the manager through getCustomer", async () => {
    await withRollback(async (tx) => {
      const m = await makeManagerUser(tx);
      const c = await makeBillingCustomer(tx);
      await setBroughtBy(tx, owner, { customerId: c.customerId, staffUserId: m.id });
      const seen = await getCustomer(tx, manager, c.customerId);
      expect(seen).not.toBeNull();
      expect("broughtById" in seen!).toBe(false);
    });
  });
});
```

- [ ] **Step 2: Run to see the failures**

Pure test: from `packages/core` run `npx.cmd vitest run src/commission/settings.test.ts` (FAIL: module `./settings` not found). DB tests: `node scripts/test-db.mjs src/commission/settings.db.test.ts src/commission/brought-by.db.test.ts` (FAIL, same reason).

- [ ] **Step 3: Write the code**

`packages/core/src/commission/store.ts`:

```ts
import type { Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { logWagesEvent } from "../wages/store";

/** What the commission functions need. Works with the normal connection or a transaction. */
export type CommissionStore = Pick<
  Db,
  | "commissionStatement"
  | "commissionLine"
  | "wagesSettings"
  | "customer"
  | "invoice"
  | "paymentAllocation"
  | "staffUser"
  | "auditLog"
  | "$executeRaw"
>;

/**
 * Commission work takes turns (advisory lock, ends with the transaction; salt 11, one key for all of it).
 * Approve, mark paid, reopen, the settings and "brought in by" take it. Nothing else holds a lock while it
 * waits for this one, so it cannot deadlock.
 */
export async function lockCommission(store: Pick<Db, "$executeRaw">): Promise<void> {
  await store.$executeRaw`select pg_advisory_xact_lock(hashtextextended('commission', 11))`;
}

/** An audit line for commission: ids, dates, counts and fixed words only. Never a name or an amount. */
export async function logCommissionEvent(
  store: Pick<Db, "auditLog">,
  actor: Actor,
  action: string,
  entityType: string,
  entityId: string,
  after?: Prisma.InputJsonObject,
): Promise<void> {
  await logWagesEvent(store, actor, action, entityType, entityId, after);
}
```

`packages/core/src/commission/settings.ts`:

```ts
import { WAGES_SETTINGS_ID } from "../attendance/config";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { fromDateString, toDateString } from "../quotes/reference";
import { COMMISSION_MESSAGES as C } from "./labels";
import { commissionSettingsSchema, type CommissionSettingsInput } from "./schemas";
import { lockCommission, logCommissionEvent, type CommissionStore } from "./store";

export type CommissionSettingsView = {
  managerMonthlyBps: number;
  ownerFirstInvoiceBps: number;
  onceOffBps: number;
  firstYearMonths: number;
  commissionManagerId: string | null;
  commissionStartsOn: string | null;
};

export type CommissionRates = Pick<
  CommissionSettingsView,
  "managerMonthlyBps" | "ownerFirstInvoiceBps" | "onceOffBps" | "firstYearMonths"
>;

/** The settings, with no role check: for use inside functions that already checked the owner. */
export async function readCommissionSettings(
  store: Pick<Db, "wagesSettings">,
): Promise<CommissionSettingsView> {
  const row = await store.wagesSettings.findUniqueOrThrow({
    where: { id: WAGES_SETTINGS_ID },
    select: {
      managerMonthlyBps: true,
      ownerFirstInvoiceBps: true,
      onceOffBps: true,
      firstYearMonths: true,
      commissionManagerId: true,
      commissionStartsOn: true,
    },
  });
  return {
    ...row,
    commissionStartsOn: row.commissionStartsOn ? toDateString(row.commissionStartsOn) : null,
  };
}

export async function getCommissionSettings(
  store: Pick<Db, "wagesSettings">,
  actor: Actor,
): Promise<CommissionSettingsView> {
  assertRole(actor, OWNER_ONLY);
  return readCommissionSettings(store);
}

/** Commission is on only when the earner and the start date are both set. */
export function commissionOn(
  s: CommissionSettingsView,
): { managerId: string; startsOn: string } | null {
  if (s.commissionManagerId === null || s.commissionStartsOn === null) return null;
  return { managerId: s.commissionManagerId, startsOn: s.commissionStartsOn };
}

/** The active managers, for the "who earns" and "brought in by" choices. Owner only. */
export async function listCommissionStaff(
  store: Pick<Db, "staffUser">,
  actor: Actor,
): Promise<{ id: string; name: string }[]> {
  assertRole(actor, OWNER_ONLY);
  return store.staffUser.findMany({
    where: { role: "MANAGER", active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

/** Saves the rates, the earner and the start date. Owner only. Logs the field names only. */
export async function updateCommissionSettings(
  store: CommissionStore,
  actor: Actor,
  input: CommissionSettingsInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = commissionSettingsSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  await lockCommission(store);
  if (data.commissionManagerId !== null) {
    const staff = await store.staffUser.findUnique({
      where: { id: data.commissionManagerId },
      select: { role: true, active: true },
    });
    if (!staff || staff.role !== "MANAGER" || !staff.active) throw new DomainError(C.notManager);
  }
  const before = await readCommissionSettings(store);
  const fields = (Object.keys(data) as (keyof typeof data)[]).filter((k) => data[k] !== before[k]);
  if (fields.length === 0) return;
  await store.wagesSettings.update({
    where: { id: WAGES_SETTINGS_ID },
    data: {
      ...data,
      commissionStartsOn:
        data.commissionStartsOn === null ? null : fromDateString(data.commissionStartsOn),
      updatedById: actor.id,
    },
    select: { id: true },
  });
  await logCommissionEvent(
    store,
    actor,
    "commission.settings_changed",
    "commission_settings",
    WAGES_SETTINGS_ID,
    { fields },
  );
}
```

`packages/core/src/commission/brought-by.ts`:

```ts
import { z } from "zod";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { lockCustomer } from "../customers/store";
import type { Db } from "../db";
import { COMMISSION_MESSAGES as C } from "./labels";
import { setBroughtBySchema, type SetBroughtByInput } from "./schemas";
import { lockCommission, logCommissionEvent, type CommissionStore } from "./store";

/** Who brought this customer in: a staff id, or null for the owner. Owner only. */
export async function getBroughtBy(
  store: Pick<Db, "customer">,
  actor: Actor,
  customerId: string,
): Promise<string | null> {
  assertRole(actor, OWNER_ONLY);
  if (!z.uuid().safeParse(customerId).success) throw new DomainError(C.customerNotFound);
  const row = await store.customer.findUnique({
    where: { id: customerId },
    select: { broughtById: true },
  });
  if (!row) throw new DomainError(C.customerNotFound);
  return row.broughtById;
}

/**
 * Sets who brought a customer in (null = the owner). Owner only. It decides who earns commission on that
 * customer's future payments. The audit line uses the entity type "commission_link", which the customer's
 * activity tab never shows, so the manager cannot see it.
 */
export async function setBroughtBy(
  store: CommissionStore,
  actor: Actor,
  input: SetBroughtByInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = setBroughtBySchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { customerId, staffUserId } = parsed.data;
  await lockCommission(store);
  await lockCustomer(store, customerId);
  if (staffUserId !== null) {
    const staff = await store.staffUser.findUnique({
      where: { id: staffUserId },
      select: { role: true, active: true },
    });
    if (!staff || staff.role !== "MANAGER" || !staff.active) throw new DomainError(C.notManager);
  }
  const before = await store.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { broughtById: true },
  });
  if (before.broughtById === staffUserId) return;
  await store.customer.update({
    where: { id: customerId },
    data: { broughtById: staffUserId },
    select: { id: true },
  });
  await logCommissionEvent(
    store,
    actor,
    "commission.brought_by_changed",
    "commission_link",
    customerId,
    { from: before.broughtById, to: staffUserId },
  );
}
```

`packages/core/src/commission/index.ts` (explicit names, so nothing collides with the wages exports):

```ts
export { MAX_COMMISSION_BPS, MAX_FIRST_YEAR_MONTHS, COMMISSION_NOTE_MAX } from "./config";
export {
  COMMISSION_MESSAGES,
  COMMISSION_RULES,
  COMMISSION_RULE_WORDS,
  COMMISSION_STATUS_WORDS,
  type CommissionRule,
  type CommissionStatus,
} from "./labels";
export { type CommissionMonth } from "./months";
export {
  commissionSettingsSchema,
  type CommissionSettingsInput,
  type MarkPaidInput as CommissionMarkPaidInput,
  type ReopenInput as CommissionReopenInput,
  type SetBroughtByInput,
} from "./schemas";
export { getBroughtBy, setBroughtBy } from "./brought-by";
export {
  commissionOn,
  getCommissionSettings,
  listCommissionStaff,
  readCommissionSettings,
  updateCommissionSettings,
  type CommissionRates,
  type CommissionSettingsView,
} from "./settings";
export { type CommissionStore } from "./store";
```

In `packages/core/src/index.ts` add `export * from "./commission";` next to the `./wages` line. In `getCustomer` (`packages/core/src/customers/customers.ts`) add `omit: { broughtById: true },` as a sibling of `include` (Prisma allows `omit` together with `include`). The comment above it: `// broughtById is owner-only (commission): the manager never receives it.`

Then search for other places that hand a whole customer row to a manager: from the repo root run `Grep` for `customer\.(findUnique|findFirst|findMany)` in `packages/core/src` and `apps/admin/src`, and for each hit without a `select`, decide whether a manager page can reach it. Fix real leaks with `omit: { broughtById: true }`. Report every hit and your decision in your report. (`customers/privacy.ts` data export and anonymise are owner functions: leave them, but mention them.)

- [ ] **Step 4: Run the tests to see them pass**

From `packages/core`: `npx.cmd vitest run src/commission/settings.test.ts`, then `node scripts/test-db.mjs src/commission/settings.db.test.ts src/commission/brought-by.db.test.ts`. Also `node scripts/test-db.mjs src/customers/customers.db.test.ts` (or the customers DB test file that exists; find it with Glob) to prove `getCustomer` still works.

- [ ] **Step 5: Checks and commit**

Root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check` (fix with `npx.cmd prettier --write` on your files).

```bash
git add packages/core/src/commission/store.ts packages/core/src/commission/settings.ts packages/core/src/commission/brought-by.ts packages/core/src/commission/index.ts packages/core/src/commission/settings.test.ts packages/core/src/commission/settings.db.test.ts packages/core/src/commission/brought-by.db.test.ts packages/core/src/index.ts packages/core/src/customers/customers.ts
git commit -m "feat(commission): settings and brought-in-by (owner only)"
```

---

### Task 4: The statement draft (items, clawbacks, listing)

**Files:**
- Create: `packages/core/src/commission/draft.ts`, `statement.ts`
- Modify: `packages/core/src/commission/test-helpers.ts` (append two helpers), `packages/core/src/commission/index.ts` (append exports)
- Create tests and support: `statement.test.ts` (pure), `statement.db.test.ts`, `scene.ts` (shared test set-up, also used by Task 5)

**Interfaces:**
- Consumes: Task 2 `allocatedBase`, `commissionOf`, `chooseRule`, `monthFor`, `previousMonth`, `monthLabel`, `COMMISSION_MESSAGES`, `COMMISSION_RULE_WORDS`; Task 3 `CommissionStore`, `readCommissionSettings`, `commissionOn`, `CommissionRates`. From elsewhere: `formatInvoiceReference({ numberYear, numberSeq })` (`../invoices/reference`; read its signature first and pass what it needs), `addDays`, `toDateString`, `fromDateString`, `todaySA` (`../quotes/reference`).
- Produces:
  - `type DraftItem = { allocationId: string | null; reversesLineId: string | null; rule: CommissionRule; customerId: string; invoiceId: string; receivedOn: string; allocatedCents: number; baseCents: number; rateBps: number; commissionCents: number }`.
  - `computeDraft(store: Pick<Db,"paymentAllocation"|"invoice"|"commissionLine">, input: { earnerId: string; month: CommissionMonth; cutoff: string | null; withClawbacks: boolean; settings: { managerId: string; startsOn: string; rates: CommissionRates } }): Promise<DraftItem[]>`.
  - `type CommissionStatementItem = DraftItem & { key: string; ruleWord: string; isClawback: boolean; customerName: string; invoiceReference: string }`.
  - `type CommissionStatementView = { id: string; staffUserId: string; staffName: string; month: string; monthLabel: string; end: string; payDate: string; status: "DRAFT" | "APPROVED" | "PAID"; approvedAt: string | null; paidOn: string | null; enabled: boolean; items: CommissionStatementItem[]; totalCents: number }`.
  - `loadCommissionStatement(store: CommissionStore, statementId: string): Promise<CommissionStatementView | null>` (no role check; callers check the owner), `commissionApproveBlocker(view: Pick<CommissionStatementView,"end" | "enabled">, today: string): string | null`, `getCommissionStatement(store, actor, id)` (owner), `ensureCommissionStatements(store, actor, now?): Promise<number>` (owner; returns how many were created), `listCommissionStatements(store, actor): Promise<CommissionStatementRow[]>` (owner), `type CommissionStatementRow = { id: string; month: string; monthLabel: string; payDate: string; status: CommissionStatus; statusWord: string; earnerName: string; itemCount: number; totalCents: number }`.

Rules in force (all in `computeDraft`; Global Constraints and the Rulings section say why):
- Eligible: an allocation whose payment is not voided and was received between `max(startsOn, cutoff + 1 day)` and the month's last day, on an `ISSUED` invoice of a customer this earner earns on (`broughtById` = earner, or null when the earner is the commission manager).
- Money still to count for an allocation = its amount minus the sum of `allocatedCents` of every earlier line for it (any statement). Nothing left, or a base of 0, means no item.
- Late-fee lines on the invoice are left out of the base (`allocatedBase`).
- Clawbacks (only when `withClawbacks`): every non-clawback line on an APPROVED or PAID statement of this earner that has not been reversed, whose allocation row is gone, or whose payment is voided, or whose invoice is no longer ISSUED. The clawback item negates the line and points at it.
- A statement's `cutoff` is the end of the latest EARLIER draft month of the same earner; `withClawbacks` is true only when there is no earlier draft.
- An empty statement can still be approved (it just closes the month); the approval order keeps months tidy.

- [ ] **Step 1: Append two helpers to `test-helpers.ts`**

```ts
/** The allocation row that links a payment to an invoice. */
export async function allocationOf(
  tx: Tx,
  paymentId: string,
  invoiceId: string,
): Promise<string> {
  const row = await tx.paymentAllocation.findUniqueOrThrow({
    where: { paymentId_invoiceId: { paymentId, invoiceId } },
    select: { id: true },
  });
  return row.id;
}

/**
 * An ISSUED once-off invoice with a service line and a late-fee line (for another invoice), written straight
 * to the database. The total is the two lines added up.
 */
export async function makeInvoiceWithLateFee(
  tx: Tx,
  input: {
    customerId: string;
    forInvoiceId: string;
    serviceCents: number;
    lateFeeCents: number;
    dueDate: string;
  },
): Promise<string> {
  const inv = await tx.invoice.create({
    data: {
      customerId: input.customerId,
      billToCustomerId: input.customerId,
      kind: "ONCE_OFF",
      status: "ISSUED",
      numberYear: 2099,
      numberSeq: Math.floor(Math.random() * 2_000_000_000) + 1,
      dueDate: fromDateString(input.dueDate),
      issuedAt: new Date(),
      totalCents: input.serviceCents + input.lateFeeCents,
      recipientName: "ZZ E2E Recipient",
      recipientAddress: "1 Test Road, Testville",
      lines: {
        create: [
          { sortOrder: 1, kind: "ONCE_OFF", description: "ZZ E2E work", amountCents: input.serviceCents },
          {
            sortOrder: 2,
            kind: "LATE_FEE",
            description: "ZZ E2E late fee",
            amountCents: input.lateFeeCents,
            forInvoiceId: input.forInvoiceId,
          },
        ],
      },
    },
    select: { id: true },
  });
  return inv.id;
}
```

- [ ] **Step 1b: Shared test set-up**

Create `packages/core/src/commission/scene.ts` (test support; it imports `statement.ts`, which Step 4 creates, so it compiles only after Step 4):

```ts
// Shared set-up for the commission database tests (made-up data only, dates in 2099).

import {
  makeBillingCustomer,
  makePayment,
  owner,
} from "../invoices/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { ensureCommissionStatements, loadCommissionStatement } from "./statement";
import { allocationOf, makeManagerUser, setCommission } from "./test-helpers";

type Tx = Prisma.TransactionClient;

/** "Today" for every test: 20 May 2099, so January to May 2099 are the months that exist. */
export const NOW = new Date("2099-05-20T10:00:00Z");

/** A made-up commission manager, commission switched on from `startsOn`, and the months opened. */
export async function scene(tx: Tx, over: Parameters<typeof setCommission>[1] = {}) {
  const m = await makeManagerUser(tx);
  await setCommission(tx, { managerId: m.id, ...over });
  await ensureCommissionStatements(tx, owner, NOW);
  return m;
}

export async function statementId(tx: Tx, staffUserId: string, month: string): Promise<string> {
  const row = await tx.commissionStatement.findUniqueOrThrow({
    where: { staffUserId_month: { staffUserId, month: fromDateString(month) } },
    select: { id: true },
  });
  return row.id;
}

export async function view(tx: Tx, staffUserId: string, month: string) {
  const v = await loadCommissionStatement(tx, await statementId(tx, staffUserId, month));
  if (!v) throw new Error("statement not found");
  return v;
}

/** A client, brought in by `broughtById` (null = the owner). */
export async function client(tx: Tx, broughtById: string | null = null) {
  const c = await makeBillingCustomer(tx);
  if (broughtById) {
    await tx.customer.update({ where: { id: c.customerId }, data: { broughtById }, select: { id: true } });
  }
  return c;
}

/** A payment fully (or partly) allocated to one invoice. */
export async function pay(
  tx: Tx,
  a: {
    customerId: string;
    invoiceId: string;
    on: string;
    amount: number;
    allocated?: number;
    voided?: boolean;
  },
) {
  const paymentId = await makePayment(tx, {
    payerCustomerId: a.customerId,
    amountCents: a.amount,
    receivedOn: a.on,
    allocations: [{ invoiceId: a.invoiceId, amountCents: a.allocated ?? a.amount }],
    ...(a.voided ? { voided: true } : {}),
  });
  return { paymentId, allocationId: await allocationOf(tx, paymentId, a.invoiceId) };
}
```

- [ ] **Step 2: Write the failing tests**

`packages/core/src/commission/statement.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { COMMISSION_MESSAGES as C } from "./labels";
import { commissionApproveBlocker } from "./statement";

describe("commissionApproveBlocker", () => {
  it("refuses until the month is over", () => {
    expect(commissionApproveBlocker({ end: "2099-03-31", enabled: true }, "2099-03-31")).toBe(C.monthNotEnded);
    expect(commissionApproveBlocker({ end: "2099-03-31", enabled: true }, "2099-03-15")).toBe(C.monthNotEnded);
    expect(commissionApproveBlocker({ end: "2099-03-31", enabled: true }, "2099-04-01")).toBeNull();
  });
  it("refuses when commission has been switched off", () => {
    expect(commissionApproveBlocker({ end: "2099-03-31", enabled: false }, "2099-04-01")).toBe(C.notEnabled);
  });
});
```

`packages/core/src/commission/statement.db.test.ts`:

```ts
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeIssuedInvoice, manager, owner } from "../invoices/test-helpers";
import type { Prisma } from "../generated/prisma/client";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { COMMISSION_MESSAGES as C } from "./labels";
import { NOW, client, pay, scene, statementId, view } from "./scene";
import { ensureCommissionStatements, getCommissionStatement, listCommissionStatements } from "./statement";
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
      const overdue = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-01-31" });
      const inv = await makeInvoiceWithLateFee(tx, {
        customerId: c.customerId,
        forInvoiceId: overdue,
        serviceCents: 100000,
        lateFeeCents: 5000,
        dueDate: "2099-03-31",
      });
      await pay(tx, { customerId: c.customerId, invoiceId: inv, on: "2099-03-05", amount: 52500 });
      const v = await view(tx, m.id, "2099-03-01");
      expect(v.items[0]).toMatchObject({ allocatedCents: 52500, baseCents: 50000, commissionCents: 5000 });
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
      await pay(tx, { customerId: c.customerId, invoiceId: first, on: "2099-03-02", amount: 100000 });
      await pay(tx, { customerId: c.customerId, invoiceId: first, on: "2099-03-03", amount: 100000 });
      await pay(tx, { customerId: c.customerId, invoiceId: second, on: "2099-03-04", amount: 200000 });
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
      await pay(tx, { customerId: c.customerId, invoiceId: inv, on: "2099-03-05", amount: 100000, voided: true });
      const early = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2098-12-31" });
      await pay(tx, { customerId: c.customerId, invoiceId: early, on: "2098-12-30", amount: 100000 });
      const theirs = await client(tx, other.id);
      const inv2 = await makeIssuedInvoice(tx, { customerId: theirs.customerId, dueDate: "2099-03-31" });
      await pay(tx, { customerId: theirs.customerId, invoiceId: inv2, on: "2099-03-06", amount: 100000 });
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
      expect(v.items[0]).toMatchObject({ allocatedCents: 60000, baseCents: 60000, commissionCents: 6000 });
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
        where: { id: (await tx.paymentAllocation.findFirstOrThrow({ where: { invoiceId: inv } })).paymentId },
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
      const rows = (await listCommissionStatements(tx, owner)).filter((r) => r.earnerName === m.name);
      const byMonth = Object.fromEntries(rows.map((r) => [r.monthLabel, r]));
      expect(byMonth["February 2099"]).toMatchObject({ status: "APPROVED", totalCents: 4000, itemCount: 1 });
      expect(byMonth["March 2099"]).toMatchObject({ status: "DRAFT", totalCents: 0, itemCount: 0 });
      expect(byMonth["February 2099"]!.payDate).toBe("2099-03-15");
    });
  });

  it("refuses an unknown statement id", async () => {
    await withRollback(async (tx) => {
      await expect(getCommissionStatement(tx, owner, randomUUID())).rejects.toThrow(C.statementNotFound);
      await expect(getCommissionStatement(tx, owner, "nope")).rejects.toThrow(C.statementNotFound);
    });
  });
});
```

- [ ] **Step 3: Run to see the failures**

`npx.cmd vitest run src/commission/statement.test.ts` and `node scripts/test-db.mjs src/commission/statement.db.test.ts` from `packages/core`; both FAIL (modules not found).

- [ ] **Step 4: Write the code**

`packages/core/src/commission/draft.ts`:

```ts
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";
import { addDays, fromDateString, toDateString } from "../quotes/reference";
import type { CommissionRule } from "./labels";
import { allocatedBase, chooseRule, commissionOf } from "./math";
import type { CommissionMonth } from "./months";
import type { CommissionRates } from "./settings";

export type DraftItem = {
  allocationId: string | null;
  reversesLineId: string | null;
  rule: CommissionRule;
  customerId: string;
  invoiceId: string;
  receivedOn: string;
  allocatedCents: number;
  baseCents: number;
  rateBps: number;
  commissionCents: number;
};

export type DraftStore = Pick<Db, "paymentAllocation" | "invoice" | "commissionLine">;

export type DraftInput = {
  earnerId: string;
  month: CommissionMonth;
  /** Payments received on or before this day belong to an earlier draft month. Null: no earlier draft. */
  cutoff: string | null;
  /** Money taken back is shown only on the earliest draft. */
  withClawbacks: boolean;
  settings: { managerId: string; startsOn: string; rates: CommissionRates };
};

/**
 * The commission lines a draft statement would hold right now, worked out from the payments. Pure reading:
 * writes nothing. Approving freezes exactly this list.
 */
export async function computeDraft(store: DraftStore, input: DraftInput): Promise<DraftItem[]> {
  const { earnerId, month, cutoff, withClawbacks, settings } = input;
  const afterCutoff = cutoff === null ? null : addDays(cutoff, 1);
  const lower = afterCutoff !== null && afterCutoff > settings.startsOn ? afterCutoff : settings.startsOn;
  const brought: Prisma.CustomerWhereInput[] = [{ broughtById: earnerId }];
  if (earnerId === settings.managerId) brought.push({ broughtById: null });

  const allocations = await store.paymentAllocation.findMany({
    where: {
      payment: {
        voidedAt: null,
        receivedOn: { gte: fromDateString(lower), lte: fromDateString(month.end) },
      },
      invoice: { status: "ISSUED", customer: { OR: brought } },
    },
    orderBy: [{ payment: { receivedOn: "asc" } }, { id: "asc" }],
    select: {
      id: true,
      amountCents: true,
      payment: { select: { receivedOn: true } },
      invoice: {
        select: {
          id: true,
          kind: true,
          serviceMonth: true,
          totalCents: true,
          customerId: true,
          customer: { select: { broughtById: true } },
          lines: { where: { kind: "LATE_FEE" }, select: { amountCents: true } },
        },
      },
    },
  });

  const counted = new Map<string, number>();
  if (allocations.length > 0) {
    const sums = await store.commissionLine.groupBy({
      by: ["paymentAllocationId"],
      where: { paymentAllocationId: { in: allocations.map((a) => a.id) } },
      _sum: { allocatedCents: true },
    });
    for (const s of sums) {
      if (s.paymentAllocationId) counted.set(s.paymentAllocationId, s._sum.allocatedCents ?? 0);
    }
  }

  const firstMonthlyOf = new Map<string, { invoiceId: string; month: string } | null>();
  async function firstMonthly(customerId: string) {
    if (firstMonthlyOf.has(customerId)) return firstMonthlyOf.get(customerId) ?? null;
    const row = await store.invoice.findFirst({
      where: { customerId, kind: "MONTHLY", status: "ISSUED", serviceMonth: { not: null } },
      orderBy: [{ serviceMonth: "asc" }, { issuedAt: "asc" }, { id: "asc" }],
      select: { id: true, serviceMonth: true },
    });
    const found = row?.serviceMonth ? { invoiceId: row.id, month: toDateString(row.serviceMonth) } : null;
    firstMonthlyOf.set(customerId, found);
    return found;
  }

  const items: DraftItem[] = [];
  for (const a of allocations) {
    const inv = a.invoice;
    if (inv.totalCents === null) continue;
    const choice = chooseRule({
      invoiceKind: inv.kind,
      invoiceId: inv.id,
      serviceMonth: inv.serviceMonth ? toDateString(inv.serviceMonth) : null,
      broughtById: inv.customer.broughtById,
      commissionManagerId: settings.managerId,
      firstMonthly: inv.kind === "MONTHLY" ? await firstMonthly(inv.customerId) : null,
      rates: settings.rates,
    });
    if (!choice || choice.earnerId !== earnerId) continue;
    const remaining = a.amountCents - (counted.get(a.id) ?? 0);
    if (remaining <= 0) continue;
    const lateFee = inv.lines.reduce((sum, l) => sum + l.amountCents, 0);
    const base = allocatedBase(remaining, inv.totalCents, lateFee);
    if (base === 0) continue;
    items.push({
      allocationId: a.id,
      reversesLineId: null,
      rule: choice.rule,
      customerId: inv.customerId,
      invoiceId: inv.id,
      receivedOn: toDateString(a.payment.receivedOn),
      allocatedCents: remaining,
      baseCents: base,
      rateBps: choice.bps,
      commissionCents: commissionOf(base, choice.bps),
    });
  }

  if (withClawbacks) {
    const lines = await store.commissionLine.findMany({
      where: {
        rule: { not: "CLAWBACK" },
        reversedBy: { is: null },
        statement: { staffUserId: earnerId, status: { in: ["APPROVED", "PAID"] } },
      },
      orderBy: [{ receivedOn: "asc" }, { id: "asc" }],
      select: {
        id: true,
        paymentAllocationId: true,
        customerId: true,
        invoiceId: true,
        receivedOn: true,
        allocatedCents: true,
        baseCents: true,
        rateBps: true,
        commissionCents: true,
      },
    });
    const ids = lines.map((l) => l.paymentAllocationId).filter((id): id is string => id !== null);
    const live = new Set(
      ids.length === 0
        ? []
        : (
            await store.paymentAllocation.findMany({
              where: { id: { in: ids }, payment: { voidedAt: null }, invoice: { status: "ISSUED" } },
              select: { id: true },
            })
          ).map((a) => a.id),
    );
    for (const l of lines) {
      if (l.paymentAllocationId !== null && live.has(l.paymentAllocationId)) continue;
      items.push({
        allocationId: null,
        reversesLineId: l.id,
        rule: "CLAWBACK",
        customerId: l.customerId,
        invoiceId: l.invoiceId,
        receivedOn: toDateString(l.receivedOn),
        allocatedCents: -l.allocatedCents,
        baseCents: -l.baseCents,
        rateBps: l.rateBps,
        commissionCents: -l.commissionCents,
      });
    }
  }
  return items;
}
```

`packages/core/src/commission/statement.ts`:

```ts
import { z } from "zod";
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { formatInvoiceReference } from "../invoices/reference";
import { fromDateString, todaySA, toDateString } from "../quotes/reference";
import { MAX_AUTO_MONTHS } from "./config";
import { computeDraft, type DraftItem } from "./draft";
import {
  COMMISSION_MESSAGES as C,
  COMMISSION_RULE_WORDS,
  COMMISSION_STATUS_WORDS,
  type CommissionStatus,
} from "./labels";
import { monthFor, monthLabel, previousMonth, type CommissionMonth } from "./months";
import { commissionOn, readCommissionSettings } from "./settings";
import type { CommissionStore } from "./store";

export type CommissionStatementItem = DraftItem & {
  key: string;
  ruleWord: string;
  isClawback: boolean;
  customerName: string;
  invoiceReference: string;
};

export type CommissionStatementView = {
  id: string;
  staffUserId: string;
  staffName: string;
  /** First day of the month. */
  month: string;
  monthLabel: string;
  end: string;
  payDate: string;
  status: CommissionStatus;
  approvedAt: string | null;
  paidOn: string | null;
  /** False while commission is switched off (a draft then shows nothing). */
  enabled: boolean;
  items: CommissionStatementItem[];
  totalCents: number;
};

export type CommissionStatementRow = {
  id: string;
  month: string;
  monthLabel: string;
  payDate: string;
  status: CommissionStatus;
  statusWord: string;
  earnerName: string;
  itemCount: number;
  totalCents: number;
};

/** Why a draft cannot be approved yet, or null. (The order of months is checked where the lock is held.) */
export function commissionApproveBlocker(
  view: Pick<CommissionStatementView, "end" | "enabled">,
  today: string,
): string | null {
  if (!view.enabled) return C.notEnabled;
  if (today <= view.end) return C.monthNotEnded;
  return null;
}

type Head = {
  id: string;
  staffUserId: string;
  month: Date;
  status: CommissionStatus;
  approvedAt: Date | null;
  paidOn: Date | null;
  staffUser: { name: string };
};

/** The items of a draft, or the frozen lines of an approved or paid statement. */
async function itemsOf(
  store: CommissionStore,
  head: Head,
  month: CommissionMonth,
): Promise<{ items: DraftItem[]; enabled: boolean }> {
  if (head.status !== "DRAFT") {
    const lines = await store.commissionLine.findMany({
      where: { statementId: head.id },
      orderBy: [{ receivedOn: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        rule: true,
        paymentAllocationId: true,
        reversesLineId: true,
        customerId: true,
        invoiceId: true,
        receivedOn: true,
        allocatedCents: true,
        baseCents: true,
        rateBps: true,
        commissionCents: true,
      },
    });
    return {
      enabled: true,
      items: lines.map((l) => ({
        allocationId: l.paymentAllocationId,
        reversesLineId: l.reversesLineId,
        rule: l.rule,
        customerId: l.customerId,
        invoiceId: l.invoiceId,
        receivedOn: toDateString(l.receivedOn),
        allocatedCents: l.allocatedCents,
        baseCents: l.baseCents,
        rateBps: l.rateBps,
        commissionCents: l.commissionCents,
      })),
    };
  }
  const settings = await readCommissionSettings(store);
  const on = commissionOn(settings);
  if (!on) return { items: [], enabled: false };
  const earlier = await store.commissionStatement.findMany({
    where: { staffUserId: head.staffUserId, status: "DRAFT", month: { lt: head.month } },
    orderBy: { month: "desc" },
    select: { month: true },
  });
  const latest = earlier[0];
  const items = await computeDraft(store, {
    earnerId: head.staffUserId,
    month,
    cutoff: latest ? monthFor(toDateString(latest.month)).end : null,
    withClawbacks: earlier.length === 0,
    settings: {
      managerId: on.managerId,
      startsOn: on.startsOn,
      rates: {
        managerMonthlyBps: settings.managerMonthlyBps,
        ownerFirstInvoiceBps: settings.ownerFirstInvoiceBps,
        onceOffBps: settings.onceOffBps,
        firstYearMonths: settings.firstYearMonths,
      },
    },
  });
  return { items, enabled: true };
}

/**
 * One statement with its items and total: a live draft, or the frozen lines. No role check: callers check
 * the owner. Null when the id is unknown. Customer names are read now, so an anonymised customer shows as
 * "Anonymised customer".
 */
export async function loadCommissionStatement(
  store: CommissionStore,
  statementId: string,
): Promise<CommissionStatementView | null> {
  if (!z.uuid().safeParse(statementId).success) return null;
  const head = await store.commissionStatement.findUnique({
    where: { id: statementId },
    select: {
      id: true,
      staffUserId: true,
      month: true,
      status: true,
      approvedAt: true,
      paidOn: true,
      staffUser: { select: { name: true } },
    },
  });
  if (!head) return null;
  const month = monthFor(toDateString(head.month));
  const { items, enabled } = await itemsOf(store, head, month);
  const customerIds = [...new Set(items.map((i) => i.customerId))];
  const invoiceIds = [...new Set(items.map((i) => i.invoiceId))];
  const customers = customerIds.length
    ? await store.customer.findMany({
        where: { id: { in: customerIds } },
        select: { id: true, displayName: true },
      })
    : [];
  const invoices = invoiceIds.length
    ? await store.invoice.findMany({
        where: { id: { in: invoiceIds } },
        select: { id: true, numberYear: true, numberSeq: true },
      })
    : [];
  const nameOf = new Map(customers.map((c) => [c.id, c.displayName]));
  const refOf = new Map(
    invoices.map((i) => [
      i.id,
      i.numberYear !== null && i.numberSeq !== null
        ? formatInvoiceReference({ numberYear: i.numberYear, numberSeq: i.numberSeq })
        : "Invoice",
    ]),
  );
  const full: CommissionStatementItem[] = items.map((i, index) => ({
    ...i,
    key: i.allocationId ?? i.reversesLineId ?? String(index),
    ruleWord: COMMISSION_RULE_WORDS[i.rule],
    isClawback: i.rule === "CLAWBACK",
    customerName: nameOf.get(i.customerId) ?? "Customer",
    invoiceReference: refOf.get(i.invoiceId) ?? "Invoice",
  }));
  return {
    id: head.id,
    staffUserId: head.staffUserId,
    staffName: head.staffUser.name,
    month: month.start,
    monthLabel: monthLabel(month),
    end: month.end,
    payDate: month.payDate,
    status: head.status,
    approvedAt: head.approvedAt ? head.approvedAt.toISOString() : null,
    paidOn: head.paidOn ? toDateString(head.paidOn) : null,
    enabled,
    items: full,
    totalCents: full.reduce((sum, i) => sum + i.commissionCents, 0),
  };
}

/** One statement for the owner's page. Unknown id: "not found". Owner only. */
export async function getCommissionStatement(
  store: CommissionStore,
  actor: Actor,
  statementId: string,
): Promise<CommissionStatementView> {
  assertRole(actor, OWNER_ONLY);
  const view = await loadCommissionStatement(store, statementId);
  if (!view) throw new DomainError(C.statementNotFound);
  return view;
}

/**
 * Makes sure the commission manager has a draft statement for every month from the start date to this month
 * (at most the last MAX_AUTO_MONTHS). Does nothing while commission is off. Returns how many were created.
 * Owner only. Safe to call on every page load.
 */
export async function ensureCommissionStatements(
  store: CommissionStore,
  actor: Actor,
  now: Date = new Date(),
): Promise<number> {
  assertRole(actor, OWNER_ONLY);
  const on = commissionOn(await readCommissionSettings(store));
  if (!on) return 0;
  const startMonth = monthFor(on.startsOn).start;
  const months: CommissionMonth[] = [];
  let m = monthFor(todaySA(now));
  for (let i = 0; i < MAX_AUTO_MONTHS && m.start >= startMonth; i++) {
    months.push(m);
    m = previousMonth(m);
  }
  if (months.length === 0) return 0;
  const { count } = await store.commissionStatement.createMany({
    data: months.map((x) => ({
      staffUserId: on.managerId,
      month: fromDateString(x.start),
      payDate: fromDateString(x.payDate),
    })),
    skipDuplicates: true,
  });
  return count;
}

/** The latest statements, newest month first, with their totals. Owner only. */
export async function listCommissionStatements(
  store: CommissionStore,
  actor: Actor,
): Promise<CommissionStatementRow[]> {
  assertRole(actor, OWNER_ONLY);
  const heads = await store.commissionStatement.findMany({
    orderBy: [{ month: "desc" }, { createdAt: "asc" }],
    take: MAX_AUTO_MONTHS,
    select: {
      id: true,
      month: true,
      status: true,
      staffUser: { select: { name: true } },
    },
  });
  const frozenIds = heads.filter((h) => h.status !== "DRAFT").map((h) => h.id);
  const sums = frozenIds.length
    ? await store.commissionLine.groupBy({
        by: ["statementId"],
        where: { statementId: { in: frozenIds } },
        _sum: { commissionCents: true },
        _count: { _all: true },
      })
    : [];
  const sumOf = new Map(sums.map((s) => [s.statementId, s]));
  const rows: CommissionStatementRow[] = [];
  for (const h of heads) {
    const month = monthFor(toDateString(h.month));
    let total = 0;
    let count = 0;
    if (h.status === "DRAFT") {
      const v = await loadCommissionStatement(store, h.id);
      total = v?.totalCents ?? 0;
      count = v?.items.length ?? 0;
    } else {
      total = sumOf.get(h.id)?._sum.commissionCents ?? 0;
      count = sumOf.get(h.id)?._count._all ?? 0;
    }
    rows.push({
      id: h.id,
      month: month.start,
      monthLabel: monthLabel(month),
      payDate: month.payDate,
      status: h.status,
      statusWord: COMMISSION_STATUS_WORDS[h.status],
      earnerName: h.staffUser.name,
      itemCount: count,
      totalCents: total,
    });
  }
  return rows;
}
```

Append to `packages/core/src/commission/index.ts`:

```ts
export {
  commissionApproveBlocker,
  ensureCommissionStatements,
  getCommissionStatement,
  listCommissionStatements,
  loadCommissionStatement,
  type CommissionStatementItem,
  type CommissionStatementRow,
  type CommissionStatementView,
} from "./statement";
```

If `formatInvoiceReference` wants other fields, pass what its signature needs (read `invoices/reference.ts`).

- [ ] **Step 5: Run the tests**

From `packages/core`: `npx.cmd vitest run src/commission/statement.test.ts src/commission` (pure tests), then `node scripts/test-db.mjs src/commission/statement.db.test.ts src/commission/settings.db.test.ts src/commission/brought-by.db.test.ts`. Expected: all pass. If a number in a test disagrees with the code, work it out by hand first and report which is wrong before changing anything.

- [ ] **Step 6: Checks and commit**

Root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`.

```bash
git add packages/core/src/commission/scene.ts packages/core/src/commission/draft.ts packages/core/src/commission/statement.ts packages/core/src/commission/index.ts packages/core/src/commission/test-helpers.ts packages/core/src/commission/statement.test.ts packages/core/src/commission/statement.db.test.ts
git commit -m "feat(commission): live statement drafts, clawbacks and month listing"
```

---
### Task 5: Approve, mark paid, reopen

**Files:**
- Create: `packages/core/src/commission/lifecycle.ts`, `lifecycle.db.test.ts`
- Modify: `packages/core/src/commission/index.ts` (append exports)

**Interfaces:**
- Consumes: Task 3 `lockCommission`, `logCommissionEvent`, `CommissionStore`; Task 4 `loadCommissionStatement`, `commissionApproveBlocker`, `CommissionStatementView`; Task 2 `markPaidSchema`, `reopenSchema`, `MarkPaidInput`, `ReopenInput`, `monthFor`, `COMMISSION_MESSAGES`; `assertRole`, `DomainError`, `OWNER_ONLY`, `Actor`; `fromDateString`, `toDateString`, `todaySA`.
- Produces:
  - `approveStatement(store: CommissionStore, actor: Actor, statementId: string, now?: Date): Promise<void>`
  - `markStatementPaid(store: CommissionStore, actor: Actor, input: MarkPaidInput, now?: Date): Promise<void>`
  - `reopenStatement(store: CommissionStore, actor: Actor, input: ReopenInput): Promise<void>`
  - Audit lines (entity type `commission_statement`, entity id = statement id): `commission.statement_approved` with `{ month, lines }`, `commission.statement_paid` with `{ paidOn }`, `commission.statement_reopened` with `{ reason }`.

Same shape as the pay sheet lifecycle in `packages/core/src/wages/lifecycle.ts`; read it first. Status goes to APPROVED first, then the lines are inserted; reopen sets DRAFT first, then deletes the lines (the database trigger needs that order).

- [ ] **Step 1: Write the failing tests**

`packages/core/src/commission/lifecycle.db.test.ts`:

```ts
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
  const p = await pay(tx, { customerId: c.customerId, invoiceId: inv, on: "2099-03-05", amount: 100000 });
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
      const later = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-03-31" });
      await pay(tx, { customerId: c.customerId, invoiceId: later, on: "2099-03-20", amount: 50000 });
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
      await expect(approveStatement(tx, owner, randomUUID(), NOW)).rejects.toThrow(C.statementNotFound);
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
        await expect(markStatementPaid(tx, owner, { statementId: mar, paidOn }, NOW)).rejects.toThrow(
          C.badPayDate,
        );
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
      await expect(reopenStatement(tx, manager, { statementId: mar, reason: "x" })).rejects.toThrow();
    });
  });
});
```

- [ ] **Step 2: Run to see the failure**

`node scripts/test-db.mjs src/commission/lifecycle.db.test.ts` from `packages/core`: FAIL (`./lifecycle` not found).

- [ ] **Step 3: Write the code**

`packages/core/src/commission/lifecycle.ts`:

```ts
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { fromDateString, todaySA, toDateString } from "../quotes/reference";
import { COMMISSION_MESSAGES as C, type CommissionStatus } from "./labels";
import { monthFor } from "./months";
import { markPaidSchema, reopenSchema, type MarkPaidInput, type ReopenInput } from "./schemas";
import { commissionApproveBlocker, loadCommissionStatement } from "./statement";
import { lockCommission, logCommissionEvent, type CommissionStore } from "./store";

/** Only an approved statement can be paid or reopened; say plainly why another state cannot. */
function mustBeApproved(status: CommissionStatus): void {
  if (status === "PAID") throw new DomainError(C.statementPaid);
  if (status === "DRAFT") throw new DomainError(C.statementNotApproved);
}

/**
 * Freezes a draft statement: sets the status to APPROVED, then writes one line per item. The commission lock
 * is held, so two approvals (or an approval and a reopen) can never overlap. Months go in order: an earlier
 * month still in draft must be approved first. Owner only.
 */
export async function approveStatement(
  store: CommissionStore,
  actor: Actor,
  statementId: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  await lockCommission(store);
  const view = await loadCommissionStatement(store, statementId);
  if (!view) throw new DomainError(C.statementNotFound);
  if (view.status === "PAID") throw new DomainError(C.statementPaid);
  if (view.status !== "DRAFT") throw new DomainError(C.statementNotDraft);
  const blocked = commissionApproveBlocker(view, todaySA(now));
  if (blocked !== null) throw new DomainError(blocked);
  const earlierDrafts = await store.commissionStatement.count({
    where: {
      staffUserId: view.staffUserId,
      status: "DRAFT",
      month: { lt: fromDateString(view.month) },
    },
  });
  if (earlierDrafts > 0) throw new DomainError(C.earlierDraft);
  await store.commissionStatement.update({
    where: { id: statementId },
    data: { status: "APPROVED", approvedAt: now, approvedById: actor.id },
    select: { id: true },
  });
  if (view.items.length > 0) {
    await store.commissionLine.createMany({
      data: view.items.map((item) => ({
        statementId,
        rule: item.rule,
        paymentAllocationId: item.allocationId,
        reversesLineId: item.reversesLineId,
        customerId: item.customerId,
        invoiceId: item.invoiceId,
        receivedOn: fromDateString(item.receivedOn),
        allocatedCents: item.allocatedCents,
        baseCents: item.baseCents,
        rateBps: item.rateBps,
        commissionCents: item.commissionCents,
      })),
    });
  }
  await logCommissionEvent(store, actor, "commission.statement_approved", "commission_statement", statementId, {
    month: view.month,
    lines: view.items.length,
  });
}

/** Marks an approved statement as paid on a date (not before the month ends, not in the future). Owner only. */
export async function markStatementPaid(
  store: CommissionStore,
  actor: Actor,
  input: MarkPaidInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = markPaidSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { statementId, paidOn } = parsed.data;
  await lockCommission(store);
  const statement = await store.commissionStatement.findUnique({
    where: { id: statementId },
    select: { status: true, month: true },
  });
  if (!statement) throw new DomainError(C.statementNotFound);
  mustBeApproved(statement.status);
  if (paidOn < monthFor(toDateString(statement.month)).end || paidOn > todaySA(now)) {
    throw new DomainError(C.badPayDate);
  }
  await store.commissionStatement.update({
    where: { id: statementId },
    data: { status: "PAID", paidOn: fromDateString(paidOn), paidById: actor.id },
    select: { id: true },
  });
  await logCommissionEvent(store, actor, "commission.statement_paid", "commission_statement", statementId, {
    paidOn,
  });
}

/**
 * Takes an approved (not yet paid) statement back to a draft: the frozen lines are deleted and the reason is
 * logged. Refused while a later month of the same person is approved or paid. Owner only.
 */
export async function reopenStatement(
  store: CommissionStore,
  actor: Actor,
  input: ReopenInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const parsed = reopenSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { statementId, reason } = parsed.data;
  await lockCommission(store);
  const statement = await store.commissionStatement.findUnique({
    where: { id: statementId },
    select: { status: true, staffUserId: true, month: true },
  });
  if (!statement) throw new DomainError(C.statementNotFound);
  mustBeApproved(statement.status);
  const later = await store.commissionStatement.count({
    where: {
      staffUserId: statement.staffUserId,
      month: { gt: statement.month },
      status: { in: ["APPROVED", "PAID"] },
    },
  });
  if (later > 0) throw new DomainError(C.laterStatement);
  await store.commissionStatement.update({
    where: { id: statementId },
    data: { status: "DRAFT", approvedAt: null, approvedById: null },
    select: { id: true },
  });
  await store.commissionLine.deleteMany({ where: { statementId } });
  await logCommissionEvent(store, actor, "commission.statement_reopened", "commission_statement", statementId, {
    reason,
  });
}
```

Append to `packages/core/src/commission/index.ts`:

```ts
export { approveStatement, markStatementPaid, reopenStatement } from "./lifecycle";
```

- [ ] **Step 4: Run the tests**

From `packages/core`: `node scripts/test-db.mjs src/commission/lifecycle.db.test.ts src/commission/statement.db.test.ts src/commission/protection.db.test.ts` (the protection test is first run here, now the migration is applied). Expected: all pass. If a number disagrees, work it out by hand and report which is wrong before changing anything.

- [ ] **Step 5: Checks and commit**

Root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`.

```bash
git add packages/core/src/commission/lifecycle.ts packages/core/src/commission/lifecycle.db.test.ts packages/core/src/commission/index.ts
git commit -m "feat(commission): approve, mark paid and reopen statements"
```

---

### Task 6: Statement document (data and PDF)

**Files:**
- Create: `packages/core/src/commission/documents.ts`, `documents.test.ts`, `documents.db.test.ts`
- Create: `packages/ui/src/commission-pdf.tsx`, `packages/ui/src/commission-pdf.test.tsx`
- Create: `apps/admin/src/lib/commission-pdf.ts`
- Modify: `packages/core/src/wages/documents.ts` (export `businessOf`, loosen its parameter type), `packages/core/src/commission/index.ts` (append exports), `packages/ui/package.json` (export `./commission-pdf`)

**Interfaces:**
- Consumes: Task 4 `loadCommissionStatement`, `CommissionStatementView`, `CommissionStatementItem`; Task 3 `CommissionStore`; `businessOf`, `WagesBusiness` from `../wages/documents`; `formatZAR` (`../money`), `formatDateSA`, `fromDateString`, `todaySA` (`../quotes/reference`), `bpsToPercent` (`../wages/math`); in the UI, `pdf-brand` parts and `PdfLogo` as `wages-pdf.tsx` uses them; in admin, `withLogoFallback` from `@/lib/invoice-pdf`.
- Produces:
  - `type CommissionStatementDocument = { business: WagesBusiness; earnerName: string; monthLabel: string; payDateLabel: string; statusLabel: string; draftNote: string | null; generatedDate: string; rows: { key: string; date: string; customer: string; invoice: string; what: string; paid: string; counted: string; rate: string; commission: string; isClawback: boolean }[]; totalCaption: string; totalLabel: string; basisNote: string }`
  - `buildCommissionStatementDocument(view: CommissionStatementView, business: WagesBusiness, now: Date): CommissionStatementDocument`, `commissionPdfFilename(month: string, staffName: string): string`, `loadCommissionStatementDocument(store: CommissionDocumentStore, actor: Actor, statementId: string, now?: Date): Promise<{ doc: CommissionStatementDocument; filename: string } | null>` (owner only), `type CommissionDocumentStore = CommissionStore & Pick<Db, "companyLogo" | "organisationSettings" | "quoteWording">`.
  - UI: `CommissionStatementPdf({ doc, logo }: { doc: CommissionStatementDocument; logo?: PdfLogo | null })` from `@ace/ui/commission-pdf` (hook-free).
  - Admin: `renderCommissionStatementPdf(doc: CommissionStatementDocument, logo?: PdfLogo | null): Promise<Uint8Array<ArrayBuffer>>`.

- [ ] **Step 1: Write the failing tests**

`packages/core/src/commission/documents.test.ts`:

```ts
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
    expect(buildCommissionStatementDocument(view({ status: "DRAFT" }), business, NOW).draftNote).toBe(
      "Draft: the figures change until the statement is approved.",
    );
    const paid = buildCommissionStatementDocument(view({ status: "PAID", paidOn: "2099-04-15" }), business, NOW);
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
    const doc = buildCommissionStatementDocument(view({ items: [back], totalCents: -4000 }), business, NOW);
    expect(doc.rows[0]).toMatchObject({ paid: "-R400.00", commission: "-R40.00", isClawback: true });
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
    expect(commissionPdfFilename("2099-03-01", "ZZ E2E Manager")).toBe("commission-2099-03-zz-e2e-manager.pdf");
    expect(commissionPdfFilename("2099-03-01", "???")).toBe("commission-2099-03-manager.pdf");
  });
});
```

`packages/core/src/commission/documents.db.test.ts`:

```ts
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeIssuedInvoice, manager, owner } from "../invoices/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { loadCommissionStatementDocument } from "./documents";
import { NOW, client, pay, scene, statementId } from "./scene";

describe.skipIf(!dbTestsEnabled)("the statement document", () => {
  it("is built from the live draft, with ACE's details", async () => {
    await withRollback(async (tx) => {
      const m = await scene(tx, { startsOn: "2099-03-01" });
      const c = await client(tx);
      const inv = await makeIssuedInvoice(tx, { customerId: c.customerId, dueDate: "2099-03-31" });
      await pay(tx, { customerId: c.customerId, invoiceId: inv, on: "2099-03-05", amount: 100000 });
      const loaded = await loadCommissionStatementDocument(tx, owner, await statementId(tx, m.id, "2099-03-01"), NOW);
      expect(loaded).not.toBeNull();
      expect(loaded!.doc.rows).toHaveLength(1);
      expect(loaded!.doc.rows[0]).toMatchObject({ customer: c.displayName, commission: "R100.00" });
      expect(loaded!.doc.totalLabel).toBe("R100.00");
      expect(loaded!.doc.draftNote).not.toBeNull();
      expect(loaded!.doc.business.tradingName.length).toBeGreaterThan(0);
      expect(loaded!.filename).toMatch(/^commission-2099-03-.*\.pdf$/);
    });
  });

  it("is null for an unknown statement and owner only", async () => {
    await withRollback(async (tx) => {
      expect(await loadCommissionStatementDocument(tx, owner, randomUUID(), NOW)).toBeNull();
      expect(await loadCommissionStatementDocument(tx, owner, "nope", NOW)).toBeNull();
      await expect(loadCommissionStatementDocument(tx, manager, randomUUID(), NOW)).rejects.toThrow();
    });
  });
});
```

`packages/ui/src/commission-pdf.test.tsx`:

```tsx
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

function statement(rowCount: number, over: Partial<CommissionStatementDocument> = {}): CommissionStatementDocument {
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
    const buffer = await renderToBuffer(CommissionStatementPdf({ doc: statement(0, { totalLabel: "R0.00" }) }));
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
```

- [ ] **Step 2: Run to see the failures**

Core: `npx.cmd vitest run src/commission/documents.test.ts` (FAIL, module missing). UI: from `packages/ui` run `npx.cmd vitest run src/commission-pdf.test.tsx` (FAIL, module missing).

- [ ] **Step 3: Write the core code**

In `packages/core/src/wages/documents.ts` change the `businessOf` declaration to:

```ts
export async function businessOf(
  store: Pick<Db, "companyLogo" | "organisationSettings" | "quoteWording">,
  actor: Actor,
): Promise<WagesBusiness> {
```

(the body stays as it is; `Db` is already imported there). Do not export it from `wages/index.ts`.

`packages/core/src/commission/documents.ts`:

```ts
import { assertRole, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { formatZAR } from "../money";
import { formatDateSA, fromDateString, todaySA } from "../quotes/reference";
import { businessOf, type WagesBusiness } from "../wages/documents";
import { bpsToPercent } from "../wages/math";
import { loadCommissionStatement, type CommissionStatementView } from "./statement";
import type { CommissionStore } from "./store";

export type CommissionDocumentStore = CommissionStore &
  Pick<Db, "companyLogo" | "organisationSettings" | "quoteWording">;

export type CommissionStatementDocument = {
  business: WagesBusiness;
  earnerName: string;
  monthLabel: string;
  payDateLabel: string;
  statusLabel: string;
  /** Shown while the statement is still a draft. */
  draftNote: string | null;
  generatedDate: string;
  rows: {
    key: string;
    date: string;
    customer: string;
    invoice: string;
    what: string;
    paid: string;
    counted: string;
    rate: string;
    commission: string;
    isClawback: boolean;
  }[];
  totalCaption: string;
  totalLabel: string;
  basisNote: string;
};

const dayLabel = (date: string): string => formatDateSA(fromDateString(date));

export function buildCommissionStatementDocument(
  view: CommissionStatementView,
  business: WagesBusiness,
  now: Date,
): CommissionStatementDocument {
  const owedBack = view.totalCents < 0;
  return {
    business,
    earnerName: view.staffName,
    monthLabel: view.monthLabel,
    payDateLabel: dayLabel(view.payDate),
    statusLabel:
      view.status === "DRAFT"
        ? "Draft"
        : view.status === "PAID" && view.paidOn !== null
          ? `Paid on ${dayLabel(view.paidOn)}`
          : view.status === "PAID"
            ? "Paid"
            : "Approved",
    draftNote:
      view.status === "DRAFT"
        ? "Draft: the figures change until the statement is approved."
        : null,
    generatedDate: dayLabel(todaySA(now)),
    rows: view.items.map((i) => ({
      key: i.key,
      date: dayLabel(i.receivedOn),
      customer: i.customerName,
      invoice: i.invoiceReference,
      what: i.ruleWord,
      paid: formatZAR(i.allocatedCents),
      counted: formatZAR(i.baseCents),
      rate: `${bpsToPercent(i.rateBps)}%`,
      commission: formatZAR(i.commissionCents),
      isClawback: i.isClawback,
    })),
    totalCaption: owedBack ? "Owed back to ACE" : "Total commission",
    totalLabel: formatZAR(Math.abs(view.totalCents)),
    basisNote:
      "Commission is worked out on money ACE has received. Late fees are left out. A payment that is later reversed is taken back as a minus line on the next statement.",
  };
}

/** commission-2099-03-john-smith.pdf (the month and the person, in plain letters). */
export function commissionPdfFilename(month: string, staffName: string): string {
  const slug = staffName
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return `commission-${month.slice(0, 7)}-${slug === "" ? "manager" : slug}.pdf`;
}

/** The statement PDF's data, for a draft, approved or paid statement. Owner only. Null when there is none. */
export async function loadCommissionStatementDocument(
  store: CommissionDocumentStore,
  actor: Actor,
  statementId: string,
  now: Date = new Date(),
): Promise<{ doc: CommissionStatementDocument; filename: string } | null> {
  assertRole(actor, OWNER_ONLY);
  const view = await loadCommissionStatement(store, statementId);
  if (!view) return null;
  const business = await businessOf(store, actor);
  return {
    doc: buildCommissionStatementDocument(view, business, now),
    filename: commissionPdfFilename(view.month, view.staffName),
  };
}
```

Append to `packages/core/src/commission/index.ts`:

```ts
export {
  buildCommissionStatementDocument,
  commissionPdfFilename,
  loadCommissionStatementDocument,
  type CommissionDocumentStore,
  type CommissionStatementDocument,
} from "./documents";
```

- [ ] **Step 4: Write the PDF layout, the export and the admin renderer**

`packages/ui/src/commission-pdf.tsx`:

```tsx
import type { CommissionStatementDocument } from "@ace/core";
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import {
  BODY_FONT,
  BRAND,
  BrandFooter,
  BrandHeader,
  brandPage,
  brandText,
  DISPLAY_FONT,
  SectionHeading,
} from "./pdf-brand";
import type { PdfLogo } from "./pdf-logo";

// Hook-free on purpose (the staff app calls this as a plain function) and in the shared ACE style.
// Rows stay whole (wrap={false}) so a long statement flows over pages without cutting a row in half.

const s = StyleSheet.create({
  banner: {
    marginTop: 10,
    padding: 8,
    backgroundColor: BRAND.ochreTint,
    borderRadius: 6,
    fontFamily: BODY_FONT,
    fontWeight: 600,
  },
  twoCol: { flexDirection: "row", marginTop: 14, gap: 16 },
  col: { flex: 1 },
  label: brandText.label,
  strong: brandText.strong,
  headRow: {
    flexDirection: "row",
    paddingBottom: 3,
    borderBottomWidth: 0.7,
    borderBottomColor: BRAND.muted,
  },
  headText: brandText.label,
  row: {
    flexDirection: "row",
    paddingVertical: 5,
    borderBottomWidth: 0.5,
    borderBottomColor: BRAND.hairline,
  },
  dateCol: { width: 52 },
  name: { flex: 1, paddingRight: 6 },
  invoiceCol: { width: 66 },
  meta: { color: BRAND.muted, fontSize: 8 },
  money: { width: 58, textAlign: "right" },
  rateCol: { width: 34, textAlign: "right" },
  moneyStrong: {
    width: 62,
    textAlign: "right",
    fontFamily: BODY_FONT,
    fontWeight: 600,
    color: BRAND.forest,
  },
  totalBox: {
    marginTop: 14,
    padding: 10,
    backgroundColor: BRAND.cream,
    borderRadius: 6,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  totalValue: { fontFamily: DISPLAY_FONT, fontWeight: 700, fontSize: 16, color: BRAND.forest },
  note: { marginTop: 14, padding: 8, backgroundColor: BRAND.stone, borderRadius: 6 },
  small: { fontSize: 8, color: BRAND.muted },
});

export function CommissionStatementPdf({ doc, logo }: { doc: CommissionStatementDocument; logo?: PdfLogo | null }) {
  const b = doc.business;
  return (
    <Document title={`Commission ${doc.monthLabel} ${doc.earnerName}`} author={b.tradingName}>
      <Page size="A4" style={brandPage}>
        <BrandHeader
          title="Commission statement"
          keyLine={doc.monthLabel}
          logo={logo}
          businessName={b.tradingName}
        />
        <View style={s.twoCol} wrap={false}>
          <View style={s.col}>
            <Text style={s.label}>FOR</Text>
            <Text style={s.strong}>{doc.earnerName}</Text>
            <Text style={[s.label, { marginTop: 8 }]}>MONTH</Text>
            <Text>{doc.monthLabel}</Text>
            <Text style={[s.label, { marginTop: 8 }]}>PAY DATE</Text>
            <Text>{doc.payDateLabel}</Text>
          </View>
          <View style={s.col}>
            <Text style={s.label}>FROM</Text>
            <Text style={s.strong}>{b.legalName}</Text>
            <Text>t/a {b.tradingName}</Text>
            {b.address ? <Text>{b.address}</Text> : null}
            {b.registrationNumber ? <Text>Reg {b.registrationNumber}</Text> : null}
            {b.phone ? <Text>{b.phone}</Text> : null}
            {b.email ? <Text>{b.email}</Text> : null}
          </View>
        </View>
        <Text style={{ marginTop: 8 }}>
          {doc.statusLabel}. Made {doc.generatedDate}.
        </Text>
        {doc.draftNote ? <Text style={s.banner}>{doc.draftNote}</Text> : null}
        <SectionHeading minPresenceAhead={60}>Payments counted</SectionHeading>
        {doc.rows.length === 0 ? <Text>No payments were counted this month.</Text> : null}
        {doc.rows.length > 0 ? (
          <View style={s.headRow}>
            <Text style={[s.headText, s.dateCol]}>RECEIVED</Text>
            <Text style={[s.headText, s.name]}>CUSTOMER</Text>
            <Text style={[s.headText, s.invoiceCol]}>INVOICE</Text>
            <Text style={[s.headText, s.money]}>PAID</Text>
            <Text style={[s.headText, s.money]}>COUNTED</Text>
            <Text style={[s.headText, s.rateCol]}>RATE</Text>
            <Text style={[s.headText, s.moneyStrong]}>COMMISSION</Text>
          </View>
        ) : null}
        {doc.rows.map((r) => (
          <View key={r.key} style={s.row} wrap={false}>
            <Text style={s.dateCol}>{r.date}</Text>
            <View style={s.name}>
              <Text>{r.customer}</Text>
              <Text style={s.meta}>{r.what}</Text>
            </View>
            <Text style={s.invoiceCol}>{r.invoice}</Text>
            <Text style={s.money}>{r.paid}</Text>
            <Text style={s.money}>{r.counted}</Text>
            <Text style={s.rateCol}>{r.rate}</Text>
            <Text style={s.moneyStrong}>{r.commission}</Text>
          </View>
        ))}
        <View style={s.totalBox} wrap={false}>
          <Text style={s.strong}>{doc.totalCaption}</Text>
          <Text style={s.totalValue}>{doc.totalLabel}</Text>
        </View>
        <View style={s.note} wrap={false}>
          <Text style={s.small}>{doc.basisNote}</Text>
        </View>
        <BrandFooter parts={[b.tradingName, b.phone, b.email, b.website]} />
      </Page>
    </Document>
  );
}
```

In `packages/ui/package.json` add next to the `./wages-pdf` export: `"./commission-pdf": "./src/commission-pdf.tsx",` (mind the commas).

`apps/admin/src/lib/commission-pdf.ts`:

```ts
import "server-only";
import type { PdfLogo, CommissionStatementDocument } from "@ace/core";
import { CommissionStatementPdf } from "@ace/ui/commission-pdf";
import { renderToBuffer } from "@react-pdf/renderer";
import { withLogoFallback } from "@/lib/invoice-pdf";

// Called as a function (not createElement) so the element is typed as the Document renderToBuffer expects;
// the layout must stay hook-free.
export async function renderCommissionStatementPdf(
  doc: CommissionStatementDocument,
  logo?: PdfLogo | null,
): Promise<Uint8Array<ArrayBuffer>> {
  return withLogoFallback(logo, (l) => renderToBuffer(CommissionStatementPdf({ doc, logo: l })));
}
```

- [ ] **Step 5: Run the tests**

Core pure: `npx.cmd vitest run src/commission/documents.test.ts` from `packages/core`; DB: `node scripts/test-db.mjs src/commission/documents.db.test.ts src/wages/documents.db.test.ts` (the wages one proves `businessOf` still works); UI: `npx.cmd vitest run src/commission-pdf.test.tsx` from `packages/ui`. Expected: all pass. If the formatted day label in `documents.test.ts` or a layout assertion disagrees, report it before changing anything.

- [ ] **Step 6: Checks and commit**

Root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`.

```bash
git add packages/core/src/commission/documents.ts packages/core/src/commission/documents.test.ts packages/core/src/commission/documents.db.test.ts packages/core/src/commission/index.ts packages/core/src/wages/documents.ts packages/ui/src/commission-pdf.tsx packages/ui/src/commission-pdf.test.tsx packages/ui/package.json apps/admin/src/lib/commission-pdf.ts
git commit -m "feat(commission): statement document and PDF layout"
```

---
### Task 7: Admin foundation (notices, menu, settings form, "Brought in by")

**Files:**
- Create: `apps/admin/src/lib/commission-notice.ts`, `apps/admin/src/lib/commission-notice.test.ts`
- Create: `apps/admin/src/app/(staff)/customers/[id]/brought-by-card.tsx`
- Modify: `apps/admin/src/app/(staff)/wages/run.ts` (optional notice mapper), `wages-nav.tsx` (Commission link), `settings/page.tsx` and `settings/actions.ts` (commission form), `apps/admin/src/app/(staff)/customers/actions.ts` (`setBroughtByAction`), `apps/admin/src/app/(staff)/customers/[id]/page.tsx` (show the card to the owner)

**Interfaces:**
- Consumes (from `@ace/core`): `COMMISSION_MESSAGES`, `getCommissionSettings`, `listCommissionStaff`, `updateCommissionSettings`, `getBroughtBy`, `setBroughtBy`, `percentToBps`, `bpsToPercent`, `DomainError`, `ForbiddenError`, `Actor`; existing admin helpers `runOwner`, `field` (`wages/run.ts`), `Notice`, `noticeFor`, `NoticeText`, `PendingButton`, `cardClass`, `inputClass`, `secondaryButtonClass`, `isBusyError`.
- Produces:
  - `commissionNoticeCode(error: unknown): string` (the key of the matching `COMMISSION_MESSAGES` sentence; `"busy"`; `"cannot"` for any other refusal; a refused role goes to `/forbidden`; anything unexpected is thrown again) and `COMMISSION_ERROR_NOTICES: Record<string, NoticeText>` (every commission sentence by code, plus `busy` and `cannot`).
  - `runOwner(page, success, step, codeOf?)`: the new fourth argument is the function that turns a refusal into a code; it defaults to `wagesNoticeCode`.
  - `setBroughtByAction(formData: FormData): Promise<void>` (owner only; fields `customerId`, `staffUserId` where empty means the owner; redirects to `/customers/<id>?tab=overview&brought=<code>` with `saved` or a fixed code).
  - `BroughtByCard({ customerId, actor, notice }: { customerId: string; actor: Actor; notice: string | undefined })` (async server component).

Read `apps/admin/AGENTS.md` and the relevant pages under `node_modules/next/dist/docs/` (server actions, redirect, async server components) before writing. No browser checks are needed in this task.

- [ ] **Step 1: Write the failing test**

`apps/admin/src/lib/commission-notice.test.ts`:

```ts
import { COMMISSION_MESSAGES, DomainError, ForbiddenError } from "@ace/core";
import { describe, expect, it, vi } from "vitest";

// redirect() throws in Next.js to stop the page; the same here, with the address as the message.
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { COMMISSION_ERROR_NOTICES, commissionNoticeCode } from "./commission-notice";

describe("commissionNoticeCode", () => {
  it("names the sentence a refusal matches", () => {
    expect(commissionNoticeCode(new DomainError(COMMISSION_MESSAGES.earlierDraft))).toBe("earlierDraft");
    expect(commissionNoticeCode(new DomainError(COMMISSION_MESSAGES.statementPaid))).toBe("statementPaid");
    expect(commissionNoticeCode(new DomainError(COMMISSION_MESSAGES.notManager))).toBe("notManager");
  });

  it("gives the plain code for a refusal it does not know", () => {
    expect(commissionNoticeCode(new DomainError("Something else entirely."))).toBe("cannot");
  });

  it("calls a timed out or clashing transaction busy", () => {
    expect(commissionNoticeCode(Object.assign(new Error("ZZ E2E busy"), { code: "P2034" }))).toBe("busy");
  });

  it("sends a refused role to /forbidden and throws anything unexpected again", () => {
    expect(() => commissionNoticeCode(new ForbiddenError())).toThrow("REDIRECT /forbidden");
    const boom = new Error("ZZ E2E boom");
    expect(() => commissionNoticeCode(boom)).toThrow(boom);
  });
});

describe("COMMISSION_ERROR_NOTICES", () => {
  it("has a red notice for every commission sentence, busy and cannot", () => {
    for (const key of [...Object.keys(COMMISSION_MESSAGES), "busy", "cannot"]) {
      expect(COMMISSION_ERROR_NOTICES[key], key).toMatchObject({ ok: false });
      expect(COMMISSION_ERROR_NOTICES[key]!.text.length).toBeGreaterThan(5);
    }
  });

  it("holds no dash characters", () => {
    expect(JSON.stringify(COMMISSION_ERROR_NOTICES)).not.toMatch(/[\u2013\u2014]/);
  });
});
```

- [ ] **Step 2: Run to see it fail**

From `apps/admin`: `npx.cmd vitest run src/lib/commission-notice.test.ts` (FAIL: module missing).

- [ ] **Step 3: Write the notice helper and the runner change**

`apps/admin/src/lib/commission-notice.ts`:

```ts
import "server-only";
import { COMMISSION_MESSAGES, DomainError, ForbiddenError } from "@ace/core";
import { redirect } from "next/navigation";
import type { NoticeText } from "@/components/notice";
import { isBusyError } from "@/lib/route-notice";

/**
 * The fixed notice code for an error caught around a commission action: the name of the matching sentence in
 * `COMMISSION_MESSAGES` ("earlierDraft"); "busy" when the database gave up or clashed; "cannot" for any other
 * refusal. A refused role goes to /forbidden; anything unexpected is thrown again.
 */
export function commissionNoticeCode(error: unknown): string {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (isBusyError(error)) return "busy";
  if (error instanceof DomainError) {
    const match = Object.entries(COMMISSION_MESSAGES as Record<string, string>).find(
      ([, message]) => message === error.message,
    );
    return match ? match[0] : "cannot";
  }
  throw error;
}

/** Every refusal the commission pages can show, by code. */
export const COMMISSION_ERROR_NOTICES: Record<string, NoticeText> = {
  ...Object.fromEntries(
    Object.entries(COMMISSION_MESSAGES as Record<string, string>).map(([code, text]) => [
      code,
      { text, ok: false },
    ]),
  ),
  busy: {
    text: "That took too long or clashed with another change. Try again in a moment.",
    ok: false,
  },
  cannot: { text: "That could not be done. Refresh the page and try again.", ok: false },
};
```

In `apps/admin/src/app/(staff)/wages/run.ts` give `runOwner` an optional fourth parameter and use it:

```ts
export async function runOwner(
  page: string,
  success: string,
  step: (actor: Actor, tx: Tx) => Promise<string | void>,
  codeOf: (error: unknown) => string = wagesNoticeCode,
): Promise<never> {
  // ...unchanged...
  } catch (error) {
    code = codeOf(error);
  }
```

(Everything else in the file stays. The existing wages callers do not change.)

- [ ] **Step 4: The menu and the commission settings form**

`wages-nav.tsx`: add `{ key: "commission", href: "/wages/commission", label: "Commission" },` between the "workers" and "settings" entries of `LINKS`.

`settings/actions.ts`: change the import line to also bring in `COMMISSION_MESSAGES` and `updateCommissionSettings`, import `commissionNoticeCode` from `@/lib/commission-notice`, and append:

```ts
/** Saves the commission rates (as percentages), who earns it and the start date. Owner only. */
export async function saveCommissionSettingsAction(formData: FormData): Promise<void> {
  const monthly = percentToBps(field(formData, "managerMonthly"));
  const ownerFirst = percentToBps(field(formData, "ownerFirst"));
  const onceOff = percentToBps(field(formData, "onceOff"));
  const months = field(formData, "firstYearMonths");
  const earner = field(formData, "commissionManagerId");
  const startsOn = field(formData, "commissionStartsOn");
  await runOwner(
    "/wages/settings",
    "commissionSaved",
    async (actor, tx) => {
      if (monthly === null || ownerFirst === null || onceOff === null) {
        throw new DomainError(COMMISSION_MESSAGES.rateRule);
      }
      await updateCommissionSettings(tx, actor, {
        managerMonthlyBps: monthly,
        ownerFirstInvoiceBps: ownerFirst,
        onceOffBps: onceOff,
        firstYearMonths: /^\d{1,3}$/.test(months) ? Number(months) : 0,
        commissionManagerId: earner === "" ? null : earner,
        commissionStartsOn: startsOn === "" ? null : startsOn,
      });
    },
    commissionNoticeCode,
  );
}
```

`settings/page.tsx`: load `const commission = await getCommissionSettings(getDb(), actor);` and `const managers = await listCommissionStaff(getDb(), actor);`; add `commissionSaved: { text: "The commission settings are saved.", ok: true }` to `NOTICES` and spread `COMMISSION_ERROR_NOTICES` into it (after `WAGES_ERROR_NOTICES`; the few sentences both tables share read the same). After the existing form add a second form (same card style, `action={saveCommissionSettingsAction}`) under a heading `Commission` with:
- three text inputs `managerMonthly` ("Monthly commission on a manager's own clients, for the first months (percent)"), `ownerFirst` ("Commission on the first monthly invoice of an owner's client (percent)"), `onceOff` ("Commission on once-off invoices (percent)"), each `defaultValue={bpsToPercent(...)}`, `inputMode="decimal"`, `required`;
- `firstYearMonths` number input (1 to 60), label "How many months the monthly commission lasts";
- `commissionManagerId` select: first option value `""` labelled "Nobody (commission is switched off)", then one option per manager from `listCommissionStaff` (`selected` when it matches). If the saved earner is not in the list (no longer an active manager), add one extra option for that id labelled "A former manager" so the saved value is not lost;
- `commissionStartsOn` date input, label "Commission starts on", with the helper line `Payments received before this date earn no commission. Leave the date empty to keep commission switched off.`;
- `<PendingButton label="Save commission settings" pendingLabel="Saving..." className={secondaryButtonClass} />`.

Plain words, no dashes, no role names in uppercase anywhere in this file (the owner-only scan forbids the words MANAGER and MANAGEMENT in files under `wages/`; write "manager" in lowercase only).

- [ ] **Step 5: "Brought in by" on the customer**

In `apps/admin/src/app/(staff)/customers/actions.ts`: add `COMMISSION_MESSAGES` and `setBroughtBy` to the `@ace/core` import list (keep the list sorted the way the file has it), then append after `clearManagedByAction`:

```ts
/** A refusal of the "brought in by" rules as a fixed code for the address bar. */
function broughtByCode(error: unknown): string {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (error instanceof DomainError) {
    const keys = Object.keys(COMMISSION_MESSAGES) as (keyof typeof COMMISSION_MESSAGES)[];
    return keys.find((k) => COMMISSION_MESSAGES[k] === error.message) ?? "generic";
  }
  throw error;
}

/** Sets who brought a customer in, for commission. Owner only (the manager never sees this). */
export async function setBroughtByAction(formData: FormData): Promise<void> {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const customerId = customerIdOrList(formData);
  const raw = formData.get("staffUserId");
  const staffUserId = typeof raw === "string" && raw.trim() !== "" ? raw.trim() : null;
  let code = "saved";
  try {
    await inTx((tx) => setBroughtBy(tx, actor, { customerId, staffUserId }));
  } catch (error) {
    code = broughtByCode(error);
  }
  redirect(`/customers/${customerId}?tab=overview&brought=${code}`);
}
```

`apps/admin/src/app/(staff)/customers/[id]/brought-by-card.tsx`:

```tsx
import { getBroughtBy, getDb, listCommissionStaff, type Actor } from "@ace/core";
import { inputClass } from "@/components/auth-card";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { COMMISSION_ERROR_NOTICES } from "@/lib/commission-notice";
import { PendingButton } from "../../invoices/pending-button";
import { cardClass } from "../../jobs/ui";
import { setBroughtByAction } from "../actions";

const NOTICES: Record<string, NoticeText> = {
  ...COMMISSION_ERROR_NOTICES,
  saved: { text: "Saved.", ok: true },
  generic: { text: "That could not be saved. Refresh the page and try again.", ok: false },
};

/**
 * Owner only: who brought this customer in. It decides who earns commission on the customer's payments.
 * The page shows this card to the owner only; the manager never receives the value.
 */
export async function BroughtByCard({
  customerId,
  actor,
  notice,
}: {
  customerId: string;
  actor: Actor;
  notice: string | undefined;
}) {
  const [current, staff] = await Promise.all([
    getBroughtBy(getDb(), actor, customerId),
    listCommissionStaff(getDb(), actor),
  ]);
  const known = current === null || staff.some((s) => s.id === current);
  return (
    <section aria-labelledby="brought-by-heading" className={`${cardClass} space-y-3`}>
      <h2 id="brought-by-heading" className="font-display text-lg font-semibold text-forest">
        Brought in by
      </h2>
      <p className="text-sm text-charcoal/80">
        Decides who earns commission on this customer&apos;s payments. Only you can see this. Leave it
        on the owner for clients you brought in yourself.
      </p>
      <Notice notice={noticeFor(notice, NOTICES)} />
      <form action={setBroughtByAction} className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="customerId" value={customerId} />
        <label className="block text-sm font-medium text-charcoal">
          Who
          <select name="staffUserId" defaultValue={current ?? ""} className={inputClass}>
            <option value="">The owner</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            {known || current === null ? null : <option value={current}>A former manager</option>}
          </select>
        </label>
        <PendingButton label="Save" pendingLabel="Saving..." className={secondaryButtonClass} />
      </form>
    </section>
  );
}
```

In `customers/[id]/page.tsx`: add `brought?: Param;` to the `Search` type, `const broughtNotice = first(sp.brought);` next to `linkNotice`, import `BroughtByCard`, and wrap the overview branch so the card follows the tab for the owner only:

```tsx
{tab === "overview" ? (
  <>
    <OverviewTab {...existing props unchanged...} />
    {staff.role === "OWNER" && !customer.anonymisedAt ? (
      <div className="mt-8">
        <BroughtByCard customerId={id} actor={actor} notice={broughtNotice} />
      </div>
    ) : null}
  </>
) : tab === "contacts" ? ( ...
```

- [ ] **Step 6: Run the checks**

From `apps/admin`: `npx.cmd vitest run src/lib/commission-notice.test.ts src/lib/wages-notice.test.ts "src/app/(staff)/wages/owner-only.test.ts"`. Root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`. (Do not start a dev server or run `next build`.)

- [ ] **Step 7: Commit**

```bash
git add apps/admin/src/lib/commission-notice.ts apps/admin/src/lib/commission-notice.test.ts "apps/admin/src/app/(staff)/wages/run.ts" "apps/admin/src/app/(staff)/wages/wages-nav.tsx" "apps/admin/src/app/(staff)/wages/settings/page.tsx" "apps/admin/src/app/(staff)/wages/settings/actions.ts" "apps/admin/src/app/(staff)/customers/actions.ts" "apps/admin/src/app/(staff)/customers/[id]/brought-by-card.tsx" "apps/admin/src/app/(staff)/customers/[id]/page.tsx"
git commit -m "feat(commission): commission settings form and owner-only brought-in-by"
```

---

### Task 8: Commission pages (list, statement, PDF route)

**Files:**
- Create: `apps/admin/src/app/(staff)/wages/commission/page.tsx`
- Create: `apps/admin/src/app/(staff)/wages/commission/[statementId]/page.tsx`, `actions.ts`, `pdf/route.ts`

**Interfaces:**
- Consumes (from `@ace/core`): `ensureCommissionStatements`, `listCommissionStatements`, `getCommissionStatement`, `commissionApproveBlocker`, `approveStatement`, `markStatementPaid`, `reopenStatement`, `getCommissionSettings`, `commissionOn`, `loadCommissionStatementDocument`, `COMMISSION_STATUS_WORDS`, `formatZAR`, `formatDateSA`, `fromDateString`, `bpsToPercent`, `todaySA`, `getDb`, `inTx`, types `CommissionStatementRow`, `CommissionStatementView`, `CommissionStatementItem`; admin: `runOwner`, `field` (`wages/run.ts`), `commissionNoticeCode`, `COMMISSION_ERROR_NOTICES`, `renderCommissionStatementPdf`, `logoForPdf`, `toActor`, `requireStaff`, `Notice`, `noticeFor`, `PendingButton`, `WagesNav`, `cardClass`, `backLinkClass`, `summaryClass`, `buttonClass`, `inputClass`, `dangerButtonClass`, `secondaryButtonClass`.
- Produces: the pages `/wages/commission` and `/wages/commission/<id>` and the route `/wages/commission/<id>/pdf`. All owner only; each starts with `requireStaff(["OWNER"])` or `runOwner(`.

Read the existing wages pages first (`apps/admin/src/app/(staff)/wages/page.tsx`, `[sheetId]/page.tsx`, `[sheetId]/actions.ts`, `[sheetId]/pdf/route.ts`) and copy their structure and class names. The page texts below are final: plain words, no dashes. No MANAGER or MANAGEMENT words (any case that matches the uppercase role names) in these files: the owner-only scan test forbids them. Do not open a browser: the controller does the browser check with the owner's yes.

- [ ] **Step 1: The list page**

`apps/admin/src/app/(staff)/wages/commission/page.tsx`:

```tsx
import {
  commissionOn,
  ensureCommissionStatements,
  formatDateSA,
  formatZAR,
  fromDateString,
  getCommissionSettings,
  getDb,
  inTx,
  listCommissionStatements,
} from "@ace/core";
import Link from "next/link";
import { Notice, noticeFor } from "@/components/notice";
import { COMMISSION_ERROR_NOTICES } from "@/lib/commission-notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { first } from "@/lib/search-params";
import { cardClass } from "../../jobs/ui";
import { WagesNav } from "../wages-nav";

type Param = string | string[] | undefined;

export default async function CommissionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const actor = await toActor(staff);
  const sp = await searchParams;
  // Opening this page makes the draft statements that are missing (a quiet, safe write).
  await inTx((tx) => ensureCommissionStatements(tx, actor));
  const settings = await getCommissionSettings(getDb(), actor);
  const rows = await listCommissionStatements(getDb(), actor);
  const notice = noticeFor(first(sp.notice), COMMISSION_ERROR_NOTICES);
  const on = commissionOn(settings);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <h1 className="font-display text-2xl font-semibold text-forest">Commission</h1>
        <WagesNav current="commission" />
      </div>

      <Notice notice={notice} />

      {on === null ? (
        <p className="rounded-lg bg-ochre/15 px-3 py-2 text-sm text-charcoal ring-1 ring-ochre/30">
          Commission is switched off. Choose who earns it and the start date under{" "}
          <Link href="/wages/settings" className="font-semibold text-forest underline">
            Settings
          </Link>
          .
        </p>
      ) : null}

      {rows.length === 0 && on !== null ? (
        <p className="text-sm text-charcoal/70">
          No statements yet. The first one appears when the start date is reached.
        </p>
      ) : null}

      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.id}>
            <Link
              href={`/wages/commission/${row.id}`}
              className={`${cardClass} flex items-center justify-between gap-3 hover:ring-forest/40`}
            >
              <span>
                <span className="block font-semibold text-charcoal">{row.monthLabel}</span>
                <span className="block text-sm text-charcoal/70">
                  {row.earnerName}. Pay date {formatDateSA(fromDateString(row.payDate))}
                </span>
              </span>
              <span className="text-right">
                <span className="block text-sm font-medium text-forest">{row.statusWord}</span>
                <span className="block text-sm text-charcoal/70">
                  {row.itemCount} {row.itemCount === 1 ? "payment" : "payments"},{" "}
                  {row.totalCents < 0
                    ? `${formatZAR(Math.abs(row.totalCents))} owed back`
                    : formatZAR(row.totalCents)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
```

`WagesNav`'s `current` prop type already includes `"commission"` (Task 7).

- [ ] **Step 2: The statement actions**

`apps/admin/src/app/(staff)/wages/commission/[statementId]/actions.ts`:

```ts
"use server";

import { approveStatement, markStatementPaid, reopenStatement } from "@ace/core";
import { z } from "zod";
import { commissionNoticeCode } from "@/lib/commission-notice";
import { field, runOwner } from "../../run";

// Owner only (runOwner checks). Each action goes back to the statement with a fixed notice code. The id comes
// from a hidden field and is checked as a UUID before it is put in an address.

function pageOf(formData: FormData): string {
  const id = field(formData, "statementId");
  return z.uuid().safeParse(id).success ? `/wages/commission/${id}` : "/wages/commission";
}

/** Freezes the statement. */
export async function approveAction(formData: FormData): Promise<void> {
  await runOwner(
    pageOf(formData),
    "approved",
    (actor, tx) => approveStatement(tx, actor, field(formData, "statementId")),
    commissionNoticeCode,
  );
}

/** Marks the statement paid on the typed date. */
export async function markPaidAction(formData: FormData): Promise<void> {
  await runOwner(
    pageOf(formData),
    "paid",
    (actor, tx) =>
      markStatementPaid(tx, actor, {
        statementId: field(formData, "statementId"),
        paidOn: field(formData, "paidOn"),
      }),
    commissionNoticeCode,
  );
}

/** Takes an approved, unpaid statement back to a draft, with a reason. */
export async function reopenAction(formData: FormData): Promise<void> {
  await runOwner(
    pageOf(formData),
    "reopened",
    (actor, tx) =>
      reopenStatement(tx, actor, {
        statementId: field(formData, "statementId"),
        reason: field(formData, "reason"),
      }),
    commissionNoticeCode,
  );
}
```

- [ ] **Step 3: The statement page**

`apps/admin/src/app/(staff)/wages/commission/[statementId]/page.tsx` (follow the sheet page's structure; the code below is the content):

```tsx
import {
  commissionApproveBlocker,
  bpsToPercent,
  DomainError,
  formatDateSA,
  formatZAR,
  fromDateString,
  getDb,
  getCommissionStatement,
  COMMISSION_STATUS_WORDS,
  todaySA,
  type CommissionStatementItem,
  type CommissionStatementView,
} from "@ace/core";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { buttonClass, inputClass } from "@/components/auth-card";
import { dangerButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { COMMISSION_ERROR_NOTICES } from "@/lib/commission-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../../invoices/pending-button";
import { backLinkClass, cardClass, summaryClass } from "../../../jobs/ui";
import { WagesNav } from "../../wages-nav";
import { approveAction, markPaidAction, reopenAction } from "./actions";

type Param = string | string[] | undefined;

const NOTICES: Record<string, NoticeText> = {
  ...COMMISSION_ERROR_NOTICES,
  approved: { text: "The statement is approved. The figures are now fixed.", ok: true },
  paid: { text: "The statement is marked as paid.", ok: true },
  reopened: { text: "The statement is open again.", ok: true },
};

const fieldLabel = "block text-sm font-medium text-charcoal";
const day = (date: string): string => formatDateSA(fromDateString(date));

function ItemCard({ item }: { item: CommissionStatementItem }) {
  return (
    <li
      className={`${cardClass} ${item.isClawback ? "ring-1 ring-red-200" : ""}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-charcoal">
          {item.customerName}
          <span className="ml-2 text-sm font-normal text-charcoal/70">{item.invoiceReference}</span>
        </p>
        <p
          className={`font-display text-lg font-semibold ${item.commissionCents < 0 ? "text-red-800" : "text-forest"}`}
        >
          {formatZAR(item.commissionCents)}
        </p>
      </div>
      <p className="text-sm text-charcoal/70">
        {item.ruleWord}. Received {day(item.receivedOn)}.
      </p>
      <p className="text-sm text-charcoal/70">
        Paid {formatZAR(item.allocatedCents)}, counted {formatZAR(item.baseCents)} at{" "}
        {bpsToPercent(item.rateBps)}%.
      </p>
    </li>
  );
}

function Actions({ view, today }: { view: CommissionStatementView; today: string }) {
  if (view.status === "DRAFT") {
    const blocked = commissionApproveBlocker(view, today);
    return (
      <section className={`${cardClass} space-y-3`}>
        <h2 className="font-display text-lg font-semibold text-forest">Approve this statement</h2>
        {blocked ? (
          <p className="text-sm text-charcoal/80">{blocked}</p>
        ) : (
          <>
            <p className="text-sm text-charcoal/80">
              Approving fixes the lines. A payment recorded later for this month goes on next
              month&apos;s statement. Months are approved in order.
            </p>
            <form action={approveAction}>
              <input type="hidden" name="statementId" value={view.id} />
              <PendingButton label="Approve" pendingLabel="Approving..." className={buttonClass} />
            </form>
          </>
        )}
      </section>
    );
  }
  if (view.status === "APPROVED") {
    return (
      <section className={`${cardClass} space-y-4`}>
        <h2 className="font-display text-lg font-semibold text-forest">Pay this statement</h2>
        <form action={markPaidAction} className="space-y-3">
          <input type="hidden" name="statementId" value={view.id} />
          <label className={fieldLabel}>
            Date paid
            <input
              name="paidOn"
              type="date"
              required
              defaultValue={today < view.end ? view.end : today}
              min={view.end}
              max={today}
              className={inputClass}
            />
          </label>
          <PendingButton label="Mark as paid" pendingLabel="Saving..." className={buttonClass} />
        </form>
        <details className="rounded-xl ring-1 ring-charcoal/10">
          <summary className={summaryClass}>Reopen this statement</summary>
          <form action={reopenAction} className="space-y-3 p-4 pt-0">
            <input type="hidden" name="statementId" value={view.id} />
            <p className="text-sm text-charcoal/80">
              The fixed lines are removed and the statement becomes a draft again. A later month
              that is already approved must be reopened first. The reason is kept in the audit
              trail.
            </p>
            <label className={fieldLabel}>
              Reason
              <input name="reason" type="text" required maxLength={200} className={inputClass} />
            </label>
            <PendingButton label="Reopen" pendingLabel="Reopening..." className={dangerButtonClass} />
          </form>
        </details>
      </section>
    );
  }
  return (
    <section className={cardClass}>
      <p className="text-sm text-charcoal/80">
        This statement was paid on {view.paidOn ? day(view.paidOn) : "an earlier date"}. A paid
        statement cannot be changed.
      </p>
    </section>
  );
}

export default async function StatementPage({
  params,
  searchParams,
}: {
  params: Promise<{ statementId: string }>;
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(["OWNER"]);
  const { statementId } = await params;
  if (!z.uuid().safeParse(statementId).success) notFound();
  const actor = await toActor(staff);
  let view: CommissionStatementView;
  try {
    view = await getCommissionStatement(getDb(), actor, statementId);
  } catch (error) {
    if (error instanceof DomainError) notFound();
    throw error;
  }
  const sp = await searchParams;
  const notice = noticeFor(first(sp.notice), NOTICES);
  const today = todaySA();
  const owedBack = view.totalCents < 0;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <Link href="/wages/commission" className={backLinkClass}>
          All commission statements
        </Link>
        <h1 className="font-display text-2xl font-semibold text-forest">
          Commission for {view.monthLabel}
        </h1>
        <p className="text-sm text-charcoal/70">
          {view.staffName}. {COMMISSION_STATUS_WORDS[view.status]}. Pay date {day(view.payDate)}.
        </p>
        <WagesNav current="commission" />
      </div>

      <Notice notice={notice} />

      {view.status === "DRAFT" ? (
        <p className="rounded-lg bg-ochre/15 px-3 py-2 text-sm text-charcoal ring-1 ring-ochre/30">
          {view.enabled
            ? "This is a draft. The figures change when payments, rates or who brought a client in change."
            : "Commission is switched off, so nothing is counted. Switch it on under Settings."}
        </p>
      ) : null}

      <section className={`${cardClass} space-y-1`}>
        <h2 className="font-display text-lg font-semibold text-forest">
          {owedBack ? "Owed back to ACE" : "Total commission"}
        </h2>
        <p className="font-display text-2xl font-semibold text-forest">
          {formatZAR(Math.abs(view.totalCents))}
        </p>
        <p className="text-sm text-charcoal/70">
          {view.items.length} {view.items.length === 1 ? "line" : "lines"}. Commission is worked
          out on money received. Late fees are left out. A payment that is later reversed comes
          back as a minus line on the next statement.
        </p>
        <p className="pt-2">
          <a
            href={`/wages/commission/${view.id}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
            className={backLinkClass}
          >
            Statement (PDF)
          </a>
        </p>
      </section>

      {view.items.length === 0 ? (
        <p className="text-sm text-charcoal/70">No payments are counted this month.</p>
      ) : (
        <ul className="space-y-3">
          {view.items.map((item) => (
            <ItemCard key={item.key} item={item} />
          ))}
        </ul>
      )}

      <Actions view={view} today={today} />
    </div>
  );
}
```

(`getCommissionStatement` is the core function from Task 4: it takes a store, the actor and the id.)

- [ ] **Step 4: The PDF route**

`apps/admin/src/app/(staff)/wages/commission/[statementId]/pdf/route.ts`:

```ts
import { getDb, loadCommissionStatementDocument } from "@ace/core";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { renderCommissionStatementPdf } from "@/lib/commission-pdf";
import { logoForPdf } from "@/lib/invoice-pdf";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ statementId: string }> },
) {
  const staff = await requireStaff(["OWNER"]); // every route starts with this
  const { statementId } = await params;
  if (!z.uuid().safeParse(statementId).success) return new Response("Not found", { status: 404 });
  const actor = await toActor(staff);
  const loaded = await loadCommissionStatementDocument(getDb(), actor, statementId);
  if (!loaded) return new Response("Not found", { status: 404 });
  const bytes = await renderCommissionStatementPdf(loaded.doc, await logoForPdf(actor));
  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${loaded.filename}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
```

- [ ] **Step 5: Run the checks**

From `apps/admin`: `npx.cmd vitest run "src/app/(staff)/wages/owner-only.test.ts"` (it picks the new files up by itself and must pass). Root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`. (Do not start a dev server or run `next build`.)

- [ ] **Step 6: Commit**

```bash
git add "apps/admin/src/app/(staff)/wages/commission/page.tsx" "apps/admin/src/app/(staff)/wages/commission/[statementId]/page.tsx" "apps/admin/src/app/(staff)/wages/commission/[statementId]/actions.ts" "apps/admin/src/app/(staff)/wages/commission/[statementId]/pdf/route.ts"
git commit -m "feat(commission): commission list, statement page and PDF route"
```

---

### Task 9: Freeze the UIF percentages on approved pay sheets

**Files:**
- Modify: `packages/core/src/wages/sheet.ts`, `packages/core/src/wages/lifecycle.ts`
- Create: `packages/core/src/wages/uif-freeze.db.test.ts`

**Interfaces:**
- Consumes: Task 1 columns `PaySheet.uifEmployeeBps` and `PaySheet.uifEmployerBps` (nullable). Wages helpers `readySheet`-style set-up from `packages/core/src/wages/lifecycle.db.test.ts` (read it first), `setDefaultUif`, `makeNamedWorker`, `giveRate`, `giveDay`, `makeSheetRow`, `AFTER_MARCH` (`wages/test-helpers.ts`).
- Produces: no new names. Behaviour: approving a sheet stores the two percentages it was worked out with; `SheetView.uifEmployeeBps` / `uifEmployerBps` for an APPROVED or PAID sheet are those stored values (the current settings when a sheet has none stored); reopening clears them.

This is the 8b follow-up: today a frozen sheet and its payslips show the UIF percent from the current setting, which changes if the owner edits the setting after approval. The pay amounts were always frozen; only the printed percentage moves.

- [ ] **Step 1: Write the failing test**

`packages/core/src/wages/uif-freeze.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { approveSheet, reopenSheet } from "./lifecycle";
import { getSheet } from "./sheet";
import {
  AFTER_MARCH,
  giveDay,
  giveRate,
  makeNamedWorker,
  makeSheetRow,
  setDefaultUif,
} from "./test-helpers";

type Tx = Parameters<typeof giveRate>[0];

/** A March 2099 sheet with one worker and 3 days, ready to approve, with the UIF settings at 1.5% and 1.25%. */
async function readySheet(tx: Tx) {
  await setDefaultUif(tx);
  await tx.wagesSettings.update({
    where: { id: "singleton" },
    data: { uifEmployeeBps: 150, uifEmployerBps: 125 },
    select: { id: true },
  });
  const w = await makeNamedWorker(tx, "ZZ E2E Mia");
  await giveRate(tx, w.memberId, "2099-01-01", 35000);
  for (const d of ["2099-03-02", "2099-03-03", "2099-03-04"]) await giveDay(tx, w, d);
  return makeSheetRow(tx, "2099-03-02");
}

const setUif = (tx: Tx, employee: number, employer: number) =>
  tx.wagesSettings.update({
    where: { id: "singleton" },
    data: { uifEmployeeBps: employee, uifEmployerBps: employer },
    select: { id: true },
  });

describe.skipIf(!dbTestsEnabled)("UIF percentages on an approved sheet", () => {
  it("follows the setting while the sheet is a draft", async () => {
    await withRollback(async (tx) => {
      const sheet = await readySheet(tx);
      expect(await getSheet(tx, owner, sheet.id, AFTER_MARCH)).toMatchObject({
        uifEmployeeBps: 150,
        uifEmployerBps: 125,
      });
      await setUif(tx, 200, 200);
      expect(await getSheet(tx, owner, sheet.id, AFTER_MARCH)).toMatchObject({
        uifEmployeeBps: 200,
        uifEmployerBps: 200,
      });
    });
  });

  it("stores the percentages at approval and keeps showing them when the setting changes", async () => {
    await withRollback(async (tx) => {
      const sheet = await readySheet(tx);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      const row = await tx.paySheet.findUniqueOrThrow({ where: { id: sheet.id } });
      expect(row.uifEmployeeBps).toBe(150);
      expect(row.uifEmployerBps).toBe(125);
      await setUif(tx, 200, 200);
      const view = (await getSheet(tx, owner, sheet.id, AFTER_MARCH))!;
      expect(view.uifEmployeeBps).toBe(150);
      expect(view.uifEmployerBps).toBe(125);
    });
  });

  it("clears them when the sheet is reopened, so it follows the setting again", async () => {
    await withRollback(async (tx) => {
      const sheet = await readySheet(tx);
      await approveSheet(tx, owner, sheet.id, AFTER_MARCH);
      await reopenSheet(tx, owner, { sheetId: sheet.id, reason: "check" });
      const row = await tx.paySheet.findUniqueOrThrow({ where: { id: sheet.id } });
      expect(row.uifEmployeeBps).toBeNull();
      expect(row.uifEmployerBps).toBeNull();
      await setUif(tx, 200, 200);
      expect(await getSheet(tx, owner, sheet.id, AFTER_MARCH)).toMatchObject({ uifEmployeeBps: 200 });
    });
  });

  it("shows the current setting for a sheet approved before the percentages were stored", async () => {
    await withRollback(async (tx) => {
      await setDefaultUif(tx);
      const sheet = await makeSheetRow(tx, "2099-03-02", {
        status: "APPROVED",
        approvedAt: new Date(),
        approvedById: "ZZ E2E",
      });
      await setUif(tx, 150, 125);
      expect(await getSheet(tx, owner, sheet.id, AFTER_MARCH)).toMatchObject({
        uifEmployeeBps: 150,
        uifEmployerBps: 125,
      });
    });
  });
});
```

- [ ] **Step 2: Run to see it fail**

From `packages/core`: `node scripts/test-db.mjs src/wages/uif-freeze.db.test.ts` (the second test fails: the view follows the changed setting).

- [ ] **Step 3: Change the code**

`wages/sheet.ts`, in `loadSheet`: add `uifEmployeeBps: true, uifEmployerBps: true,` to the pay sheet `select` (next to `paidOn: true`), and replace the two view lines with:

```ts
    // An approved or paid sheet shows the percentages it was approved with (none stored: the setting).
    uifEmployeeBps:
      sheet.status !== "DRAFT" && sheet.uifEmployeeBps !== null
        ? sheet.uifEmployeeBps
        : settings.uifEmployeeBps,
    uifEmployerBps:
      sheet.status !== "DRAFT" && sheet.uifEmployerBps !== null
        ? sheet.uifEmployerBps
        : settings.uifEmployerBps,
```

`wages/lifecycle.ts`: in `approveSheet` the update data becomes `{ status: "APPROVED", approvedAt: now, approvedById: actor.id, uifEmployeeBps: view.uifEmployeeBps, uifEmployerBps: view.uifEmployerBps }` (the draft view holds the percentages the lines were worked out with); in `reopenSheet` the update data gains `uifEmployeeBps: null, uifEmployerBps: null`.

- [ ] **Step 4: Run the tests**

From `packages/core`: `node scripts/test-db.mjs src/wages/uif-freeze.db.test.ts src/wages/lifecycle.db.test.ts src/wages/sheet.db.test.ts src/wages/documents.db.test.ts src/wages/protection.db.test.ts` and `npx.cmd vitest run src/wages`. All must pass.

- [ ] **Step 5: Checks and commit**

Root: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`.

```bash
git add packages/core/src/wages/sheet.ts packages/core/src/wages/lifecycle.ts packages/core/src/wages/uif-freeze.db.test.ts
git commit -m "fix(wages): freeze the UIF percentages on approved pay sheets"
```

---

### Task 10: Owner-only guard, documentation and final checks

**Files:**
- Create: `apps/admin/src/app/(staff)/customers/commission-owner-only.test.ts`
- Modify: `docs/ARCHITECTURE.md` (a "Module 8c: Commission" section)

**Interfaces:**
- Consumes: the files from Tasks 7 and 8.
- Produces: a test that fails if commission data can reach a manager, and the documentation.

- [ ] **Step 1: Write the guard test**

`apps/admin/src/app/(staff)/customers/commission-owner-only.test.ts`:

```ts
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The manager must never receive commission data. Two guards: the customer action and card are owner only,
// and no file outside the places below uses a commission function at all.

const SRC = join(__dirname, "..", "..", ".."); // apps/admin/src
const customers = __dirname;
const text = (file: string): string => readFileSync(file, "utf8");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

describe("brought in by is owner only", () => {
  it("setBroughtByAction starts with an owner check", () => {
    const source = text(join(customers, "actions.ts"));
    const start = source.indexOf("export async function setBroughtByAction");
    expect(start).toBeGreaterThan(-1);
    const rest = source.slice(start + 10);
    const next = rest.indexOf("export async function");
    const body = next === -1 ? rest : rest.slice(0, next);
    expect(body).toContain('requireStaff(["OWNER"])');
    expect(body).not.toMatch(/MANAGEMENT|MANAGER/);
  });

  it("the customer page shows the card to the owner only", () => {
    const page = text(join(customers, "[id]", "page.tsx"));
    expect(page).toMatch(/staff\.role === "OWNER"[^<]*[\s\S]{0,120}<BroughtByCard/);
  });
});

describe("commission functions are used in the owner's places only", () => {
  const COMMISSION_CALLS =
    /\b(getBroughtBy|setBroughtBy|listCommissionStaff|getCommissionSettings|updateCommissionSettings|ensureCommissionStatements|listCommissionStatements|getCommissionStatement|approveStatement|markStatementPaid|reopenStatement|loadCommissionStatementDocument)\b/;
  const allowed = (file: string): boolean => {
    const rel = file.slice(SRC.length + 1).replaceAll("\\", "/");
    return (
      rel.startsWith("app/(staff)/wages/") ||
      rel === "app/(staff)/customers/actions.ts" ||
      rel === "app/(staff)/customers/[id]/page.tsx" ||
      rel === "app/(staff)/customers/[id]/brought-by-card.tsx" ||
      rel.startsWith("lib/commission-") ||
      rel === "app/(staff)/customers/commission-owner-only.test.ts"
    );
  };

  it("finds the source files", () => {
    expect(files(SRC).length).toBeGreaterThan(50);
  });

  for (const file of files(SRC).filter((f) => /\.(ts|tsx)$/.test(f))) {
    if (allowed(file)) continue;
    const rel = file.slice(SRC.length + 1);
    it(`${rel} does not use commission functions`, () => {
      expect(text(file)).not.toMatch(COMMISSION_CALLS);
    });
  }
});
```

Run it from `apps/admin`: `npx.cmd vitest run "src/app/(staff)/customers/commission-owner-only.test.ts"`. If `SRC` resolves to the wrong folder (the test finds fewer than 50 files), fix the `join` so it points at `apps/admin/src`, and say so in your report.

- [ ] **Step 2: Documentation**

Open `docs/ARCHITECTURE.md`, read the "Module 8b" section for its length and style, and add a "Module 8c: Commission" section after it, in the same style, covering exactly:
- What it is for: the manager's monthly commission, owner only, nothing sent automatically, PDF for the owner to send.
- The three rules and the clawback, in plain words, with the three rates and the first-year months being settings, and the order in which a statement picks payments (everything received by the end of the month and not yet counted).
- The data: `Customer.broughtById`, the six commission settings, `commission_statements`, `commission_lines`; frozen lines; no foreign key on the allocation id and why (an allocation can grow or be removed); delta counting; clawback lines and `reversesLineId`.
- Safety: owner only at three levels (core `assertRole`, admin `requireStaff(["OWNER"])` and the scan tests, and the DB: RLS, no `ace_portal` grant, three guard triggers); the manager never receives `broughtById` (`getCustomer` omits it; audit entity `commission_link`).
- Locking: salt 11, one global key, taken by approve, mark paid, reopen, settings and brought-by; never held together with another lock.
- Pages and routes (`/wages/commission`, `/wages/commission/<id>`, the PDF route, the settings form, the customer card).
- **Known limits** (list each): commission tax and UIF are for the accountant; the screens support one earner (the commission manager); money counted on a statement is never changed after approval, so a later correction is a minus line; a voided or removed payment is noticed when the next statement is drafted, not at the moment it is voided; changing "brought in by" affects only payments not yet counted; the first monthly invoice means the earliest ISSUED monthly invoice, so issuing an earlier month later moves it; the list page works out each draft live (at most 36 statements are shown); an anonymised customer shows as "Anonymised customer" on old statements; a month is approved only after it ends and in order; payments before the start date earn nothing; the rates apply to every unapproved item when they change.
- The 8b follow-up: approved pay sheets keep the UIF percentages they were approved with (two columns on `pay_sheets`; a sheet approved before the migration shows the current setting).
- **Go live** list: apply the 8c migration to the live database (after the earlier waiting ones); set the commission manager and the start date in Wages, Settings; set "Brought in by" on each customer the manager brought in (everyone else stays on the owner); check the first draft before approving.
Use no em dashes or en dashes.

- [ ] **Step 3: Final checks**

Run from the repo root: `npm.cmd test` (all of admin, core, ui must pass; DB tests are skipped without the flag), `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`. Then from `packages/core`: `node scripts/test-db.mjs src/commission/protection.db.test.ts src/commission/settings.db.test.ts src/commission/brought-by.db.test.ts src/commission/statement.db.test.ts src/commission/lifecycle.db.test.ts src/commission/documents.db.test.ts src/customers/privacy-coverage.test.ts src/wages/documents.db.test.ts src/wages/uif-freeze.db.test.ts src/wages/lifecycle.db.test.ts`. Report the counts. Do not run `next build` (the controller does that with no dev server running).

- [ ] **Step 4: Commit**

```bash
git add "apps/admin/src/app/(staff)/customers/commission-owner-only.test.ts" docs/ARCHITECTURE.md
git commit -m "docs(commission): owner-only guard test and Module 8c architecture notes"
```
