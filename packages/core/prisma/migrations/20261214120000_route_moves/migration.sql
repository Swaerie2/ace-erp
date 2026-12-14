-- Route moves (stage 7c): suggested changes of one round's weekday and/or team, and where staff got with them.

-- CreateEnum
CREATE TYPE "RouteMoveStatus" AS ENUM ('SUGGESTED', 'TO_DISCUSS', 'AGREED', 'APPLIED', 'DECLINED', 'OUT_OF_DATE');

-- CreateTable
CREATE TABLE "route_moves" (
    "id" UUID NOT NULL,
    "roundId" UUID NOT NULL,
    "status" "RouteMoveStatus" NOT NULL DEFAULT 'SUGGESTED',
    "fromTeamId" UUID NOT NULL,
    "fromWeekday" TEXT NOT NULL,
    "toTeamId" UUID NOT NULL,
    "toWeekday" TEXT NOT NULL,
    "savedMinutes" DOUBLE PRECISION NOT NULL,
    "scoreGain" DOUBLE PRECISION NOT NULL,
    "teamsBefore" JSONB NOT NULL,
    "teamsAfter" JSONB NOT NULL,
    "newPosition" INTEGER,
    "roundUpdatedAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "effectiveDate" DATE,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "discussedById" TEXT,
    "discussedAt" TIMESTAMP(3),
    "agreedById" TEXT,
    "agreedAt" TIMESTAMP(3),
    "appliedById" TEXT,
    "appliedAt" TIMESTAMP(3),
    "declinedById" TEXT,
    "declinedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "route_moves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "route_moves_roundId_idx" ON "route_moves"("roundId");

-- CreateIndex
CREATE INDEX "route_moves_status_idx" ON "route_moves"("status");

-- AddForeignKey
ALTER TABLE "route_moves" ADD CONSTRAINT "route_moves_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "rounds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_moves" ADD CONSTRAINT "route_moves_fromTeamId_fkey" FOREIGN KEY ("fromTeamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_moves" ADD CONSTRAINT "route_moves_toTeamId_fkey" FOREIGN KEY ("toTeamId") REFERENCES "teams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Protections and rules (same pattern as the earlier migrations)
-- ---------------------------------------------------------------------------
ALTER TABLE "route_moves" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "route_moves" FROM %I', r);
    END IF;
  END LOOP;
END $$;

-- The portal login (ace_portal) gets NO grant on this table: moves are staff only.

ALTER TABLE "route_moves"
  ADD CONSTRAINT "route_moves_weekdays" CHECK (
    "fromWeekday" IN ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')
    AND "toWeekday" IN ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')
  );
ALTER TABLE "route_moves"
  ADD CONSTRAINT "route_moves_changes_something" CHECK (
    "fromTeamId" <> "toTeamId" OR "fromWeekday" <> "toWeekday"
  );
ALTER TABLE "route_moves"
  ADD CONSTRAINT "route_moves_effective_date" CHECK (
    "status" NOT IN ('AGREED', 'APPLIED') OR "effectiveDate" IS NOT NULL
  );
ALTER TABLE "route_moves"
  ADD CONSTRAINT "route_moves_position_range" CHECK (
    "newPosition" IS NULL OR "newPosition" BETWEEN 1 AND 50
  );
ALTER TABLE "route_moves"
  ADD CONSTRAINT "route_moves_note_length" CHECK ("note" IS NULL OR char_length("note") <= 1000);
