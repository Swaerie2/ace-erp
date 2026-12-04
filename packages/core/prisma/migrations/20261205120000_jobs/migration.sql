-- Module 6a: teams, rounds, visits, field mode and job reports.
-- Adds nine enum types, sixteen tables, two columns and exact column-level rights for the ace_portal role.
-- Nothing is dropped and no row is inserted. The one change to existing rows: the new "Receives job reports"
-- tick on contacts starts switched on for the contacts who receive invoices. Every other statement is safe on
-- existing data: the new columns have defaults and the new tables start empty.

-- CreateEnum
CREATE TYPE "RoundFrequency" AS ENUM ('WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "VisitStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'MISSED', 'SKIPPED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VisitSource" AS ENUM ('ROUND', 'EXTRA', 'RESCHEDULE');

-- CreateEnum
CREATE TYPE "PhotoPhase" AS ENUM ('BEFORE', 'AFTER', 'NOT_DONE');

-- CreateEnum
CREATE TYPE "PhotoState" AS ENUM ('UPLOADING', 'STORED');

-- CreateEnum
CREATE TYPE "SignOffKind" AS ENUM ('TEAM', 'SITE');

-- CreateEnum
CREATE TYPE "SiteNoSignReason" AS ENUM ('NOBODY', 'DECLINED');

-- CreateEnum
CREATE TYPE "NotDoneReason" AS ENUM ('RAIN', 'LOCKED_GATE', 'TRUCK', 'OTHER');

-- CreateEnum
CREATE TYPE "ReportSendStatus" AS ENUM ('NOT_SENT', 'SENT', 'FAILED', 'NO_RECIPIENTS');

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN "receivesJobReports" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "properties" ADD COLUMN "isComplex" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "teams" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "teams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_members" (
    "id" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "staffUserId" UUID,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "property_units" (
    "id" UUID NOT NULL,
    "propertyId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "property_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rounds" (
    "id" UUID NOT NULL,
    "propertyId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" "RoundFrequency" NOT NULL,
    "startDate" DATE NOT NULL,
    "dayPosition" INTEGER NOT NULL DEFAULT 1,
    "endedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rounds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "round_items" (
    "id" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "round_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visits" (
    "id" UUID NOT NULL,
    "propertyId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 1,
    "status" "VisitStatus" NOT NULL DEFAULT 'PLANNED',
    "source" "VisitSource" NOT NULL,
    "adjusted" BOOLEAN NOT NULL DEFAULT false,
    "sourceQuoteId" UUID,
    "rescheduledFromId" UUID,
    "arrivedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "note" TEXT,
    "notDoneReason" "NotDoneReason",
    "notDoneNote" TEXT,
    "siteNoSignReason" "SiteNoSignReason",
    "mediaRemovedAt" TIMESTAMP(3),
    "reportStatus" "ReportSendStatus" NOT NULL DEFAULT 'NOT_SENT',
    "reportSentAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_rounds" (
    "id" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "roundDate" DATE NOT NULL,

    CONSTRAINT "visit_rounds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_items" (
    "id" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "roundId" UUID,
    "sortOrder" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "done" BOOLEAN,
    "undoneReason" TEXT,

    CONSTRAINT "visit_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_photos" (
    "id" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "unitId" UUID,
    "phase" "PhotoPhase" NOT NULL,
    "state" "PhotoState" NOT NULL DEFAULT 'UPLOADING',
    "byteSize" INTEGER NOT NULL,
    "thumbSize" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visit_photos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_unit_notes" (
    "id" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "unitId" UUID NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "visit_unit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_sign_offs" (
    "id" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "kind" "SignOffKind" NOT NULL,
    "name" TEXT NOT NULL,
    "strokes" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visit_sign_offs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_corrections" (
    "id" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visit_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_links" (
    "id" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstViewedAt" TIMESTAMP(3),
    "lastViewedAt" TIMESTAMP(3),

    CONSTRAINT "report_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "field_sessions" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "teamId" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "field_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storage_deletions" (
    "id" UUID NOT NULL,
    "objectKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "storage_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "photoRetentionMonths" INTEGER NOT NULL DEFAULT 12,
    "lastCleanupAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "job_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "team_members_teamId_idx" ON "team_members"("teamId");

-- CreateIndex
CREATE INDEX "team_members_staffUserId_idx" ON "team_members"("staffUserId");

-- CreateIndex
CREATE UNIQUE INDEX "property_units_propertyId_label_key" ON "property_units"("propertyId", "label");

-- CreateIndex
CREATE INDEX "rounds_propertyId_idx" ON "rounds"("propertyId");

-- CreateIndex
CREATE INDEX "rounds_teamId_idx" ON "rounds"("teamId");

-- CreateIndex
CREATE INDEX "round_items_roundId_idx" ON "round_items"("roundId");

-- CreateIndex
CREATE UNIQUE INDEX "visits_rescheduledFromId_key" ON "visits"("rescheduledFromId");

-- CreateIndex
CREATE INDEX "visits_teamId_date_idx" ON "visits"("teamId", "date");

-- CreateIndex
CREATE INDEX "visits_propertyId_date_idx" ON "visits"("propertyId", "date");

-- CreateIndex
CREATE INDEX "visits_status_date_idx" ON "visits"("status", "date");

-- CreateIndex
CREATE INDEX "visits_sourceQuoteId_idx" ON "visits"("sourceQuoteId");

-- CreateIndex
CREATE INDEX "visit_rounds_visitId_idx" ON "visit_rounds"("visitId");

-- CreateIndex
CREATE UNIQUE INDEX "visit_rounds_roundId_roundDate_key" ON "visit_rounds"("roundId", "roundDate");

-- CreateIndex
CREATE INDEX "visit_items_visitId_idx" ON "visit_items"("visitId");

-- CreateIndex
CREATE INDEX "visit_items_roundId_idx" ON "visit_items"("roundId");

-- CreateIndex
CREATE INDEX "visit_photos_visitId_idx" ON "visit_photos"("visitId");

-- CreateIndex
CREATE INDEX "visit_photos_unitId_idx" ON "visit_photos"("unitId");

-- CreateIndex
CREATE INDEX "visit_unit_notes_unitId_idx" ON "visit_unit_notes"("unitId");

-- CreateIndex
CREATE UNIQUE INDEX "visit_unit_notes_visitId_unitId_key" ON "visit_unit_notes"("visitId", "unitId");

-- CreateIndex
CREATE UNIQUE INDEX "visit_sign_offs_visitId_kind_key" ON "visit_sign_offs"("visitId", "kind");

-- CreateIndex
CREATE INDEX "visit_corrections_visitId_idx" ON "visit_corrections"("visitId");

-- CreateIndex
CREATE UNIQUE INDEX "report_links_tokenHash_key" ON "report_links"("tokenHash");

-- CreateIndex
CREATE INDEX "report_links_visitId_idx" ON "report_links"("visitId");

-- CreateIndex
CREATE UNIQUE INDEX "field_sessions_tokenHash_key" ON "field_sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "field_sessions_teamId_idx" ON "field_sessions"("teamId");

-- CreateIndex
CREATE INDEX "field_sessions_memberId_idx" ON "field_sessions"("memberId");

-- CreateIndex
CREATE UNIQUE INDEX "storage_deletions_objectKey_key" ON "storage_deletions"("objectKey");

-- AddForeignKey
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "property_units" ADD CONSTRAINT "property_units_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rounds" ADD CONSTRAINT "rounds_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rounds" ADD CONSTRAINT "rounds_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "round_items" ADD CONSTRAINT "round_items_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "rounds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_sourceQuoteId_fkey" FOREIGN KEY ("sourceQuoteId") REFERENCES "quotes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_rescheduledFromId_fkey" FOREIGN KEY ("rescheduledFromId") REFERENCES "visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_rounds" ADD CONSTRAINT "visit_rounds_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_rounds" ADD CONSTRAINT "visit_rounds_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "rounds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_items" ADD CONSTRAINT "visit_items_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_items" ADD CONSTRAINT "visit_items_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "rounds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_photos" ADD CONSTRAINT "visit_photos_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_photos" ADD CONSTRAINT "visit_photos_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "property_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_unit_notes" ADD CONSTRAINT "visit_unit_notes_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_unit_notes" ADD CONSTRAINT "visit_unit_notes_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "property_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_sign_offs" ADD CONSTRAINT "visit_sign_offs_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_corrections" ADD CONSTRAINT "visit_corrections_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_links" ADD CONSTRAINT "report_links_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_sessions" ADD CONSTRAINT "field_sessions_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_sessions" ADD CONSTRAINT "field_sessions_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "team_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- "Receives job reports" starts on for everyone who receives invoices today (owner decision). Staff can change
-- it per contact afterwards.
-- ---------------------------------------------------------------------------
UPDATE "contacts" SET "receivesJobReports" = "receivesInvoices";

-- ---------------------------------------------------------------------------
-- Protections (same rules as the earlier migrations)
-- ---------------------------------------------------------------------------
ALTER TABLE "teams" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "team_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "property_units" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rounds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "round_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_rounds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_unit_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_sign_offs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "visit_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "report_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "field_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "storage_deletions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_settings" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "teams", "team_members", "property_units", "rounds", "round_items", "visits", "visit_rounds", "visit_items", "visit_photos", "visit_unit_notes", "visit_sign_offs", "visit_corrections", "report_links", "field_sessions", "storage_deletions", "job_settings" FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- Names, labels and typed text (the app checks first; these are the backstop).
ALTER TABLE "teams"
  ADD CONSTRAINT "teams_name_length" CHECK (char_length("name") BETWEEN 1 AND 80);
ALTER TABLE "team_members"
  ADD CONSTRAINT "team_members_name_length" CHECK (char_length("name") BETWEEN 1 AND 80);
ALTER TABLE "property_units"
  ADD CONSTRAINT "property_units_label_length" CHECK (char_length("label") BETWEEN 1 AND 20);
ALTER TABLE "rounds"
  ADD CONSTRAINT "rounds_name_length" CHECK (char_length("name") BETWEEN 1 AND 80);
ALTER TABLE "round_items"
  ADD CONSTRAINT "round_items_description_length" CHECK (char_length("description") BETWEEN 1 AND 200);
ALTER TABLE "visit_items"
  ADD CONSTRAINT "visit_items_description_length" CHECK (char_length("description") BETWEEN 1 AND 200);
ALTER TABLE "visit_items"
  ADD CONSTRAINT "visit_items_undone_reason_length"
  CHECK ("undoneReason" IS NULL OR char_length("undoneReason") <= 200);
ALTER TABLE "visit_unit_notes"
  ADD CONSTRAINT "visit_unit_notes_reason_length" CHECK (char_length("reason") <= 200);
ALTER TABLE "visit_sign_offs"
  ADD CONSTRAINT "visit_sign_offs_name_length" CHECK (char_length("name") BETWEEN 1 AND 80);
ALTER TABLE "visits"
  ADD CONSTRAINT "visits_note_length" CHECK ("note" IS NULL OR char_length("note") <= 1000);
ALTER TABLE "visits"
  ADD CONSTRAINT "visits_not_done_note_length"
  CHECK ("notDoneNote" IS NULL OR char_length("notDoneNote") <= 1000);
ALTER TABLE "visit_corrections"
  ADD CONSTRAINT "visit_corrections_text_length" CHECK (char_length("text") <= 1000);

-- Order within a team's day counts from 1.
ALTER TABLE "rounds"
  ADD CONSTRAINT "rounds_day_position_positive" CHECK ("dayPosition" >= 1);
ALTER TABLE "visits"
  ADD CONSTRAINT "visits_position_positive" CHECK ("position" >= 1);

-- A stored photo is at most 1 MB, its small copy at most 150 KB.
ALTER TABLE "visit_photos"
  ADD CONSTRAINT "visit_photos_byte_size_range" CHECK ("byteSize" BETWEEN 1 AND 1048576);
ALTER TABLE "visit_photos"
  ADD CONSTRAINT "visit_photos_thumb_size_range" CHECK ("thumbSize" BETWEEN 1 AND 153600);

-- A link or a hand-over always expires after it was made.
ALTER TABLE "report_links"
  ADD CONSTRAINT "report_links_expires_after_created" CHECK ("expiresAt" > "createdAt");
ALTER TABLE "field_sessions"
  ADD CONSTRAINT "field_sessions_expires_after_created" CHECK ("expiresAt" > "createdAt");

-- At most one settings row, and photos are kept 6 or 12 months. No row is inserted: the app uses 12 until the
-- owner saves the setting.
ALTER TABLE "job_settings"
  ADD CONSTRAINT "job_settings_singleton" CHECK ("id" = 'singleton');
ALTER TABLE "job_settings"
  ADD CONSTRAINT "job_settings_retention_months" CHECK ("photoRetentionMonths" IN (6, 12));

-- ---------------------------------------------------------------------------
-- The ace_portal role gains exactly what the private job report page needs, column by column, and nothing else.
-- It only reads, apart from noting when a report link was first and last opened. It has no access to teams,
-- team_members, rounds, round_items, visit_rounds, field_sessions, storage_deletions or job_settings, and never
-- reads contacts.receivesJobReports, a visit's team, why it was not done, the not-done note, the report send
-- state or any staff id. Frozen by portal-role.db.test.ts.
-- ---------------------------------------------------------------------------

-- Report links: read the hash and state, and note when a link was first and last opened.
GRANT SELECT ("id", "visitId", "tokenHash", "expiresAt", "revokedAt", "firstViewedAt", "lastViewedAt")
  ON "report_links" TO "ace_portal";
GRANT UPDATE ("firstViewedAt", "lastViewedAt") ON "report_links" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "report_links" AS PERMISSIVE FOR SELECT TO "ace_portal" USING (true);
CREATE POLICY "ace_portal_update" ON "report_links" AS PERMISSIVE FOR UPDATE TO "ace_portal" USING (true) WITH CHECK (true);

-- Visits: the policy hides every visit that is not completed from the portal role altogether, so even a portal
-- query that forgets its own status filter can never see planned, started or missed work.
GRANT SELECT (
  "id", "propertyId", "date", "status", "arrivedAt", "completedAt", "note", "siteNoSignReason", "mediaRemovedAt"
) ON "visits" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "visits" AS PERMISSIVE FOR SELECT TO "ace_portal" USING ("status" = 'COMPLETED');

-- What belongs to a visit is readable only when the visit is visible to the portal role. The subquery on
-- "visits" runs as the portal role and so goes through the visits policy above. A photo must also have arrived
-- in storage.
GRANT SELECT ("id", "visitId", "sortOrder", "description", "done", "undoneReason") ON "visit_items" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "visit_items" AS PERMISSIVE FOR SELECT TO "ace_portal"
  USING (EXISTS (SELECT 1 FROM "visits" v WHERE v."id" = "visit_items"."visitId"));

GRANT SELECT ("id", "visitId", "unitId", "phase", "state", "thumbSize", "createdAt") ON "visit_photos" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "visit_photos" AS PERMISSIVE FOR SELECT TO "ace_portal"
  USING ("state" = 'STORED' AND EXISTS (SELECT 1 FROM "visits" v WHERE v."id" = "visit_photos"."visitId"));

GRANT SELECT ("id", "visitId", "kind", "name", "strokes") ON "visit_sign_offs" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "visit_sign_offs" AS PERMISSIVE FOR SELECT TO "ace_portal"
  USING (EXISTS (SELECT 1 FROM "visits" v WHERE v."id" = "visit_sign_offs"."visitId"));

GRANT SELECT ("id", "visitId", "unitId", "reason") ON "visit_unit_notes" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "visit_unit_notes" AS PERMISSIVE FOR SELECT TO "ace_portal"
  USING (EXISTS (SELECT 1 FROM "visits" v WHERE v."id" = "visit_unit_notes"."visitId"));

GRANT SELECT ("id", "visitId", "text", "createdAt") ON "visit_corrections" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "visit_corrections" AS PERMISSIVE FOR SELECT TO "ace_portal"
  USING (EXISTS (SELECT 1 FROM "visits" v WHERE v."id" = "visit_corrections"."visitId"));

-- Unit numbers, and whether a property is a complex (the portal already reads the property's label and address,
-- and properties already has its ace_portal policy).
GRANT SELECT ("id", "propertyId", "label") ON "property_units" TO "ace_portal";
CREATE POLICY "ace_portal_access" ON "property_units" AS PERMISSIVE FOR SELECT TO "ace_portal" USING (true);

GRANT SELECT ("isComplex") ON "properties" TO "ace_portal";
