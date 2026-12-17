-- Existing clients' monthly agreements, loaded from a spreadsheet. Such a quote was never sent to anyone.

ALTER TABLE "quotes"
  ADD COLUMN "importedAt" TIMESTAMP(3),
  ADD COLUMN "billFromMonth" DATE;

-- Both or neither, and the first billed month is stored as its 1st day.
ALTER TABLE "quotes"
  ADD CONSTRAINT "quotes_bill_from_with_import"
  CHECK (("importedAt" IS NULL) = ("billFromMonth" IS NULL));
ALTER TABLE "quotes"
  ADD CONSTRAINT "quotes_bill_from_first_day"
  CHECK ("billFromMonth" IS NULL OR EXTRACT(DAY FROM "billFromMonth") = 1);

-- The client portal must be able to leave these out. It reads nothing else new.
GRANT SELECT ("importedAt") ON "quotes" TO "ace_portal";
