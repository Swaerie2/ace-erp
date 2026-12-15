-- Attendance (stage 8a): worker PINs, one row per worker per day with the check in selfie and place, an append-only
-- correction trail, and the wages settings row.

-- CreateEnum
CREATE TYPE "AttendanceDayPart" AS ENUM ('FULL', 'HALF');

-- CreateEnum
CREATE TYPE "AttendanceSource" AS ENUM ('CHECKED_IN', 'ADDED_BY_STAFF');

-- CreateEnum
CREATE TYPE "AttendanceCheckOutKind" AS ENUM ('ALL', 'MANUAL');

-- CreateEnum
CREATE TYPE "AttendancePhotoState" AS ENUM ('STORED', 'DELETED', 'NONE');

-- AlterTable
ALTER TABLE "team_members" ADD COLUMN     "jobTitle" TEXT NOT NULL DEFAULT 'Garden worker',
ADD COLUMN     "pinFailures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pinHash" TEXT,
ADD COLUMN     "pinLockedUntil" TIMESTAMP(3),
ADD COLUMN     "pinSalt" TEXT,
ADD COLUMN     "pinSetAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "attendance" (
    "id" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "teamId" UUID NOT NULL,
    "source" "AttendanceSource" NOT NULL DEFAULT 'CHECKED_IN',
    "dayPart" "AttendanceDayPart" NOT NULL DEFAULT 'FULL',
    "checkInAt" TIMESTAMP(3),
    "checkInLat" DOUBLE PRECISION,
    "checkInLng" DOUBLE PRECISION,
    "checkInAccuracy" INTEGER,
    "locationMissing" BOOLEAN NOT NULL DEFAULT false,
    "photoState" "AttendancePhotoState" NOT NULL DEFAULT 'NONE',
    "checkOutAt" TIMESTAMP(3),
    "checkOutKind" "AttendanceCheckOutKind",
    "checkOutLat" DOUBLE PRECISION,
    "checkOutLng" DOUBLE PRECISION,
    "checkOutPlace" TEXT,
    "checkOutReason" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_corrections" (
    "id" UUID NOT NULL,
    "attendanceId" UUID NOT NULL,
    "byId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,

    CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wages_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "photoRetentionMonths" INTEGER NOT NULL DEFAULT 2,
    "lastCleanupAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "wages_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_date_idx" ON "attendance"("date");

-- CreateIndex
CREATE INDEX "attendance_teamId_idx" ON "attendance"("teamId");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_memberId_date_key" ON "attendance"("memberId", "date");

-- CreateIndex
CREATE INDEX "attendance_corrections_attendanceId_idx" ON "attendance_corrections"("attendanceId");

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "team_members"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_attendanceId_fkey" FOREIGN KEY ("attendanceId") REFERENCES "attendance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Protections and rules (same pattern as the earlier migrations)
-- ---------------------------------------------------------------------------
ALTER TABLE "attendance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "wages_settings" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['attendance', 'attendance_corrections', 'wages_settings'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
      END LOOP;
    END IF;
  END LOOP;
END $$;

-- The portal login (ace_portal) gets NO grant on these tables: attendance and wages are staff only.

INSERT INTO "wages_settings" ("id", "photoRetentionMonths", "updatedAt")
VALUES ('singleton', 2, CURRENT_TIMESTAMP) ON CONFLICT ("id") DO NOTHING;

ALTER TABLE "team_members" ADD CONSTRAINT "team_members_pin_pair" CHECK (("pinHash" IS NULL) = ("pinSalt" IS NULL));
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_pin_failures" CHECK ("pinFailures" >= 0);
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_job_title" CHECK (char_length("jobTitle") BETWEEN 1 AND 60);

ALTER TABLE "attendance" ADD CONSTRAINT "attendance_source_shape" CHECK (
  ("source" = 'CHECKED_IN' AND "checkInAt" IS NOT NULL AND "photoState" <> 'NONE')
  OR ("source" = 'ADDED_BY_STAFF' AND "checkInAt" IS NULL AND "photoState" = 'NONE'
      AND "locationMissing" = false AND "checkInLat" IS NULL)
);
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_check_out_pair" CHECK (("checkOutAt" IS NULL) = ("checkOutKind" IS NULL));
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_out_after_in" CHECK ("checkInAt" IS NULL OR "checkOutAt" IS NULL OR "checkOutAt" >= "checkInAt");
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_manual_needs_words" CHECK (
  "checkOutKind" IS DISTINCT FROM 'MANUAL'
  OR (COALESCE(char_length(btrim("checkOutPlace")), 0) >= 1 AND COALESCE(char_length(btrim("checkOutReason")), 0) >= 1)
);
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_text_length" CHECK (
  ("checkOutPlace" IS NULL OR char_length("checkOutPlace") <= 200)
  AND ("checkOutReason" IS NULL OR char_length("checkOutReason") <= 500)
);
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_in_location" CHECK (
  (("checkInLat" IS NULL) = ("checkInLng" IS NULL))
  AND ("checkInLat" IS NULL OR ("checkInLat" BETWEEN -90 AND 90 AND "checkInLng" BETWEEN -180 AND 180))
  AND ("checkInAccuracy" IS NULL OR "checkInAccuracy" BETWEEN 0 AND 100000)
);
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_out_location" CHECK (
  (("checkOutLat" IS NULL) = ("checkOutLng" IS NULL))
  AND ("checkOutLat" IS NULL OR ("checkOutLat" BETWEEN -90 AND 90 AND "checkOutLng" BETWEEN -180 AND 180))
);
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_location_flag" CHECK (
  "source" <> 'CHECKED_IN' OR "locationMissing" = ("checkInLat" IS NULL)
);

ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_note" CHECK (char_length(btrim("note")) BETWEEN 1 AND 500);

ALTER TABLE "wages_settings" ADD CONSTRAINT "wages_settings_retention" CHECK ("photoRetentionMonths" BETWEEN 1 AND 24);

CREATE FUNCTION attendance_corrections_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'attendance_corrections is append-only';
END $$;
CREATE TRIGGER attendance_corrections_no_change
  BEFORE UPDATE OR DELETE ON "attendance_corrections"
  FOR EACH ROW EXECUTE FUNCTION attendance_corrections_append_only();
