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
