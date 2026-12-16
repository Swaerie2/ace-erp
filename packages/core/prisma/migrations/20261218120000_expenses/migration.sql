-- Expenses (stage 10a): categories, expenses with slip photos, and monthly expenses the system adds by itself.

-- CreateEnum
CREATE TYPE "ExpensePaidWith" AS ENUM ('CASH', 'CARD', 'EFT');

-- CreateEnum
CREATE TYPE "ExpenseSource" AS ENUM ('MANUAL', 'MONTHLY');

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slipRequired" BOOLEAN NOT NULL DEFAULT false,
    "asksLitres" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "spentOn" DATE NOT NULL,
    "supplier" TEXT NOT NULL,
    "paidWith" "ExpensePaidWith" NOT NULL,
    "litresMilli" INTEGER,
    "note" TEXT,
    "slipKey" TEXT,
    "slipAddedAt" TIMESTAMP(3),
    "source" "ExpenseSource" NOT NULL DEFAULT 'MANUAL',
    "monthlyExpenseId" UUID,
    "forMonth" DATE,
    "loggedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "voidedById" UUID,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monthly_expenses" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "supplier" TEXT NOT NULL,
    "categoryId" UUID NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "paidWith" "ExpensePaidWith" NOT NULL,
    "dayOfMonth" INTEGER NOT NULL,
    "startsMonth" DATE NOT NULL,
    "endsMonth" DATE,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monthly_expenses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "expense_categories_sortOrder_idx" ON "expense_categories"("sortOrder");

-- CreateIndex
CREATE INDEX "expenses_spentOn_idx" ON "expenses"("spentOn");

-- CreateIndex
CREATE INDEX "expenses_categoryId_idx" ON "expenses"("categoryId");

-- CreateIndex
CREATE INDEX "expenses_loggedById_createdAt_idx" ON "expenses"("loggedById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_monthlyExpenseId_forMonth_key" ON "expenses"("monthlyExpenseId", "forMonth");

-- CreateIndex
CREATE INDEX "monthly_expenses_active_idx" ON "monthly_expenses"("active");

-- CreateIndex
CREATE INDEX "monthly_expenses_categoryId_idx" ON "monthly_expenses"("categoryId");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_monthlyExpenseId_fkey" FOREIGN KEY ("monthlyExpenseId") REFERENCES "monthly_expenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_loggedById_fkey" FOREIGN KEY ("loggedById") REFERENCES "staff_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monthly_expenses" ADD CONSTRAINT "monthly_expenses_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- The nine starting categories (the owner can add, rename and switch off in the app)
-- ---------------------------------------------------------------------------
INSERT INTO "expense_categories" ("id", "name", "slipRequired", "asksLitres", "sortOrder") VALUES
  (gen_random_uuid(), 'Diesel', true, true, 1),
  (gen_random_uuid(), 'Petrol', true, true, 2),
  (gen_random_uuid(), 'Vehicle repairs and service', false, false, 3),
  (gen_random_uuid(), 'Tools and equipment', false, false, 4),
  (gen_random_uuid(), 'Materials and plants', false, false, 5),
  (gen_random_uuid(), 'Chemicals', false, false, 6),
  (gen_random_uuid(), 'Insurance', false, false, 7),
  (gen_random_uuid(), 'Phone and data', false, false, 8),
  (gen_random_uuid(), 'Other', false, false, 9);


-- ---------------------------------------------------------------------------
-- Protections and rules (same pattern as the earlier migrations)
-- ---------------------------------------------------------------------------
ALTER TABLE "expense_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "monthly_expenses" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['expense_categories', 'expenses', 'monthly_expenses'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- The portal login (ace_portal) gets NO grant on these tables: expenses are staff only.

-- A category name is unique among switched on categories, ignoring case and outer white space (spaces, tabs, line breaks).
CREATE UNIQUE INDEX "expense_categories_active_name_key" ON "expense_categories" (lower(btrim("name", E' \t\r\n'))) WHERE "active";

ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_name" CHECK (char_length(btrim("name", E' \t\r\n')) BETWEEN 1 AND 60);
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_sort" CHECK ("sortOrder" >= 0);

ALTER TABLE "expenses" ADD CONSTRAINT "expenses_amount" CHECK ("amountCents" BETWEEN 1 AND 100000000);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_litres" CHECK ("litresMilli" IS NULL OR "litresMilli" > 0);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_supplier" CHECK (char_length(btrim("supplier", E' \t\r\n')) BETWEEN 1 AND 120);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_note" CHECK ("note" IS NULL OR char_length("note") <= 500);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_void_shape" CHECK (
  ("voidedAt" IS NULL AND "voidReason" IS NULL AND "voidedById" IS NULL)
  OR ("voidedAt" IS NOT NULL AND "voidedById" IS NOT NULL AND "voidReason" IS NOT NULL
      AND char_length(btrim("voidReason", E' \t\r\n')) BETWEEN 1 AND 200)
);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_slip_shape" CHECK (("slipKey" IS NULL) = ("slipAddedAt" IS NULL));
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_slip_key" CHECK (
  "slipKey" IS NULL
  OR "slipKey" ~ '^slips/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$'
);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_source_shape" CHECK (
  ("source" = 'MANUAL' AND "monthlyExpenseId" IS NULL AND "forMonth" IS NULL)
  OR ("source" = 'MONTHLY' AND "monthlyExpenseId" IS NOT NULL AND "forMonth" IS NOT NULL
      AND EXTRACT(DAY FROM "forMonth") = 1)
);

