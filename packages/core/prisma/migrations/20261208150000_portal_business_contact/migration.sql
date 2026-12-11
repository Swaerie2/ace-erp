-- The portal login may read the business phone, email and website (the job report PDF footer), and the id
-- it filters on. Nothing else in the quote wording. Same pattern as invoice_settings in
-- 20261128120000_invoices_portal.
GRANT SELECT ("id", "phone", "email", "website") ON "quote_wording" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "quote_wording" AS PERMISSIVE FOR SELECT TO "ace_portal" USING ("id" = 'singleton');
