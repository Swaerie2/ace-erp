-- Wages (stage 8b): day rates, half-month pay sheets, frozen sheet lines, extra pay lines and the UIF settings.

-- CreateEnum
CREATE TYPE "PaySheetStatus" AS ENUM ('DRAFT', 'APPROVED', 'PAID');

-- CreateEnum
CREATE TYPE "PayAdjustmentKind" AS ENUM ('BONUS', 'PAID_TIME_OFF', 'ADVANCE', 'LOAN_REPAYMENT', 'FINE');

-- AlterTable
ALTER TABLE "wages_settings" ADD COLUMN     "uifEmployeeBps" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN     "uifEmployerBps" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN     "uifReference" TEXT;

-- CreateTable
CREATE TABLE "worker_rates" (
    "id" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "dayRateCents" INTEGER NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "worker_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_sheets" (
    "id" UUID NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "payDate" DATE NOT NULL,
    "status" "PaySheetStatus" NOT NULL DEFAULT 'DRAFT',
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "paidOn" DATE,
    "paidById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pay_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_sheet_lines" (
    "id" UUID NOT NULL,
    "sheetId" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "workerName" TEXT NOT NULL,
    "jobTitle" TEXT NOT NULL,
    "fullDays" INTEGER NOT NULL,
    "halfDays" INTEGER NOT NULL,
    "dayDetail" JSONB NOT NULL,
    "daysPayCents" INTEGER NOT NULL,
    "extraGrossCents" INTEGER NOT NULL,
    "grossCents" INTEGER NOT NULL,
    "uifEmployeeCents" INTEGER NOT NULL,
    "uifEmployerCents" INTEGER NOT NULL,
    "deductionsCents" INTEGER NOT NULL,
    "netCents" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pay_sheet_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_adjustments" (
    "id" UUID NOT NULL,
    "sheetId" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "kind" "PayAdjustmentKind" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pay_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "worker_rates_memberId_effectiveFrom_key" ON "worker_rates"("memberId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "pay_sheets_periodStart_key" ON "pay_sheets"("periodStart");

-- CreateIndex
CREATE INDEX "pay_sheet_lines_memberId_idx" ON "pay_sheet_lines"("memberId");

-- CreateIndex
CREATE UNIQUE INDEX "pay_sheet_lines_sheetId_memberId_key" ON "pay_sheet_lines"("sheetId", "memberId");

-- CreateIndex
CREATE INDEX "pay_adjustments_sheetId_idx" ON "pay_adjustments"("sheetId");

-- CreateIndex
CREATE INDEX "pay_adjustments_memberId_idx" ON "pay_adjustments"("memberId");

-- AddForeignKey
ALTER TABLE "worker_rates" ADD CONSTRAINT "worker_rates_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "team_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_sheet_lines" ADD CONSTRAINT "pay_sheet_lines_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "pay_sheets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_sheet_lines" ADD CONSTRAINT "pay_sheet_lines_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "team_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_adjustments" ADD CONSTRAINT "pay_adjustments_sheetId_fkey" FOREIGN KEY ("sheetId") REFERENCES "pay_sheets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_adjustments" ADD CONSTRAINT "pay_adjustments_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "team_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Protections and rules (same pattern as the earlier migrations)
-- ---------------------------------------------------------------------------
ALTER TABLE "worker_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pay_sheets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pay_sheet_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pay_adjustments" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['worker_rates', 'pay_sheets', 'pay_sheet_lines', 'pay_adjustments'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- The portal login (ace_portal) gets NO grant on these tables: wages are owner only.

ALTER TABLE "worker_rates" ADD CONSTRAINT "worker_rates_amount" CHECK ("dayRateCents" BETWEEN 1 AND 10000000);

ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_period_shape" CHECK (
  (EXTRACT(DAY FROM "periodStart") = 1 AND "periodEnd" = "periodStart" + 14)
  OR (EXTRACT(DAY FROM "periodStart") = 16
      AND "periodEnd" = (date_trunc('month', "periodStart") + interval '1 month - 1 day')::date)
);
ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_pay_date" CHECK ("payDate" = "periodEnd");
ALTER TABLE "pay_sheets" ADD CONSTRAINT "pay_sheets_status_shape" CHECK (
  ("status" = 'DRAFT' AND "approvedAt" IS NULL AND "approvedById" IS NULL AND "paidOn" IS NULL AND "paidById" IS NULL)
  OR ("status" = 'APPROVED' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "paidOn" IS NULL AND "paidById" IS NULL)
  OR ("status" = 'PAID' AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "paidOn" IS NOT NULL AND "paidById" IS NOT NULL)
);

ALTER TABLE "pay_sheet_lines" ADD CONSTRAINT "pay_sheet_lines_counts" CHECK ("fullDays" >= 0 AND "halfDays" >= 0);
ALTER TABLE "pay_sheet_lines" ADD CONSTRAINT "pay_sheet_lines_amounts" CHECK (
  "daysPayCents" >= 0 AND "extraGrossCents" >= 0 AND "grossCents" >= 0 AND "uifEmployeeCents" >= 0
  AND "uifEmployerCents" >= 0 AND "deductionsCents" >= 0 AND "netCents" >= 0
);
ALTER TABLE "pay_sheet_lines" ADD CONSTRAINT "pay_sheet_lines_gross_sum" CHECK ("grossCents" = "daysPayCents" + "extraGrossCents");
ALTER TABLE "pay_sheet_lines" ADD CONSTRAINT "pay_sheet_lines_net_sum" CHECK ("netCents" = "grossCents" - "uifEmployeeCents" - "deductionsCents");
ALTER TABLE "pay_sheet_lines" ADD CONSTRAINT "pay_sheet_lines_detail_array" CHECK (jsonb_typeof("dayDetail") = 'array');

ALTER TABLE "pay_adjustments" ADD CONSTRAINT "pay_adjustments_amount" CHECK ("amountCents" BETWEEN 1 AND 10000000);
ALTER TABLE "pay_adjustments" ADD CONSTRAINT "pay_adjustments_note" CHECK (char_length(btrim("note")) BETWEEN 1 AND 200);

ALTER TABLE "wages_settings" ADD CONSTRAINT "wages_settings_uif_rates" CHECK (
  "uifEmployeeBps" BETWEEN 0 AND 1000 AND "uifEmployerBps" BETWEEN 0 AND 1000
);
ALTER TABLE "wages_settings" ADD CONSTRAINT "wages_settings_uif_reference" CHECK (
  "uifReference" IS NULL OR char_length("uifReference") BETWEEN 1 AND 40
);

-- A pay sheet is never deleted, a paid one is final, and the period never changes.
CREATE FUNCTION pay_sheets_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay sheets cannot be deleted';
  END IF;
  IF OLD."status" = 'PAID' THEN
    RAISE EXCEPTION 'a paid pay sheet is final';
  END IF;
  IF NEW."periodStart" <> OLD."periodStart" OR NEW."periodEnd" <> OLD."periodEnd" OR NEW."payDate" <> OLD."payDate" THEN
    RAISE EXCEPTION 'the period of a pay sheet cannot change';
  END IF;
  IF OLD."status" = 'DRAFT' AND NEW."status" = 'PAID' THEN
    RAISE EXCEPTION 'a pay sheet must be approved before it is paid';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pay_sheets_guard
  BEFORE UPDATE OR DELETE ON "pay_sheets"
  FOR EACH ROW EXECUTE FUNCTION pay_sheets_guard();

-- Frozen lines: written only while the sheet is APPROVED (just after approval), never changed, removed only
-- once the sheet is back to DRAFT (reopen).
CREATE FUNCTION pay_sheet_lines_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sheet_status "PaySheetStatus";
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'pay sheet lines are frozen and cannot be changed';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "status" INTO sheet_status FROM "pay_sheets" WHERE "id" = NEW."sheetId";
    IF sheet_status IS DISTINCT FROM 'APPROVED' THEN
      RAISE EXCEPTION 'pay sheet lines can only be written while a sheet is being approved';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "status" INTO sheet_status FROM "pay_sheets" WHERE "id" = OLD."sheetId";
  IF sheet_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'pay sheet lines can only be removed when the sheet is reopened';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER pay_sheet_lines_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "pay_sheet_lines"
  FOR EACH ROW EXECUTE FUNCTION pay_sheet_lines_guard();

-- Extra pay lines change only while the sheet is a draft, and are never edited (remove and add again).
CREATE FUNCTION pay_adjustments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sheet_status "PaySheetStatus";
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'pay adjustments cannot be edited; remove the line and add it again';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "status" INTO sheet_status FROM "pay_sheets" WHERE "id" = NEW."sheetId";
  ELSE
    SELECT "status" INTO sheet_status FROM "pay_sheets" WHERE "id" = OLD."sheetId";
  END IF;
  IF sheet_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'pay adjustments can only change while the pay sheet is a draft';
  END IF;
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER pay_adjustments_guard
  BEFORE INSERT OR UPDATE OR DELETE ON "pay_adjustments"
  FOR EACH ROW EXECUTE FUNCTION pay_adjustments_guard();