ALTER TABLE "monthly_expenses" ADD CONSTRAINT "monthly_expenses_amount" CHECK ("amountCents" BETWEEN 1 AND 100000000);
ALTER TABLE "monthly_expenses" ADD CONSTRAINT "monthly_expenses_day" CHECK ("dayOfMonth" BETWEEN 1 AND 28);
ALTER TABLE "monthly_expenses" ADD CONSTRAINT "monthly_expenses_months" CHECK (
  EXTRACT(DAY FROM "startsMonth") = 1
  AND ("endsMonth" IS NULL OR (EXTRACT(DAY FROM "endsMonth") = 1 AND "endsMonth" >= "startsMonth"))
);
ALTER TABLE "monthly_expenses" ADD CONSTRAINT "monthly_expenses_text" CHECK (
  char_length(btrim("name", E' \t\r\n')) BETWEEN 1 AND 80
  AND char_length(btrim("supplier", E' \t\r\n')) BETWEEN 1 AND 120
  AND ("note" IS NULL OR char_length("note") <= 500)
);

-- A category is never deleted; it is switched off.
CREATE FUNCTION expense_categories_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'expense categories cannot be deleted; switch them off instead';
END $$;
CREATE TRIGGER expense_categories_guard
  BEFORE DELETE ON "expense_categories"
  FOR EACH ROW EXECUTE FUNCTION expense_categories_guard();

-- An expense is never deleted; who logged it and where it came from never change; a kept slip is never removed
-- (it can be replaced); a voided expense stays voided, and its amount and category never change (also not in the same update that voids it).
CREATE FUNCTION expenses_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'expenses cannot be deleted; void them instead';
  END IF;
  IF NEW."source" <> OLD."source"
     OR NEW."monthlyExpenseId" IS DISTINCT FROM OLD."monthlyExpenseId"
     OR NEW."forMonth" IS DISTINCT FROM OLD."forMonth"
     OR NEW."loggedById" <> OLD."loggedById"
     OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'who logged an expense and where it came from cannot change';
  END IF;
  IF OLD."slipKey" IS NOT NULL AND NEW."slipKey" IS NULL THEN
    RAISE EXCEPTION 'A slip cannot be removed once it is kept';
  END IF;
  IF OLD."voidedAt" IS NOT NULL AND (
       NEW."voidedAt" IS DISTINCT FROM OLD."voidedAt"
       OR NEW."voidReason" IS DISTINCT FROM OLD."voidReason"
       OR NEW."voidedById" IS DISTINCT FROM OLD."voidedById") THEN
    RAISE EXCEPTION 'a voided expense stays voided';
  END IF;
  IF NEW."voidedAt" IS NOT NULL
     AND (NEW."amountCents" <> OLD."amountCents" OR NEW."categoryId" <> OLD."categoryId") THEN
    RAISE EXCEPTION 'the amount and category of a voided expense cannot change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expenses_guard
  BEFORE UPDATE OR DELETE ON "expenses"
  FOR EACH ROW EXECUTE FUNCTION expenses_guard();

-- A monthly expense is never deleted, switching it off is final, and who set it up never changes.
CREATE FUNCTION monthly_expenses_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'monthly expenses cannot be deleted; switch them off instead';
  END IF;
  IF NOT OLD."active" AND NEW."active" THEN
    RAISE EXCEPTION 'a switched off monthly expense cannot be switched on again';
  END IF;
  IF NEW."createdById" <> OLD."createdById" OR NEW."createdAt" <> OLD."createdAt" THEN
    RAISE EXCEPTION 'who set up a monthly expense cannot change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER monthly_expenses_guard
  BEFORE UPDATE OR DELETE ON "monthly_expenses"
  FOR EACH ROW EXECUTE FUNCTION monthly_expenses_guard();
