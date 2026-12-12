-- Route day plan (stage 7b): two ticks on a round.
-- allTeams: every active team works the round's visit together (one visit, under the round's own team).
-- bakkieStays: the bakkie stays on site for the whole visit.
-- Both default to off, so every existing round behaves as before.
-- The portal login (ace_portal) has no access to the rounds table at all, so these columns grant it nothing.

-- AlterTable
ALTER TABLE "rounds" ADD COLUMN "allTeams" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "bakkieStays" BOOLEAN NOT NULL DEFAULT false;
