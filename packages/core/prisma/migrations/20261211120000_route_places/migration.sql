-- CreateEnum
CREATE TYPE "LocationStatus" AS ENUM ('NONE', 'FOUND', 'NOT_FOUND', 'MANUAL');

-- CreateEnum
CREATE TYPE "TravelMode" AS ENUM ('DRIVE', 'WALK');

-- CreateEnum
CREATE TYPE "MapsUsageKind" AS ENUM ('GEOCODE', 'ROUTE_PAIRS');

-- AlterTable
ALTER TABLE "properties" ADD COLUMN     "allowedWeekdays" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "locatedAt" TIMESTAMP(3),
ADD COLUMN     "locationStatus" "LocationStatus" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "longitude" DOUBLE PRECISION,
ADD COLUMN     "windowEndMinute" INTEGER,
ADD COLUMN     "windowStartMinute" INTEGER;

-- CreateTable
CREATE TABLE "route_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "baseAddress" TEXT,
    "baseLatitude" DOUBLE PRECISION,
    "baseLongitude" DOUBLE PRECISION,
    "baseLocatedAt" TIMESTAMP(3),
    "dayStartMinute" INTEGER NOT NULL DEFAULT 450,
    "dayLengthMinutes" INTEGER NOT NULL DEFAULT 480,
    "defaultOnSiteMinutes" INTEGER NOT NULL DEFAULT 60,
    "walkLimitMeters" INTEGER NOT NULL DEFAULT 1000,
    "maxMoveSuggestions" INTEGER NOT NULL DEFAULT 10,
    "geocodeCapPerMonth" INTEGER NOT NULL DEFAULT 500,
    "pairCapPerMonth" INTEGER NOT NULL DEFAULT 20000,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "route_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "travel_times" (
    "fromNode" TEXT NOT NULL,
    "toNode" TEXT NOT NULL,
    "mode" "TravelMode" NOT NULL,
    "seconds" INTEGER NOT NULL,
    "meters" INTEGER NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "travel_times_pkey" PRIMARY KEY ("fromNode","toNode","mode")
);

-- CreateTable
CREATE TABLE "walk_overrides" (
    "propertyAId" UUID NOT NULL,
    "propertyBId" UUID NOT NULL,
    "walkable" BOOLEAN NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "walk_overrides_pkey" PRIMARY KEY ("propertyAId","propertyBId")
);

-- CreateTable
CREATE TABLE "maps_usage" (
    "month" TEXT NOT NULL,
    "kind" "MapsUsageKind" NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "maps_usage_pkey" PRIMARY KEY ("month","kind")
);

-- CreateIndex
CREATE INDEX "travel_times_toNode_idx" ON "travel_times"("toNode");

-- CreateIndex
CREATE INDEX "walk_overrides_propertyBId_idx" ON "walk_overrides"("propertyBId");

-- AddForeignKey
ALTER TABLE "walk_overrides" ADD CONSTRAINT "walk_overrides_propertyAId_fkey" FOREIGN KEY ("propertyAId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "walk_overrides" ADD CONSTRAINT "walk_overrides_propertyBId_fkey" FOREIGN KEY ("propertyBId") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Protections and rules (same pattern as the earlier migrations)
-- ---------------------------------------------------------------------------
ALTER TABLE "route_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "travel_times" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "walk_overrides" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "maps_usage" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "route_settings", "travel_times", "walk_overrides", "maps_usage" FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- The portal login (ace_portal) gets NO grant on these tables or on the new property columns:
-- positions and travel times are staff only. portal-role.db.test.ts freezes the portal's rights.

ALTER TABLE "route_settings"
  ADD CONSTRAINT "route_settings_singleton" CHECK ("id" = 'singleton');
ALTER TABLE "route_settings"
  ADD CONSTRAINT "route_settings_ranges" CHECK (
    "dayStartMinute" BETWEEN 0 AND 1439
    AND "dayLengthMinutes" BETWEEN 60 AND 960
    AND "defaultOnSiteMinutes" BETWEEN 10 AND 480
    AND "walkLimitMeters" BETWEEN 0 AND 5000
    AND "maxMoveSuggestions" BETWEEN 1 AND 50
    AND "geocodeCapPerMonth" BETWEEN 0 AND 1000000
    AND "pairCapPerMonth" BETWEEN 0 AND 1000000
  );
ALTER TABLE "route_settings"
  ADD CONSTRAINT "route_settings_base_pair" CHECK (("baseLatitude" IS NULL) = ("baseLongitude" IS NULL));
ALTER TABLE "travel_times"
  ADD CONSTRAINT "travel_times_non_negative" CHECK ("seconds" >= 0 AND "meters" >= 0);
ALTER TABLE "walk_overrides"
  ADD CONSTRAINT "walk_overrides_order" CHECK ("propertyAId" < "propertyBId");
ALTER TABLE "maps_usage"
  ADD CONSTRAINT "maps_usage_non_negative" CHECK ("count" >= 0);

ALTER TABLE "properties"
  ADD CONSTRAINT "properties_location_pair" CHECK (
    ("latitude" IS NULL) = ("longitude" IS NULL)
    AND (("locationStatus" IN ('FOUND', 'MANUAL')) = ("latitude" IS NOT NULL))
    AND ("latitude" IS NULL OR ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180))
  );
ALTER TABLE "properties"
  ADD CONSTRAINT "properties_window_pair" CHECK (
    ("windowStartMinute" IS NULL AND "windowEndMinute" IS NULL)
    OR (
      "windowStartMinute" IS NOT NULL AND "windowEndMinute" IS NOT NULL
      AND "windowStartMinute" >= 0 AND "windowStartMinute" < "windowEndMinute" AND "windowEndMinute" <= 1440
    )
  );
ALTER TABLE "properties"
  ADD CONSTRAINT "properties_allowed_weekdays" CHECK (
    "allowedWeekdays" <@ ARRAY['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']::text[]
  );
