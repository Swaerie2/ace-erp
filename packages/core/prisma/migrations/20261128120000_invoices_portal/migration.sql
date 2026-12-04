-- Module 5b: portal invoices, "I have paid", and private invoice links.
-- Adds columns, one new table, two safety rules on payment reports, and exact column-level rights for the
-- ace_portal role. No existing row is changed or removed, and no row is inserted. Every statement is safe on
-- existing data: the new columns have defaults, the new table starts empty, and the two payment_reports rules
-- hold for an empty table (the controller checks before applying that no invoice already has two WAITING
-- reports and no report has a paidOn before 2000).

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN "whatsappOk" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "invoice_settings" ADD COLUMN "alertEmail" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "invoice_links" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstViewedAt" TIMESTAMP(3),
    "lastViewedAt" TIMESTAMP(3),

    CONSTRAINT "invoice_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoice_links_tokenHash_key" ON "invoice_links"("tokenHash");

-- CreateIndex
CREATE INDEX "invoice_links_invoiceId_idx" ON "invoice_links"("invoiceId");

-- AddForeignKey
ALTER TABLE "invoice_links" ADD CONSTRAINT "invoice_links_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Protections (same rules as the earlier migrations)
-- ---------------------------------------------------------------------------
ALTER TABLE "invoice_links" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "invoice_links" FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- The alert address is empty or a lowercase address with an @ (checked again by the app).
ALTER TABLE "invoice_settings"
  ADD CONSTRAINT "invoice_settings_alert_email_form"
  CHECK ("alertEmail" = '' OR ("alertEmail" = lower("alertEmail") AND "alertEmail" LIKE '%_@_%'));

-- A link always expires after it was made.
ALTER TABLE "invoice_links"
  ADD CONSTRAINT "invoice_links_expires_after_created" CHECK ("expiresAt" > "createdAt");

-- One waiting "I have paid" report per invoice (the app checks first; this is the backstop for two taps at once).
CREATE UNIQUE INDEX "payment_reports_one_waiting_per_invoice" ON "payment_reports" ("invoiceId")
  WHERE "status" = 'WAITING';

-- A reported payment date before 2000 is a typing slip.
ALTER TABLE "payment_reports"
  ADD CONSTRAINT "payment_reports_paid_on_sane" CHECK ("paidOn" >= DATE '2000-01-01');

-- The typed bank reference is short (the app allows 60 characters; the database is the backstop at 100).
ALTER TABLE "payment_reports"
  ADD CONSTRAINT "payment_reports_reference_length"
  CHECK ("reference" IS NULL OR char_length("reference") <= 100);

-- ---------------------------------------------------------------------------
-- The ace_portal role gains exactly the columns the portal invoice functions need, column by column, and
-- nothing else. Every policy is USING (true): each portal query carries its own scope in its WHERE clause
-- (the Module 4 rule). The portal never writes invoices, invoice lines, payments, allocations or settings, and
-- never reads invoices.contentHash, payments.reference, payments.note or payments.voidReason, staff ids, the
-- void reason, the email status, invoice_counters or contacts.whatsappOk. Frozen by portal-role.db.test.ts.
-- ---------------------------------------------------------------------------

-- Invoices: read-only. The policy hides drafts from the portal role altogether, so even a portal query that
-- forgets its own status filter can never see a draft. Issued and void invoices are told apart by status.
GRANT SELECT (
  "id", "customerId", "billToCustomerId", "kind", "serviceMonth", "status", "numberYear", "numberSeq",
  "issuedAt", "dueDate", "totalCents", "recipientName", "recipientAddress", "bankSnapshot", "voidedAt"
) ON "invoices" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "invoices" AS PERMISSIVE FOR SELECT TO "ace_portal" USING ("status" <> 'DRAFT');

-- Lines and allocations are readable only when their invoice is visible to the portal role. The subquery on
-- "invoices" runs as the portal role and so goes through the invoices policy above: a draft's lines and
-- allocations are never readable, even if a query forgets its own filter.
GRANT SELECT ("id", "invoiceId", "sortOrder", "kind", "description", "amountCents") ON "invoice_lines" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "invoice_lines" AS PERMISSIVE FOR SELECT TO "ace_portal"
  USING (EXISTS (SELECT 1 FROM "invoices" i WHERE i."id" = "invoice_lines"."invoiceId"));

-- Payments: enough to work out what is owed, never the typed reference, note or void reason.
GRANT SELECT ("id", "paymentId", "invoiceId", "amountCents") ON "payment_allocations" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "payment_allocations" AS PERMISSIVE FOR SELECT TO "ace_portal"
  USING (EXISTS (SELECT 1 FROM "invoices" i WHERE i."id" = "payment_allocations"."invoiceId"));

GRANT SELECT ("id", "payerCustomerId", "receivedOn", "amountCents", "voidedAt") ON "payments" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "payments" AS PERMISSIVE FOR SELECT TO "ace_portal" USING (true);

-- "I have paid": the portal reads the state of reports and adds a new one. Prisma always writes the id, the status
-- and the created time in an insert (it fills their defaults itself), so those three columns are granted too; the
-- policy lets the portal insert only a WAITING report (never a confirmed or dismissed one) and only for an
-- ISSUED invoice that exists (a draft, void or unknown invoice is refused), and it cannot set resolvedAt or
-- resolvedById at all.
GRANT SELECT ("id", "invoiceId", "status", "paidOn", "createdAt") ON "payment_reports" TO "ace_portal";
GRANT INSERT ("id", "invoiceId", "reportedByContactId", "paidOn", "reference", "status", "createdAt")
  ON "payment_reports" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "payment_reports" AS PERMISSIVE FOR SELECT TO "ace_portal" USING (true);
CREATE POLICY "ace_portal_insert" ON "payment_reports" AS PERMISSIVE FOR INSERT TO "ace_portal"
  WITH CHECK (
    "status" = 'WAITING'
    AND EXISTS (
      SELECT 1 FROM "invoices" i WHERE i."id" = "payment_reports"."invoiceId" AND i."status" = 'ISSUED'
    )
  );

-- Private invoice links: read the hash and state, and note when a link was first and last opened. The two view
-- times are readable too, because "set the first view only if it is still empty" has to look at the column.
GRANT SELECT ("id", "invoiceId", "tokenHash", "expiresAt", "revokedAt", "firstViewedAt", "lastViewedAt")
  ON "invoice_links" TO "ace_portal";
GRANT UPDATE ("firstViewedAt", "lastViewedAt") ON "invoice_links" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "invoice_links" AS PERMISSIVE FOR SELECT TO "ace_portal" USING (true);
CREATE POLICY "ace_portal_update" ON "invoice_links" AS PERMISSIVE FOR UPDATE TO "ace_portal" USING (true) WITH CHECK (true);

-- Settings: only the staff alert address (plus the fixed singleton key, which Prisma adds to every read), so the
-- portal knows where to send the "client reported a payment" alert. The bank details, the late fee and the due
-- days stay hidden from the portal (the bank details it shows are frozen on each invoice).
GRANT SELECT ("id", "alertEmail") ON "invoice_settings" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "invoice_settings" AS PERMISSIVE FOR SELECT TO "ace_portal" USING ("id" = 'singleton');

-- Customers: the customer number appears on statements and in the frozen payment reference. The portal already
-- reads displayName, managedById and billsToManager (Module 4).
GRANT SELECT ("number") ON "customers" TO "ace_portal";
