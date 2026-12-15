# Route Optimization 7c (Moves) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Find improvements" button that suggests moving running rounds to another weekday and/or team to cut weekly driving and balance the teams, plus the staff steps to discuss, agree, apply or decline each suggestion.

**Architecture:** A pure scoring model builds a "standing week" from the running rounds (model days keyed by cycle week and weekday), simulates each model day once with the 7b day planner (`simulateDay`) in today's stored order, and scores a candidate move by re-simulating only the two affected days (remove the stop, try every insertion position). A `route_moves` table keeps each suggestion through its statuses. Applying a move goes through the existing `updateRound` (with a new "rebuild from this date" option) so visits and locks behave exactly as for a manual edit.

**Tech Stack:** TypeScript, Prisma 7 (Supabase Postgres), zod 4, vitest, Next.js 16 server actions. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-11-route-optimization-design.md` (the "Moves" stage, lines 91-116, Cross-cutting 118-124, Testing 126-131). Where the spec and this plan disagree, the spec wins.

## Global Constraints

- Roles: owner and manager (`MANAGEMENT`) for every Routes page and action; crew and phones reach only the day screens. Every core function checks the role first (`assertRole(actor, MANAGEMENT)`).
- The system NEVER emails or messages a client about a move. Moves can be taken back by editing the round as today.
- Audit actions are `route.move.*`. `after` holds fixed words, ids and counts only (never names, phones, notes).
- Concurrency: the same property, team and visit locks as the board actions, re-reading under the lock. Lock order: customer, properties, teams (id order), rounds (id order), visits (id order). A changed day is reported as `ROUTE_MESSAGES.planDayChanged` ("The day changed. Plan it again.").
- No raw errors on pages (map every `DomainError` to a fixed notice code through `routeNoticeCode`). No new packages.
- Privacy: the move `note` is personal data (staff typed). It is cleared on anonymise. Open moves of an anonymised customer's rounds become `OUT_OF_DATE`. A contact's name and phone are shown to staff only, on the Moves page, never stored on `route_moves`.
- The portal login (`ace_portal`) has no grant on `route_moves`. `anon` and `authenticated` have no privilege either. RLS is on.
- Hard rules a move must keep: the property's allowed weekdays and time window (an unmeetable window makes the move infeasible), the round's frequency and cycle, the day length. A move is kept only when it improves the score by at least 10 minutes a week.
- Cycle rules: a weekly round may move to any weekday; a fortnightly round may move to another weekday in the same week of its cycle, never to the other week; rounds repeating monthly or less often (monthly, quarterly, half-yearly, yearly) may change team but not weekday; joint rounds (`allTeams`) may change weekday only, never team.
- Results are the top `maxMoveSuggestions` (route settings, default 10), best improvement first, each scored against today's plan. Applying one does not rescore the others; the list is refreshed by running Find improvements again.
- No em dashes in any screen copy.
- Dates are "YYYY-MM-DD" strings in South Africa time (`todaySA`). Never `new Date("YYYY-MM-DD")`.
- Database tests: made-up data only ("ZZ E2E ...", @example.com, 082 000 0000, dates in 2099). Run from `packages/core` with `node scripts/test-db.mjs <files>`, never `ACE_DB_TESTS=1 vitest` directly. They run on the DEV database in rolled-back transactions.
- The implementer NEVER applies a migration. The controller shows the SQL to the owner and applies it to dev only with the owner's yes.
- Windows: use `npm.cmd`, not `npm`. Never run `next build` while a dev server runs. Never touch `.prettierrc.json` or `.gitattributes`. Stage files by explicit path. Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- `apps/admin/AGENTS.md` says to read `node_modules/next/dist/docs/` before writing Next code. Do that before Task 7.

## Rulings made in this plan

1. **Standing week, not real visits.** Visits exist only 28 days ahead, so the score is computed from the running rounds. Model days are keyed by (cycle week 0 or 1, weekday). A weekly round is in both weeks, a fortnightly round only in its own week (parity from the Monday of its start date). Weekly driving = the sum over model days of `0.5 x` that day's driving (so fortnightly counts half a week).
2. **Today's plan is the baseline.** Each model day is simulated in today's stored order (rounds sorted by `dayPosition`, then `createdAt`, then `id`; a team's list is its own rounds plus every joint round). `improveDay` is NOT used for scoring: a suggestion is "move this round", not "also reorder the day".
3. **Cheap candidate scoring.** For a candidate: simulate the old day without the stop (1 simulation) and the new day with the stop inserted at every position of the target team's list (at most 21). Same weekday team change = one day. A simulation cache keyed by the orders avoids repeats. A budget of `MAX_SIMULATIONS = 60_000` per run; past it the run stops and the page says so.
4. **Rounds repeating monthly or less often** are not in the driving model (they only run now and then). They count in the team hours and garden balance with weights 12/52, 4/52, 2/52 and 1/52 and on-site minutes only.
5. **Team load** = weekly on-site minutes (sum of the team's planned visit lengths) and weekly garden count; a joint round counts for every team. **Balance penalty** = `0.25 x (max - min of weekly minutes) + 5 x (max - min of weekly gardens)` across non-archived teams (score minutes). Constants live in `moves-score.ts`.
6. **Candidate weekdays when a property has no allowed-weekday limit** are the "working days": weekdays on which at least one running round exists. A limit is intersected with the working days; the round's current weekday is always allowed.
7. **At most one suggestion per round** (its best target). Open moves = `TO_DISCUSS` or `AGREED`; their rounds are skipped. Earlier `SUGGESTED` rows are deleted when Find improvements runs again (nothing was changed or said to anyone), with an audit line `route.move.refreshed` holding the count. `DECLINED` moves are never suggested again for the same round, team and weekday.
8. **The agreed date** must be today or later and within 28 days (`VISIT_HORIZON_DAYS`), so every visit before it already exists and stays untouched; later visits are rebuilt by `updateRound` from that date.
9. **The new start date** changes only when the weekday changes: the first date on or after the agreed date on the new weekday (for fortnightly, in the same cycle week parity). A team-only change keeps the start date.
10. **The new `dayPosition`** is the planner number (`numberDay`) of the moved stop in the best insertion of the target day, found again under the locks at apply time; fallback (no base, no route) is one more than the highest position of that team's rounds on that weekday, capped at 50. The other rounds' positions are not renumbered; staff can polish with "Plan a day".
11. **Staleness.** A suggestion stores the round's `updatedAt`. It is out of date when the round ended, changed (different `updatedAt`), its team is archived or its customer is anonymised. Writes that find a stale move mark it `OUT_OF_DATE` and refuse with a fixed message; the Moves page also shows stale moves as out of date without writing.
12. **One `note` column.** Each step may replace the note; DECLINED requires a reason which is stored as the note. All cleared on anonymise.
13. **Contacts for TO_DISCUSS** are the customer's contacts (name, role, phone), read by the page for staff only.
14. **Decline with "add the client's limit":** removes the declined weekday from the property's allowed weekdays (an empty list means any day, so it becomes the other six), refused when it would leave none.

## File Structure

| File | Responsibility |
|---|---|
| `packages/core/prisma/schema.prisma` (modify) | enum `RouteMoveStatus`, model `RouteMove`, relation fields |
| `packages/core/prisma/migrations/20261214120000_route_moves/migration.sql` (create) | table, enum, RLS, revokes, CHECKs |
| `packages/core/src/routes/moves-score.ts` (create) | Pure: constants, balance penalty, cycle week, weekday names, allowed targets, new start date |
| `packages/core/src/routes/moves-model.ts` (create) | Pure: model days from rounds, baseline, `evaluateMove`, `findMoves` |
| `packages/core/src/routes/travel-input.ts` (create) | Shared reader of drive and walk seconds for a set of properties (extracted from `plan-load.ts`) |
| `packages/core/src/routes/plan-load.ts` (modify) | Use `readTravelInput` |
| `packages/core/src/routes/moves-load.ts` (create) | Database reader of the running rounds into a `ModelInput` |
| `packages/core/src/routes/moves.ts` (create) | `findImprovements`, `listMoves`, status steps, `applyMove` |
| `packages/core/src/routes/labels.ts` (modify) | `ROUTE_MESSAGES` for moves, status words |
| `packages/core/src/routes/index.ts` (modify) | exports |
| `packages/core/src/jobs/schedule.ts` (modify) | export `weekdayOf` |
| `packages/core/src/jobs/rounds.ts` (modify) | `updateRound` option `rebuildFrom` |
| `packages/core/src/jobs/anonymise.ts` (modify) | move scrub; export of moves |
| `packages/core/src/customers/privacy-coverage.test.ts` (modify) | `route_moves` columns classified |
| `apps/admin/src/lib/route-notice.ts` (modify) | notice codes |
| `apps/admin/src/app/(staff)/jobs/routes/moves/{page.tsx,actions.ts,move-card.tsx}` (create) | The Moves screen |
| `apps/admin/src/app/(staff)/jobs/routes/page.tsx` (modify) | Link to Moves |
| `docs/ARCHITECTURE.md` (modify) | Module 7c section |

Tests sit beside the code (`*.test.ts` unit, `*.db.test.ts` database).

---

## Task 1: `route_moves` table (schema, migration, protections)

**Files:**
- Modify: `packages/core/prisma/schema.prisma`
- Create: `packages/core/prisma/migrations/20261214120000_route_moves/migration.sql`
- Create: `packages/core/src/routes/moves-protection.db.test.ts`
- Modify: `packages/core/src/customers/privacy-coverage.test.ts`

**Interfaces:**
- Produces: Prisma model `RouteMove` (`db.routeMove`), enum `RouteMoveStatus` = `SUGGESTED | TO_DISCUSS | AGREED | APPLIED | DECLINED | OUT_OF_DATE`.

- [ ] **Step 1: Add the model.** In `schema.prisma`, near the other route models, add:

```prisma
enum RouteMoveStatus {
  SUGGESTED
  TO_DISCUSS
  AGREED
  APPLIED
  DECLINED
  OUT_OF_DATE
}

/// Module 7c: a suggested change of one round's weekday and/or team, and where staff got with it.
model RouteMove {
  id            String          @id @default(uuid()) @db.Uuid
  roundId       String          @db.Uuid
  status        RouteMoveStatus @default(SUGGESTED)
  fromTeamId    String          @db.Uuid
  fromWeekday   String
  toTeamId      String          @db.Uuid
  toWeekday     String
  /// Weekly driving minutes saved (can be negative when only the balance improves).
  savedMinutes  Float
  /// The whole score improvement, in minutes a week.
  scoreGain     Float
  /// [{ teamId, minutes, gardens }] for every active team, weekly. Ids and numbers only.
  teamsBefore   Json
  teamsAfter    Json
  /// The planner number the round gets in its new day.
  newPosition   Int?
  /// The round's `updatedAt` when the suggestion was made: a different value means out of date.
  roundUpdatedAt DateTime
  /// Typed by staff. Personal data: cleared on anonymise.
  note          String?
  /// The day the new weekday or team starts (AGREED and APPLIED).
  effectiveDate DateTime?       @db.Date
  createdById   String
  createdAt     DateTime        @default(now())
  discussedById String?
  discussedAt   DateTime?
  agreedById    String?
  agreedAt      DateTime?
  appliedById   String?
  appliedAt     DateTime?
  declinedById  String?
  declinedAt    DateTime?
  updatedAt     DateTime        @updatedAt

  round    Round @relation(fields: [roundId], references: [id], onDelete: Restrict)
  fromTeam Team  @relation("RouteMoveFrom", fields: [fromTeamId], references: [id], onDelete: Restrict)
  toTeam   Team  @relation("RouteMoveTo", fields: [toTeamId], references: [id], onDelete: Restrict)

  @@index([roundId])
  @@index([status])
  @@map("route_moves")
}
```

Add the back-relations: in `Round` add `routeMoves RouteMove[]`; in `Team` add `movesFrom RouteMove[] @relation("RouteMoveFrom")` and `movesTo RouteMove[] @relation("RouteMoveTo")`.

- [ ] **Step 2: Write the migration SQL** (never applied by you; there is no shadow database, so it is written by hand in Prisma's output style, as the earlier migrations were after `migrate diff`). Put it in `migrations/20261214120000_route_moves/migration.sql`:

```sql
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
```

- [ ] **Step 3: Generate the client and typecheck.**

```bash
npm.cmd run db:generate -w @ace/core
npm.cmd run typecheck -w @ace/core
```
Expected: both pass.

- [ ] **Step 4: Write the protection test** `moves-protection.db.test.ts`, copying the pattern of `routes/db-protection.db.test.ts` (read it first): `TABLES = ["route_moves"]`; tests (a) row level security is on, (b) `anon`, `authenticated` and `ace_portal` have no table or column privilege (all four verbs), (c) each CHECK refuses a bad row: unknown weekday (`"Funday"`), same team and same weekday, `AGREED` without `effectiveDate`, `newPosition` 0 and 51, a 1001-character note. Use `refusedBy(name, run)` as in that file with the constraint names above. Create the round and teams with the helpers the 7b DB tests use (`makeRound`, `makeTeam` from `../jobs/test-helpers`; call `cleanRouteTables`/`lockRouteTests` as `routes/test-helpers.ts` does). Insert with `tx.routeMove.create` using `teamsBefore: []`, `teamsAfter: []`, `savedMinutes: 0`, `scoreGain: 0`, `roundUpdatedAt: new Date()`, `createdById: "ZZ E2E"`.

- [ ] **Step 5: Add the privacy-coverage entry.** In `customers/privacy-coverage.test.ts` add a `ROUTE_MOVE` classification map in the same style as `ROUND` (every column of `Prisma.RouteMoveScalarFieldEnum`: `note` is personal and cleared; ids, enums, numbers, dates, JSON of ids and numbers are not personal), and `check("route moves", Prisma.RouteMoveScalarFieldEnum, ROUTE_MOVE);` next to the `rounds` check. Follow the existing `Rule` shapes exactly.

- [ ] **Step 6: Run what can run without the database table.**

```bash
npm.cmd run typecheck -w @ace/core
npm.cmd run lint -w @ace/core
npm.cmd run test -w @ace/core -- src/customers/privacy-coverage.test.ts
```
Expected: pass. (The DB test needs the migration applied; the controller applies it after the owner approves, then runs `node scripts/test-db.mjs src/routes/moves-protection.db.test.ts`.)

- [ ] **Step 7: Commit.**

```bash
git add packages/core/prisma/schema.prisma packages/core/prisma/migrations/20261214120000_route_moves packages/core/src/routes/moves-protection.db.test.ts packages/core/src/customers/privacy-coverage.test.ts
git commit -m "feat(routes): route_moves table and protections (7c)"
```

---

## Task 2: Pure rules and score math (`moves-score.ts`)

**Files:**
- Modify: `packages/core/src/jobs/schedule.ts` (export `weekdayOf`)
- Create: `packages/core/src/routes/moves-score.ts`
- Test: `packages/core/src/routes/moves-score.test.ts`

**Interfaces:**
- Produces (all exported from `moves-score.ts`):
  - `MIN_IMPROVEMENT_MINUTES = 10`, `HOURS_SPREAD_WEIGHT = 0.25`, `GARDENS_SPREAD_WEIGHT = 5`
  - `WEEKLY_WEIGHT: Record<RoundFrequencyValue, number>`
  - `type TeamLoad = { teamId: string; minutes: number; gardens: number }`
  - `balancePenalty(loads: readonly TeamLoad[]): number`, `scoreOf(drivingMinutes: number, loads: readonly TeamLoad[]): number`
  - `type Target = { teamId: string; weekday: string }`
  - `weekdayName(date: string): string`, `cycleWeek(startDate: string): 0 | 1`
  - `isLongCycle(frequency): boolean` (monthly or less often)
  - `allowedTargets(round, ctx): Target[]`, `targetKey(roundId, target): string`
  - `newStartDate(round: { startDate: string; frequency }, to: { weekday: string }, effective: string): string`

- [ ] **Step 1: Export `weekdayOf`** in `jobs/schedule.ts` (change `const weekdayOf` to `export const weekdayOf`). Nothing else changes.

- [ ] **Step 2: Write the failing tests** `moves-score.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  allowedTargets,
  balancePenalty,
  cycleWeek,
  GARDENS_SPREAD_WEIGHT,
  HOURS_SPREAD_WEIGHT,
  isLongCycle,
  newStartDate,
  scoreOf,
  targetKey,
  weekdayName,
} from "./moves-score";

const ctx = (over: Partial<Parameters<typeof allowedTargets>[1]> = {}) => ({
  teamIds: ["a", "b"],
  workingDays: ["Monday", "Tuesday", "Wednesday"],
  allowedWeekdays: [] as string[],
  ...over,
});
const round = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  teamId: "a",
  frequency: "WEEKLY" as const,
  startDate: "2099-01-05", // a Monday
  allTeams: false,
  ...over,
});

describe("balancePenalty", () => {
  it("is 0 for fewer than two teams or equal loads", () => {
    expect(balancePenalty([])).toBe(0);
    expect(balancePenalty([{ teamId: "a", minutes: 100, gardens: 5 }])).toBe(0);
    expect(
      balancePenalty([
        { teamId: "a", minutes: 100, gardens: 5 },
        { teamId: "b", minutes: 100, gardens: 5 },
      ]),
    ).toBe(0);
  });
  it("weighs the spread of minutes and of gardens", () => {
    const loads = [
      { teamId: "a", minutes: 600, gardens: 10 },
      { teamId: "b", minutes: 400, gardens: 7 },
    ];
    expect(balancePenalty(loads)).toBeCloseTo(
      200 * HOURS_SPREAD_WEIGHT + 3 * GARDENS_SPREAD_WEIGHT,
    );
    expect(scoreOf(30, loads)).toBeCloseTo(30 + balancePenalty(loads));
  });
});

describe("weekdays and cycles", () => {
  it("names the weekday of a date", () => {
    expect(weekdayName("2099-01-05")).toBe("Monday");
    expect(weekdayName("2099-01-11")).toBe("Sunday");
  });
  it("tells the two weeks of a fortnightly cycle apart", () => {
    expect(cycleWeek("2099-01-05")).toBe(cycleWeek("2099-01-09")); // same week
    expect(cycleWeek("2099-01-05")).not.toBe(cycleWeek("2099-01-12")); // next week
    expect(cycleWeek("2099-01-05")).toBe(cycleWeek("2099-01-19")); // two weeks on
  });
  it("knows the long cycles", () => {
    expect(isLongCycle("MONTHLY")).toBe(true);
    expect(isLongCycle("YEARLY")).toBe(true);
    expect(isLongCycle("WEEKLY")).toBe(false);
    expect(isLongCycle("FORTNIGHTLY")).toBe(false);
  });
});

describe("allowedTargets", () => {
  it("lets a weekly round change weekday (working days) and team, never staying put", () => {
    const t = allowedTargets(round(), ctx()).map((x) => `${x.teamId}:${x.weekday}`);
    expect(t.sort()).toEqual(
      ["a:Tuesday", "a:Wednesday", "b:Monday", "b:Tuesday", "b:Wednesday"].sort(),
    );
  });
  it("keeps to the property's allowed weekdays", () => {
    const t = allowedTargets(round(), ctx({ allowedWeekdays: ["Monday", "Wednesday"] }));
    expect(t.every((x) => x.weekday === "Monday" || x.weekday === "Wednesday")).toBe(true);
    expect(t.some((x) => x.weekday === "Tuesday")).toBe(false);
  });
  it("lets a joint round change weekday only", () => {
    const t = allowedTargets(round({ allTeams: true }), ctx());
    expect(t.every((x) => x.teamId === "a")).toBe(true);
    expect(t.map((x) => x.weekday).sort()).toEqual(["Tuesday", "Wednesday"]);
  });
  it("lets a long-cycle round change team only", () => {
    const t = allowedTargets(round({ frequency: "QUARTERLY" }), ctx());
    expect(t).toEqual([{ teamId: "b", weekday: "Monday" }]);
  });
  it("lets a fortnightly round change weekday and team within its own week", () => {
    const t = allowedTargets(round({ frequency: "FORTNIGHTLY" }), ctx());
    expect(t).toHaveLength(5);
  });
  it("has no target when only one team and one working day exist", () => {
    expect(allowedTargets(round(), ctx({ teamIds: ["a"], workingDays: ["Monday"] }))).toEqual([]);
  });
});

describe("targetKey", () => {
  it("is the same for the same round, team and weekday", () => {
    expect(targetKey("r1", { teamId: "b", weekday: "Friday" })).toBe("r1|b|Friday");
  });
});

describe("newStartDate", () => {
  it("keeps the start date when the weekday stays", () => {
    expect(
      newStartDate({ startDate: "2099-01-05", frequency: "WEEKLY" }, { weekday: "Monday" }, "2099-02-01"),
    ).toBe("2099-01-05");
  });
  it("takes the first matching weekday on or after the agreed date (weekly)", () => {
    // 2099-02-04 is a Wednesday; the next Friday is 2099-02-06.
    expect(
      newStartDate({ startDate: "2099-01-05", frequency: "WEEKLY" }, { weekday: "Friday" }, "2099-02-04"),
    ).toBe("2099-02-06");
  });
  it("keeps the cycle week for a fortnightly round", () => {
    const start = "2099-01-05"; // Monday
    const date = newStartDate({ startDate: start, frequency: "FORTNIGHTLY" }, { weekday: "Thursday" }, "2099-01-26");
    expect(weekdayName(date)).toBe("Thursday");
    expect(cycleWeek(date)).toBe(cycleWeek(start));
    expect(date >= "2099-01-26").toBe(true);
  });
  it("refuses a weekday change for a long-cycle round", () => {
    expect(() =>
      newStartDate({ startDate: "2099-01-05", frequency: "MONTHLY" }, { weekday: "Friday" }, "2099-02-04"),
    ).toThrow();
  });
});
```
(2099-01-05 is a Monday. Check with the test run; if the machine says otherwise, fix the dates, not the code.)

- [ ] **Step 3: Run to see it fail.**

```bash
npm.cmd run test -w @ace/core -- src/routes/moves-score.test.ts
```
Expected: FAIL (module not found).

- [ ] **Step 4: Implement** `moves-score.ts`:

```ts
// Pure rules and score arithmetic for route moves (stage 7c). No database, no clock. Browser-safe.

import { DomainError } from "../customers/access";
import { WEEKDAYS } from "../customers/schemas";
import type { RoundFrequencyValue } from "../jobs/labels";
import { mondayOf, nextWeekday, weekdayOf } from "../jobs/schedule";
import { addDays, fromDateString } from "../quotes/reference";

/** A move is kept only when the score improves by at least this many minutes a week. */
export const MIN_IMPROVEMENT_MINUTES = 10;
/** Score minutes per minute of spread between the teams' weekly work minutes. */
export const HOURS_SPREAD_WEIGHT = 0.25;
/** Score minutes per garden of spread between the teams' weekly garden counts. */
export const GARDENS_SPREAD_WEIGHT = 5;

/** How much of a standing week one run of a round is worth. */
export const WEEKLY_WEIGHT: Record<RoundFrequencyValue, number> = {
  WEEKLY: 1,
  FORTNIGHTLY: 0.5,
  MONTHLY: 12 / 52,
  QUARTERLY: 4 / 52,
  HALF_YEARLY: 2 / 52,
  YEARLY: 1 / 52,
};

export type TeamLoad = { teamId: string; minutes: number; gardens: number };

export function balancePenalty(loads: readonly TeamLoad[]): number {
  if (loads.length < 2) return 0;
  const minutes = loads.map((l) => l.minutes);
  const gardens = loads.map((l) => l.gardens);
  return (
    HOURS_SPREAD_WEIGHT * (Math.max(...minutes) - Math.min(...minutes)) +
    GARDENS_SPREAD_WEIGHT * (Math.max(...gardens) - Math.min(...gardens))
  );
}

/** The score a plan is judged by: weekly driving minutes plus the balance penalty. Lower is better. */
export const scoreOf = (drivingMinutes: number, loads: readonly TeamLoad[]): number =>
  drivingMinutes + balancePenalty(loads);

export type Target = { teamId: string; weekday: string };

export const weekdayName = (date: string): string => WEEKDAYS[weekdayOf(date)]!;

/** A Monday, so week numbers count from it. */
const REFERENCE_MONDAY = "2001-01-01";

/** 0 or 1: which week of a fortnightly cycle a date is in (weeks run Monday to Sunday). */
export function cycleWeek(date: string): 0 | 1 {
  const days = Math.round(
    (fromDateString(mondayOf(date)).getTime() - fromDateString(REFERENCE_MONDAY).getTime()) /
      86_400_000,
  );
  const weeks = Math.round(days / 7);
  return (((weeks % 2) + 2) % 2) as 0 | 1;
}

/** Monthly or less often: may change team but not weekday. */
export const isLongCycle = (frequency: RoundFrequencyValue): boolean =>
  frequency !== "WEEKLY" && frequency !== "FORTNIGHTLY";

export type TargetRound = {
  id: string;
  teamId: string;
  frequency: RoundFrequencyValue;
  startDate: string;
  allTeams: boolean;
};

/**
 * Every team and weekday the round may be moved to by the hard rules (never the place it is now).
 * `workingDays` are the weekdays on which a running round exists; `allowedWeekdays` is the property's own
 * limit (empty means any day). The round's current weekday is always allowed.
 */
export function allowedTargets(
  round: TargetRound,
  ctx: {
    teamIds: readonly string[];
    workingDays: readonly string[];
    allowedWeekdays: readonly string[];
  },
): Target[] {
  const current = weekdayName(round.startDate);
  const weekdays = isLongCycle(round.frequency)
    ? [current]
    : WEEKDAYS.filter(
        (day) =>
          day === current ||
          (ctx.workingDays.includes(day) &&
            (ctx.allowedWeekdays.length === 0 || ctx.allowedWeekdays.includes(day))),
      );
  const teams = round.allTeams ? [round.teamId] : ctx.teamIds;
  const targets: Target[] = [];
  for (const teamId of teams) {
    for (const weekday of weekdays) {
      if (teamId === round.teamId && weekday === current) continue;
      targets.push({ teamId, weekday });
    }
  }
  return targets;
}

export const targetKey = (roundId: string, target: Target): string =>
  `${roundId}|${target.teamId}|${target.weekday}`;

/**
 * The round's new start date. It changes only when the weekday changes: the first date on or after
 * `effective` on the new weekday, in the same cycle week for a fortnightly round. A long-cycle round cannot
 * change weekday.
 */
export function newStartDate(
  round: { startDate: string; frequency: RoundFrequencyValue },
  to: { weekday: string },
  effective: string,
): string {
  if (to.weekday === weekdayName(round.startDate)) return round.startDate;
  if (isLongCycle(round.frequency)) throw new DomainError("This round cannot change weekday.");
  let date = nextWeekday(effective, to.weekday);
  if (round.frequency === "FORTNIGHTLY" && cycleWeek(date) !== cycleWeek(round.startDate)) {
    date = addDays(date, 7);
  }
  return date;
}
```
Adjust import paths to the real exports (`addDays`, `fromDateString` are used by `schedule.ts` from `../quotes/reference`).

- [ ] **Step 5: Run to see it pass; typecheck and lint.**

```bash
npm.cmd run test -w @ace/core -- src/routes/moves-score.test.ts
npm.cmd run typecheck -w @ace/core
npm.cmd run lint -w @ace/core
```
Expected: pass.

- [ ] **Step 6: Commit.**

```bash
git add packages/core/src/jobs/schedule.ts packages/core/src/routes/moves-score.ts packages/core/src/routes/moves-score.test.ts
git commit -m "feat(routes): pure move rules and score arithmetic (7c)"
```

---

## Task 3: Pure model and move search (`moves-model.ts`)

**Files:**
- Create: `packages/core/src/routes/moves-model.ts`
- Test: `packages/core/src/routes/moves-model.test.ts`

**Interfaces:**
- Consumes: `simulateDay`, `numberDay`, `PlanInput`, `PlanStop`, `TeamOrder`, `DayPlan` from `./plan` and `./plan-search`; everything from `./moves-score`.
- Produces:
  - `type ModelRound = { id: string; propertyId: string; teamId: string; frequency: RoundFrequencyValue; startDate: string; dayPosition: number; allTeams: boolean; bakkieStays: boolean; createdAt: string; onSiteMinutes: number; windowStartMinute: number | null; windowEndMinute: number | null; allowedWeekdays: readonly string[] }`
  - `type ModelInput = { rounds: readonly ModelRound[]; teamIds: readonly string[]; plan: Pick<PlanInput, "dayStartMinute" | "dayLengthMinutes" | "driveSeconds" | "walkSeconds"> }`
  - `type Model` (opaque; built by `buildModel`), `buildModel(input: ModelInput): Model`
  - `baselineOf(model: Model): { drivingMinutes: number; loads: TeamLoad[]; score: number }`
  - `type MoveEvaluation = { roundId: string; from: Target; to: Target; drivingBefore: number; drivingAfter: number; savedMinutes: number; loadsBefore: TeamLoad[]; loadsAfter: TeamLoad[]; scoreGain: number; newPosition: number | null }`
  - `evaluateMove(model: Model, roundId: string, to: Target): MoveEvaluation | null` (null = infeasible)
  - `findMoves(model: Model, opts: { openRoundIds: ReadonlySet<string>; declined: ReadonlySet<string>; max: number; maxSimulations?: number }): { moves: MoveEvaluation[]; capped: boolean }`
  - `positionIn(model: Model, roundId: string, to: Target): number | null` (the planner number used at apply time; same search as `evaluateMove`)
  - `MAX_SIMULATIONS = 60_000`

Design (read before coding):
- Model day key = `` `${week}:${weekday}` `` (`week` 0 or 1). A WEEKLY round is in both weeks, a FORTNIGHTLY round in `cycleWeek(startDate)` only, a long-cycle round in no day (it only adds a constant load).
- A day's stops are the rounds of that key sorted by (`dayPosition`, `createdAt`, `id`). Stop id = round id. `orders` = `teamIds.map(teamId => ({ teamId, stopIds: sorted.filter(s => s.teamId === teamId || s.allTeams).map(s => s.id) }))`.
- A day's metrics from `simulateDay`: `driveMinutes = plan.driveSeconds / 60`; per team `minutes` = sum of `(endSec - startSec) / 60` over visits whose `teamIds` include the team; per team `gardens` = count of such visits.
- Weekly totals = `0.5 x` every model day's metrics + constants for long-cycle rounds (`WEEKLY_WEIGHT[f]` x on-site minutes, and x 1 garden, to the round's team).
- A simulation cache keyed by `JSON.stringify(orders)` is shared by all days (a stop id always means the same stop); count real simulations in `model.simulations`.
- `evaluateMove`:
  - Same weekday, other team: one day. Different weekday: old day without the stop, new day with it (a missing new day is an empty day: every team with an empty list).
  - Insert at every index 0..len of the target team's list (for a joint round: at the same index `k` in every team's list, clamped to each list's length, `k` from 0 to the longest list). Pick the insertion with the smallest key (infeasible count, `overDay` as 0/1, `driveSeconds`, `finishSec`).
  - Infeasible (return `null`): the moved stop is in `plan.infeasible`; or the new day has more infeasible stops than its baseline; or the new day is `overDay` while its baseline was not.
  - `newPosition` = `numberDay(bestOrders, isJoint).get(roundId)` from the first week the round is in, or `null` for a long-cycle round.
  - Long-cycle rounds: no day simulation; the evaluation moves the constant load between teams; `drivingAfter = drivingBefore`.
- `findMoves`: for each round not in `openRoundIds` (sorted by id for determinism) take `allowedTargets` (context: `teamIds`, `workingDays` = weekdays that have a round with a day key, `allowedWeekdays` = the round's own), drop `declined` (`targetKey`), evaluate, keep the best gain per round when `scoreGain >= MIN_IMPROVEMENT_MINUTES`. Rank by `scoreGain` descending, ties by round id then target key; slice `max`. Stop and set `capped` when `model.simulations >= MAX_SIMULATIONS`.

- [ ] **Step 1: Write the failing tests** `moves-model.test.ts`. Build a tiny world on a line: base at 0, property `p<N>` at position `N`; `driveSeconds(a, b) = |pos(a) - pos(b)| * 60` (null when either is unknown); `walkSeconds = () => null` (no walking). `dayStartMinute: 450`, `dayLengthMinutes: 480`. A helper `r(id, teamId, startDate, dayPosition, over?)` makes a weekly `ModelRound` (propertyId `p<digits of id>`, `onSiteMinutes: 30`, no window, `allowedWeekdays: []`, `createdAt: "2099-01-01T00:00:00Z"`). Monday = `2099-01-05`, Tuesday = `2099-01-06`, Wednesday = `2099-01-07`.

World A: team `a`, `b`. Monday: `r("r10","a",Mon,1)` at p10. Tuesday: `r("r11","a",Tue,1)` at p11 and `r("r12","a",Tue,2)` at p12. Team `b` has `r("r50","b",Wed,1)` at p50 (so Wednesday is a working day and `b` is not empty).

Tests (each with the concrete assertion):
1. `baselineOf` equals the sum of `simulateDay` over the model days: compute the expected driving in the test by calling `simulateDay` directly on the three days (week 0 and week 1 are identical for weekly rounds, each counted `0.5`) and compare with `toBeCloseTo`.
2. `evaluateMove(model, "r10", { teamId: "a", weekday: "Tuesday" })` is not null, `drivingAfter < drivingBefore`, `savedMinutes` equals `drivingBefore - drivingAfter`, `scoreGain` equals the score difference computed from `loadsBefore`/`loadsAfter` with `scoreOf`, and `newPosition` is an integer from 1 to 3.
3. A window the new day cannot meet: give `r10` `windowStartMinute: 450, windowEndMinute: 455` (5 minutes after the day start) and make Tuesday busy so the stop cannot be first (the stop is reachable only at 450 + 10 min drive = 460 > 455 on any day, so it is infeasible everywhere): `evaluateMove` returns `null`.
4. A joint round: `r("r10", ..., { allTeams: true })` is in both teams' lists; `evaluateMove` to Tuesday keeps it in every team's list (the `loadsAfter` gardens of both teams include it); and `allowedTargets` never offers a team change.
5. A long-cycle round (`frequency: "QUARTERLY"`): `evaluateMove` to the other team has `drivingAfter === drivingBefore` and the weights move between teams: `loadsAfter` team minutes change by `(4 / 52) * 30` for each of the two teams.
6. A fortnightly round exists only in its own week: its model day appears once; weekly driving counts it at `0.5` of one day.
7. `findMoves` returns at most `max` moves, best gain first, never a move below 10 minutes, skips `openRoundIds`, skips a `declined` key, and at most one move per round. Use World A with `r10` as the obvious mover (it saves about 20 driving minutes a week at weight 1.0 by joining Tuesday's neighbours); assert `moves[0].roundId === "r10"`.
8. `capped`: with `MAX_SIMULATIONS` mocked low (export a `setMaxSimulationsForTest` or read it from an options argument `findMoves(model, { ..., maxSimulations })` defaulting to `MAX_SIMULATIONS`), the run stops and `capped` is true.

- [ ] **Step 2: Run to see them fail.**

```bash
npm.cmd run test -w @ace/core -- src/routes/moves-model.test.ts
```
Expected: FAIL.

- [ ] **Step 3: Implement** `moves-model.ts` to the design above. Required structure (write the bodies fully; no placeholders):

```ts
import type { RoundFrequencyValue } from "../jobs/labels";
import { numberDay, ... } from "./plan-search";
import { simulateDay, type DayPlan, type PlanInput, type PlanStop, type TeamOrder } from "./plan";
import {
  allowedTargets, cycleWeek, isLongCycle, MIN_IMPROVEMENT_MINUTES, scoreOf, targetKey,
  weekdayName, WEEKLY_WEIGHT, type Target, type TeamLoad,
} from "./moves-score";

export const MAX_SIMULATIONS = 60_000;

export type ModelRound = { /* as in Interfaces */ };
export type ModelInput = { /* as in Interfaces */ };

type DayMetrics = { driveMinutes: number; minutes: Map<string, number>; gardens: Map<string, number> };
type Day = { key: string; rounds: ModelRound[]; plan: DayPlan; metrics: DayMetrics };

export type Model = {
  readonly input: ModelInput;
  readonly rounds: Map<string, ModelRound>;
  readonly days: Map<string, Day>;
  readonly extras: ModelRound[];          // long-cycle rounds
  simulations: number;
  cache: Map<string, DayPlan>;
};
```
Helper functions to write: `daysOf(round): string[]` (keys the round is in), `sortRounds(rounds)`, `ordersOf(model, rounds)`, `stopsOf(model, rounds)` building `Map<string, PlanStop>` (`id` = round id, `propertyId`, `onSiteMinutes`, window, `joint: allTeams`, `bakkieStays`), `simulate(model, rounds, orders)` (cache by `JSON.stringify(orders)`; build `PlanInput` from `model.input.plan` plus `stops`), `metricsOf(plan, teamIds)`, `weeklyTotals(model, override?)` (sum `0.5 x` metrics over days, with an optional map of replaced days, plus long-cycle constants), `loadsFrom(totals, teamIds)`.

For the new day's insertion search, write `bestInsertion(model, dayRounds, moved: ModelRound, targetTeamId)`:

```ts
// dayRounds: the rounds already on that model day (without `moved`), already sorted.
// Returns { plan, orders } of the best insertion, or null when there is no feasible one.
```
It builds, for each index `k` (0..len), the orders = `ordersOf(model, dayRounds)` with the moved id inserted into the target team's list at `k` (joint: into every team's list at `min(k, list.length)`), simulates and keeps the best by `[infeasible.length, overDay ? 1 : 0, driveSeconds, finishSec]`.

- [ ] **Step 4: Run to see them pass; typecheck; lint.**

```bash
npm.cmd run test -w @ace/core -- src/routes/moves-model.test.ts
npm.cmd run typecheck -w @ace/core
npm.cmd run lint -w @ace/core
```
Expected: pass.

- [ ] **Step 5: Commit.**

```bash
git add packages/core/src/routes/moves-model.ts packages/core/src/routes/moves-model.test.ts
git commit -m "feat(routes): standing-week model and move search (7c)"
```

---

## Task 4: Reading the running rounds (`travel-input.ts`, `moves-load.ts`)

**Files:**
- Create: `packages/core/src/routes/travel-input.ts`
- Modify: `packages/core/src/routes/plan-load.ts`
- Create: `packages/core/src/routes/moves-load.ts`
- Test: `packages/core/src/routes/moves-load.db.test.ts`

**Interfaces:**
- Consumes: `ModelInput`, `ModelRound` (Task 3); `readRouteSettings`, `readLearnedOnSite`, `readWalkOverrides`, `walkKey`, `currentAgreements`, `dormantReason`, `ROUND_PROPERTY_SELECT` (jobs).
- Produces:
  - `readTravelInput(store: Pick<Db, "travelTime" | "walkOverride">, settings: RouteSettingsValues, properties: readonly { id: string; latitude: number; longitude: number; locatedAt: Date | null }[]): Promise<{ driveSeconds: PlanInput["driveSeconds"]; walkSeconds: PlanInput["walkSeconds"]; reachable: ReadonlySet<string> }>` (`reachable` = property ids with a fresh drive time to and from the base).
  - `type MoveLoad = { input: ModelInput; leftOut: number; settings: RouteSettingsValues; roundMeta: Map<string, { propertyId: string; customerId: string; updatedAt: Date; frequency: RoundFrequencyValue; startDate: string; teamId: string }> } | { problem: "no-base" | "no-teams" }`
  - `readMoveModel(store: MoveStore, now?: Date): Promise<MoveLoad>` (no role check; not in the barrel). `MoveStore = Pick<Db, "team" | "round" | "quote" | "travelTime" | "walkOverride" | "routeSettings" | "$queryRaw">` (adjust to what the called helpers need).

- [ ] **Step 1: Extract `readTravelInput`.** Move the logic of `plan-load.ts` from "Travel times: a row is stale when either end's position is newer than it" through the creation of `driveSeconds` and `walkSeconds` into `travel-input.ts`, taking the located properties as the argument and returning the two functions plus `reachable`. Change `readPlanDay` to call it and keep its `included`/`leftOut` logic using `reachable`. Behaviour must not change: the existing 7b tests (`plan-load*.test.ts`, `plan-day*.db.test.ts`) are the safety net. Run them before and after:

```bash
cd packages/core && node scripts/test-db.mjs src/routes/plan-day.db.test.ts
```
(find the real file names with a Glob on `src/routes/plan*.db.test.ts` and run all of them).

- [ ] **Step 2: Write the failing DB test** `moves-load.db.test.ts` (use `withRollback`, `lockRouteTests`, `cleanRouteTables`/`isolateProperties` as the other route DB tests do): with the route settings base set, two located properties with fresh `travelTime` rows (both directions to and from `"base"` and between them, mode `DRIVE`), a team, and a running round on each (`makeRound`), `readMoveModel` returns `input.rounds` of length 2 with the right `teamId`, `startDate`, `dayPosition`, `allowedWeekdays` and window of the property, and `leftOut: 0`. Then: a third property with no location is counted in `leftOut` and absent from `rounds`; an ended round and a round of an anonymised or dormant customer are absent; an archived team is absent from `teamIds`; with no base set the result is `{ problem: "no-base" }`.

- [ ] **Step 3: Run it to see it fail.** `node scripts/test-db.mjs src/routes/moves-load.db.test.ts` (needs the Task 1 migration applied).

- [ ] **Step 4: Implement `readMoveModel`.**
  1. `settings = await readRouteSettings(store)`; no base coordinates gives `{ problem: "no-base" }`.
  2. `teams = await store.team.findMany({ where: { archivedAt: null }, orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }], select: { id: true } })`; none gives `{ problem: "no-teams" }`.
  3. Rounds: `store.round.findMany({ where: { endedAt: null, team: { archivedAt: null } }, select: { id, propertyId, teamId, frequency, startDate, dayPosition, allTeams, bakkieStays, createdAt, updatedAt, property: { select: { ...ROUND_PROPERTY_SELECT, latitude, longitude, locationStatus, locatedAt, windowStartMinute, windowEndMinute, allowDayMonday ... allowDaySunday (use the same columns `customers/mappers.ts` maps), customer: { select: { id, status, anonymisedAt } } } } } })`. Keep a round only when `dormantReason(property, agreements.get(propertyId))` is null (the same test `listRounds` uses; copy its use of `currentAgreements(store, propertyIds)`), the property is located (`locationStatus` FOUND or MANUAL and coordinates set), and `readTravelInput(...).reachable` has the property. Count the rest that are running but unlocated or unreachable in `leftOut`.
  4. `onSiteMinutes = learned.get(propertyId) ?? settings.defaultOnSiteMinutes`; `allowedWeekdays` mapped as in `customers/mappers.ts`.
  5. Return `{ input: { rounds, teamIds, plan: { dayStartMinute, dayLengthMinutes, driveSeconds, walkSeconds } }, leftOut, settings, roundMeta }`. `createdAt` in `ModelRound` is `createdAt.toISOString()`, `startDate` via `toDateString`.

- [ ] **Step 5: Run the DB tests, typecheck, lint.**

```bash
cd packages/core && node scripts/test-db.mjs src/routes/moves-load.db.test.ts
cd ../.. && npm.cmd run typecheck -w @ace/core && npm.cmd run lint -w @ace/core
```
Expected: pass.

- [ ] **Step 6: Commit.**

```bash
git add packages/core/src/routes/travel-input.ts packages/core/src/routes/plan-load.ts packages/core/src/routes/moves-load.ts packages/core/src/routes/moves-load.db.test.ts
git commit -m "feat(routes): read the running rounds into the move model (7c)"
```

---

## Task 5: Find improvements and the list (`moves.ts`, part 1)

**Files:**
- Create: `packages/core/src/routes/moves.ts`
- Modify: `packages/core/src/routes/labels.ts`, `packages/core/src/routes/index.ts`
- Test: `packages/core/src/routes/moves.db.test.ts`

**Interfaces:**
- Consumes: `readMoveModel`, `buildModel`, `findMoves`, `baselineOf` (Tasks 3 and 4); `assertRole`, `MANAGEMENT`, `logJobEvent`, `inTx`.
- Produces (exported from `moves.ts` and the barrel):
  - `type MoveRow = { id: string; status: RouteMoveStatusValue; roundId: string; propertyId: string; propertyLabel: string; customerId: string; customerName: string; from: Target; to: Target; fromTeamName: string; toTeamName: string; savedMinutes: number; scoreGain: number; teamsBefore: TeamLoadNamed[]; teamsAfter: TeamLoadNamed[]; note: string | null; effectiveDate: string | null; stale: boolean; createdAt: Date; discussedAt: Date | null; agreedAt: Date | null; appliedAt: Date | null; declinedAt: Date | null }` where `TeamLoadNamed = TeamLoad & { teamName: string }` and `RouteMoveStatusValue` = the six statuses (add the union to `routes/labels.ts` with `MOVE_STATUS_LABELS`).
  - `type FindResult = { found: number; leftOut: number; capped: boolean } | { problem: "no-base" | "no-teams" }`
  - `findImprovements(store: MoveWriteStore, actor: Actor, now?: Date): Promise<FindResult>` (run in a transaction by the caller)
  - `listMoves(store, actor): Promise<MoveRow[]>` (newest first; `stale` computed, no writes)
  - `ROUTE_MESSAGES` additions: `moveOutOfDate: "This suggestion is out of date. Find improvements again."`, `moveNotFound: "That suggestion was not found."`, `moveWrongStep: "That step is not available for this suggestion."`, `moveBadDate: "Choose a date from today up to 28 days ahead."`, `moveNoteNeeded: "Write what the client said."`, `moveLimitNone: "That would leave no allowed weekday."`.

- [ ] **Step 1: Write the failing DB tests** `moves.db.test.ts` (made-up data; serialise with `lockRouteTests`):
  - **World:** route base set; teams `ZZ E2E Team A`, `ZZ E2E Team B`; located properties with fresh travel times in both directions to the base and between every pair; rounds laid out so one round clearly belongs on another weekday (copy the geometry of the Task 3 unit test: positions close together on Tuesday, one far-off Monday round whose property sits next to Tuesday's). Put the travel-time rows in a helper `seedTravel(tx, ids, positions)` in `routes/test-helpers.ts` (add it; time = distance x 60 s, meters = distance x 1000, mode DRIVE, `fetchedAt` now).
  - `findImprovements` as manager creates `SUGGESTED` rows for the obvious move, `found` matches, `savedMinutes > 0`, `scoreGain >= 10`, the audit has `route.move.suggested` rows with only ids and words in `after`, and a second run replaces the earlier `SUGGESTED` rows (count stays the same, an audit `route.move.refreshed` holds the number deleted).
  - A round in an open move (`TO_DISCUSS`, created with `tx.routeMove.create`) is skipped; a `DECLINED` move for the same round, team and weekday is not suggested again.
  - `maxMoveSuggestions = 1` (set `routeSettings`) returns one row.
  - Stale open moves (round `updatedAt` differs) become `OUT_OF_DATE` on a run.
  - Roles: `crew`/`FIELD` style actors and a staff role that is not owner or manager are refused (`ForbiddenError`) by `findImprovements` and `listMoves`.
  - `listMoves` flags `stale` without writing (status stays) and returns the team names, the customer name and the property label.
  - The portal login reads none of it (covered by Task 1's protection test; do not repeat).

- [ ] **Step 2: Run to see them fail.** `node scripts/test-db.mjs src/routes/moves.db.test.ts`.

- [ ] **Step 3: Implement `findImprovements`:**
  1. `assertRole(actor, MANAGEMENT)`.
  2. `load = await readMoveModel(store, now)`; a `problem` is returned as is.
  3. Mark stale open moves: for every move with status `SUGGESTED`, `TO_DISCUSS` or `AGREED` whose round is stale (`isStale` helper below) set `OUT_OF_DATE` and audit `route.move.out_of_date`.
  4. Delete the remaining `SUGGESTED` rows, audit `route.move.refreshed` with `{ count }` when any.
  5. `openRoundIds` = round ids of moves in `TO_DISCUSS` or `AGREED`; `declined` = `targetKey(roundId, { teamId: toTeamId, weekday: toWeekday })` of every `DECLINED` move.
  6. `model = buildModel(load.input)`, `{ moves, capped } = findMoves(model, { openRoundIds, declined, max: load.settings.maxMoveSuggestions })`.
  7. Create a `RouteMove` per move (`roundUpdatedAt` from `load.roundMeta`, `teamsBefore`/`teamsAfter` = `loadsBefore`/`loadsAfter` as `[{ teamId, minutes, gardens }]`, `createdById: actor.id`), audit `route.move.suggested` (entity `route_move`, `after: { roundId, toTeamId, toWeekday }`).
  8. Return `{ found: moves.length, leftOut: load.leftOut, capped }`.
  The staleness helper `isStale(move, round)` (also used by Tasks 6 and the list): `round.endedAt !== null || round.updatedAt.getTime() !== move.roundUpdatedAt.getTime() || round.team.archivedAt !== null || round.property.customer.anonymisedAt !== null`.

- [ ] **Step 4: Implement `listMoves`** (role check, then a `findMany` with the round, property label, customer name, both team names; map to `MoveRow`; names of teams inside `teamsBefore`/`teamsAfter` are looked up from the teams table in one query). `stale` is `isStale` for `SUGGESTED`/`TO_DISCUSS`/`AGREED` moves; the other statuses are never stale. A stale open move is shown with `status: "OUT_OF_DATE"` (without writing).

- [ ] **Step 5: Export** from `routes/index.ts`: `findImprovements`, `listMoves`, the types, and the new `ROUTE_MESSAGES` entries (they come with `export * from "./labels"`). `readMoveModel` stays out of the barrel.

- [ ] **Step 6: Run the DB tests, typecheck, lint.**

```bash
cd packages/core && node scripts/test-db.mjs src/routes/moves.db.test.ts
cd ../.. && npm.cmd run typecheck -w @ace/core && npm.cmd run lint -w @ace/core
```
Expected: pass.

- [ ] **Step 7: Commit.**

```bash
git add packages/core/src/routes/moves.ts packages/core/src/routes/moves.db.test.ts packages/core/src/routes/labels.ts packages/core/src/routes/index.ts packages/core/src/routes/test-helpers.ts
git commit -m "feat(routes): Find improvements and the move list (7c)"
```

---

## Task 6: Status steps and applying a move

**Files:**
- Modify: `packages/core/src/jobs/rounds.ts` (`updateRound` option `rebuildFrom`)
- Modify: `packages/core/src/routes/moves.ts`, `packages/core/src/routes/index.ts`
- Test: `packages/core/src/jobs/rounds-rebuild-from.db.test.ts`, `packages/core/src/routes/moves-steps.db.test.ts`

**Interfaces:**
- Consumes: `updateRound(store, actor, roundId, input, now)` (existing), `lockCustomer`, `lockProperties`, `lockTeams`, `newStartDate`, `positionIn`, `readMoveModel`.
- Produces (in `moves.ts`, all `(store, actor, ...) => Promise<void>` unless stated; callers run them in a transaction):
  - `talkToClient(store, actor, moveId, note?: string)` : `SUGGESTED` to `TO_DISCUSS`
  - `recordAgreed(store, actor, moveId, effectiveDate: string, now?: Date)` : `TO_DISCUSS` to `AGREED`
  - `recordDeclined(store, actor, moveId, input: { reason: string; addLimit?: boolean })` : `SUGGESTED`, `TO_DISCUSS` or `AGREED` to `DECLINED`
  - `applyMove(store, actor, moveId, now?: Date)` : `AGREED` to `APPLIED`
  - `updateRound(..., opts?: { rebuildFrom?: string })` (new last parameter)
- Messages used: `ROUTE_MESSAGES.moveOutOfDate`, `.moveNotFound`, `.moveWrongStep`, `.moveBadDate`, `.moveNoteNeeded`, `.moveLimitNone`, `.planDayChanged`.

- [ ] **Step 1: `updateRound` option, test first.** Write `rounds-rebuild-from.db.test.ts`: a weekly round with visits for the next 28 days (create with `makeRound` and the same sync call the other round tests use, date helpers from `jobs/test-helpers`; use 2099 dates and pass `now` as a 2099 date). `updateRound` with a new team and `{ rebuildFrom: <date 10 days ahead> }` leaves the round's links on visits dated before that date untouched (still linked, still the old team) and rebuilds from that date (visits on or after it follow the new team). Without the option behaviour is unchanged (existing `rounds.db.test.ts` stays green). Run it and see it fail.

- [ ] **Step 2: Implement** in `rounds.ts`: add `opts: { rebuildFrom?: string } = {}` to `updateRound`; compute `const from = opts.rebuildFrom !== undefined && opts.rebuildFrom > today ? opts.rebuildFrom : today;` and pass `from` instead of `today` to `rebuildVisits` (which passes it to `unstartedFrom` and `removeRoundsFromVisits`). `syncVisits` is still called with `now`. Nothing else changes; the audit line for `round.updated` is unchanged.

- [ ] **Step 3: Run** `node scripts/test-db.mjs src/jobs/rounds-rebuild-from.db.test.ts src/jobs/rounds.db.test.ts` (use the real name of the existing rounds DB test). Pass.

- [ ] **Step 4: Write the failing step tests** `moves-steps.db.test.ts` (World as in Task 5, helper `makeMove(tx, over)` in `routes/test-helpers.ts` creating a `RouteMove` with a valid snapshot of the round's current `updatedAt`):
  - **Roles:** each of the four functions refuses a non-management actor.
  - **talkToClient:** `SUGGESTED` becomes `TO_DISCUSS`, stores the note, `discussedById`/`discussedAt`, audit `route.move.to_discuss`; from any other status gives `moveWrongStep`.
  - **recordAgreed:** `TO_DISCUSS` becomes `AGREED` with the date; a date before today, or more than 28 days ahead, or not a date gives `moveBadDate`; audit `route.move.agreed`.
  - **recordDeclined:** needs a reason (`moveNoteNeeded` when blank), stores it as the note, `DECLINED`, audit `route.move.declined`; `addLimit: true` on a weekday change removes the declined weekday from the property's allowed weekdays (from empty it becomes the other six), and refuses with `moveLimitNone` when it would leave none; `addLimit` on a team-only move is ignored.
  - **applyMove (the main case):** a weekly round Monday to Tuesday, team unchanged, `effectiveDate` 10 days ahead. After applying: status `APPLIED` with `appliedAt`/`appliedById`; the round's `startDate` is the first Tuesday on or after the agreed date; `teamId` as in the move; `dayPosition` equals the planner number (from `positionIn`) or the fallback; visits dated before the agreed date still exist on Monday and are untouched; visits from the agreed date on are on Tuesdays; audit `route.move.applied` and `round.updated`.
  - **Fortnightly:** the new `startDate` is in the same cycle week as before (`cycleWeek` equal).
  - **Team-only move:** the `startDate` is unchanged.
  - **Stale:** the round edited after the suggestion (touch `updatedAt` via `tx.round.update`) makes `applyMove` mark `OUT_OF_DATE` and refuse with `moveOutOfDate`; an ended round likewise; so does an archived target team.
  - **Not agreed:** `applyMove` on `SUGGESTED` gives `moveWrongStep`.
  - **Concurrency:** two `applyMove` calls on the same move, run one after the other in two transactions, give exactly one `APPLIED` and the second `moveWrongStep` (re-reads the status under the lock). One of the two rounds' properties changing its team's day between the read and the lock gives `planDayChanged` is NOT required; the status re-read is the concurrency check here.
  - **Take back:** after applying, `updateRound` to the old weekday works as before (nothing in `route_moves` blocks it).

- [ ] **Step 5: Run them to see them fail** (`node scripts/test-db.mjs src/routes/moves-steps.db.test.ts`).

- [ ] **Step 6: Implement the steps in `moves.ts`.** Shared helper:

```ts
async function lockedMove(store: MoveWriteStore, moveId: string) {
  // 1. read the move with its round and the round's property (to find the customer);
  // 2. lockCustomer(customerId), lockProperties([propertyId]), lockTeams([fromTeamId, toTeamId, round.teamId]);
  // 3. re-read the move and the round under the locks (the second read is the one acted on);
  // 4. missing move: throw new DomainError(ROUTE_MESSAGES.moveNotFound).
}
```
Each step calls it, then checks the status is the allowed one (else `DomainError(moveWrongStep)`), then checks `isStale`; a stale move is written `OUT_OF_DATE` (audit `route.move.out_of_date`) and then `DomainError(moveOutOfDate)` is thrown AFTER the write. Because a thrown error rolls back the surrounding transaction, write the `OUT_OF_DATE` mark and return a result `{ ok: false, reason: "out-of-date" }` instead of throwing for that one case: each step returns `Promise<{ ok: true } | { ok: false; reason: "out-of-date" }>`, and the server action turns `out-of-date` into the notice. (All other problems still throw `DomainError`.)

`applyMove` order of work, all inside the callers' transaction:
1. `lockedMove`; status must be `AGREED`; stale check as above.
2. `effectiveDate` must be present (it is, by the CHECK) and not before today (`todaySA(now)`); if it is now in the past, `DomainError(moveBadDate)`.
3. Position: `load = await readMoveModel(store, now)`; when it is a model (not a `problem`) and the round is in `load.input.rounds`, `position = positionIn(buildModel(load.input), roundId, { teamId: toTeamId, weekday: toWeekday })`; otherwise (or when it returns null) the fallback of ruling 10 (`max(dayPosition)` of the target team's running rounds whose `startDate` weekday is `toWeekday`, plus 1, capped at 50, at least 1).
4. Build the `RoundInput` from the round (`name`, `frequency`, `allTeams`, `bakkieStays`, items from `roundItem` in `sortOrder` order) with `teamId: toTeamId`, `startDate: newStartDate(round, { weekday: toWeekday }, effectiveDate)`, `dayPosition: position`.
5. `await updateRound(store, actor, roundId, input, now, { rebuildFrom: effectiveDate })`. Its own locks are the same set taken again (allowed; they are held already).
6. `store.routeMove.update` to `APPLIED` (`appliedAt: now`, `appliedById: actor.id`), audit `route.move.applied` with `{ roundId, toTeamId, toWeekday }`.

- [ ] **Step 7: Export** `talkToClient`, `recordAgreed`, `recordDeclined`, `applyMove` from the barrel.

- [ ] **Step 8: Run all the Task 5 and 6 DB tests, typecheck, lint.**

```bash
cd packages/core && node scripts/test-db.mjs src/routes/moves.db.test.ts src/routes/moves-steps.db.test.ts src/jobs/rounds-rebuild-from.db.test.ts
cd ../.. && npm.cmd run typecheck -w @ace/core && npm.cmd run lint -w @ace/core
```
Expected: pass.

- [ ] **Step 9: Commit.**

```bash
git add packages/core/src/jobs/rounds.ts packages/core/src/jobs/rounds-rebuild-from.db.test.ts packages/core/src/routes/moves.ts packages/core/src/routes/moves-steps.db.test.ts packages/core/src/routes/test-helpers.ts packages/core/src/routes/index.ts
git commit -m "feat(routes): move status steps and applying a move (7c)"
```

---

## Task 7: Anonymise and export coverage

**Files:**
- Modify: `packages/core/src/jobs/anonymise.ts`
- Modify: `packages/core/src/customers/privacy.ts` or wherever the data export is assembled (find with Grep for `jobExportFor`)
- Test: `packages/core/src/routes/moves-privacy.db.test.ts`

**Interfaces:**
- Consumes: the `RouteMove` model.
- Produces: `scrubJobsForAnonymise` also clears moves; the customer data export includes the customer's moves.

- [ ] **Step 1: Write the failing DB test** `moves-privacy.db.test.ts`: create a customer with a property and round and moves in `TO_DISCUSS` (with a note), `SUGGESTED`, `AGREED` and `DECLINED` (reason as note) and `APPLIED`. Run `anonymiseCustomer` as an owner (as `customers/privacy.db.test.ts` does). After: every move of those rounds has `note: null`; the `SUGGESTED`, `TO_DISCUSS` and `AGREED` ones are `OUT_OF_DATE`; `DECLINED` and `APPLIED` keep their status; running anonymise again changes nothing; a second customer's moves are untouched. Then the export: `exportCustomerData` (use the real name) for a customer lists their moves with status, from and to weekday and team ids, saved minutes, effective date and the note (before anonymise only), and the privacy-coverage test (Task 1) still passes.

- [ ] **Step 2: Run to see it fail.**

- [ ] **Step 3: Implement.** Add `"routeMove"` to `JobAnonymiseStore`'s `Pick<Db, ...>`. In `scrubJobsForAnonymise`, after the rounds are ended and before it returns, add:

```ts
await store.routeMove.updateMany({
  where: { round: ofProperties, status: { in: ["SUGGESTED", "TO_DISCUSS", "AGREED"] } },
  data: { status: "OUT_OF_DATE" },
});
await store.routeMove.updateMany({
  where: { round: ofProperties, note: { not: null } },
  data: { note: null },
});
```
Update the function's doc comment to list the move scrub. Add `routeMoves` to the customer export next to `jobExportFor` (select `status, fromWeekday, toWeekday, fromTeamId, toTeamId, savedMinutes, effectiveDate, note, createdAt`), keeping the export's existing shape conventions. Update every caller's store type that must now carry `routeMove` (the compiler will list them).

- [ ] **Step 4: Run the tests, typecheck, lint.**

```bash
cd packages/core && node scripts/test-db.mjs src/routes/moves-privacy.db.test.ts src/customers/privacy.db.test.ts
cd ../.. && npm.cmd run typecheck && npm.cmd run lint
```
Expected: pass (use the real privacy DB test file names; run every DB test file that mentions `scrubJobsForAnonymise`).

- [ ] **Step 5: Commit.**

```bash
git add packages/core/src/jobs/anonymise.ts packages/core/src/customers packages/core/src/routes/moves-privacy.db.test.ts
git commit -m "feat(routes): clear and export route moves with the customer (7c)"
```
(Stage only the files you changed, by explicit path.)

---

## Task 8: The Moves screen

**Files:**
- Modify: `apps/admin/src/lib/route-notice.ts`
- Create: `apps/admin/src/app/(staff)/jobs/routes/moves/page.tsx`, `actions.ts`, `move-card.tsx`
- Modify: `apps/admin/src/app/(staff)/jobs/routes/page.tsx`
- Test: `apps/admin/src/lib/route-notice.test.ts` (extend the existing test for new codes)

**Interfaces:**
- Consumes: `findImprovements`, `listMoves`, `talkToClient`, `recordAgreed`, `recordDeclined`, `applyMove`, `MoveRow`, `ROUTE_MESSAGES`, `todaySA`, `addDays`, `VISIT_HORIZON_DAYS`; the customer contacts reader used by the customer page (find with Grep in `apps/admin/src/app/(staff)/customers` for the contacts read; it is role-checked in core).
- Produces: the page `/jobs/routes/moves`.

Read `node_modules/next/dist/docs/` for server actions and `redirect` first (per `apps/admin/AGENTS.md`), and `jobs/routes/day/{page.tsx,actions.ts}` as the pattern.

- [ ] **Step 1: Notice codes.** In `route-notice.ts` add to `ROUTE_ERROR_NOTICES` (same shape as the existing entries) and to the `routeNoticeCode` switch: `move-out-of-date` (`moveOutOfDate`), `move-not-found`, `move-wrong-step`, `move-bad-date`, `move-note-needed`, `move-limit-none`, with `ok: false` texts equal to the `ROUTE_MESSAGES` strings. Add the success codes in the page's own `NOTICES` map (not shared): `found` ("N suggestions found."), `none` ("No improvements found. The routes are already well arranged."), `talking`, `agreed`, `applied`, `declined`, each plain and without em dashes. Extend the existing unit test to assert each new code maps from its message.

- [ ] **Step 2: Actions** `actions.ts` (`"use server"`), pattern of `day/actions.ts`: `toActor(await requireStaff(MANAGEMENT))`, `inTx(...)`, `redirect(...)` with a fixed notice code (`/jobs/routes/moves?notice=<code>`; for `found` add `&n=<count>` as digits only). Actions: `findImprovementsAction()`, `talkAction(formData)` (`moveId`, `note`), `agreedAction(formData)` (`moveId`, `date`), `declinedAction(formData)` (`moveId`, `reason`, `addLimit` checkbox), `applyAction(formData)` (`moveId`). Validate `moveId` as a uuid (`z.uuid()`), strings trimmed and capped (note and reason 1000 characters). A step that returns `{ ok: false, reason: "out-of-date" }` redirects with `move-out-of-date`. A thrown `DomainError` goes through `routeNoticeCode(error)`; `ForbiddenError` and unexpected errors are rethrown (the framework handles them), never shown raw. `findImprovementsAction` with a `problem` redirects with `no-base` or a new `no-teams` code ("Add a team first.").

- [ ] **Step 3: Page** `page.tsx`: `requireStaff(MANAGEMENT)`, `maxDuration = 120` (finding improvements simulates many days). Layout:
  - Heading "Route moves" and a "Back to routes" link; a short sentence: "Find improvements looks for rounds that would save driving or balance the teams by moving to another day or team. Nothing changes until you apply a move, and clients are never contacted by the system."
  - A form with one `PendingButton` "Find improvements" ("Looking...") posting `findImprovementsAction`. After a run the notice shows the count; when `capped`, add the line "The search stopped early on a large set of rounds." (pass `capped=1` in the redirect).
  - Sections by status: "Suggestions" (`SUGGESTED`), "To discuss" (`TO_DISCUSS`), "Agreed" (`AGREED`), then a closed `<details>` "History" holding `APPLIED`, `DECLINED`, `OUT_OF_DATE` (limit to the newest 50).
  - Empty state per section in plain words.
- [ ] **Step 4: Card** `move-card.tsx` (a server component rendering one `MoveRow`): property label and customer name; "From Monday, Team A to Tuesday, Team B"; "Saves about N driving minutes a week" (rounded, "adds" when negative) and "Score improves by N"; a small table of each team's weekly hours and gardens before and after (`minutes / 60` to one decimal, gardens to one decimal; fortnightly counts half); the note when present. Buttons by status:
  - `SUGGESTED`: "I'll talk to the client" (with an optional note field) and "Client said no" (reason, optional "Also stop suggesting this weekday for the property" checkbox shown only when the weekday changes).
  - `TO_DISCUSS`: the customer's contacts (name, role, phone) for staff; "Client agreed" with a date field (`min` today, `max` today + 28 days, default the next occurrence of the new weekday on or after today) and an optional note; "Client said no" as above.
  - `AGREED`: "Apply now" (PendingButton "Applying...") and the agreed date text; "Client said no".
  - `OUT_OF_DATE`: "This changed after the suggestion. Find improvements again."
  Dates through `formatShortDay`/`formatFullDay` from `../../ui`. All buttons at least 40px high (use the shared classes `primaryLinkClass`, `secondaryButtonClass`, `smallButtonClass`). No em dashes.
- [ ] **Step 5: Link** from `routes/page.tsx` next to the existing "Plan a day" link: "Route moves".
- [ ] **Step 6: Check.**

```bash
npm.cmd run typecheck -w @ace/admin
npm.cmd run lint -w @ace/admin
npm.cmd run test -w @ace/admin
```
Expected: pass. (The controller does the real-browser check afterwards; do not run `next build` here.)

- [ ] **Step 7: Commit.**

```bash
git add apps/admin/src/lib/route-notice.ts apps/admin/src/lib/route-notice.test.ts "apps/admin/src/app/(staff)/jobs/routes/moves" "apps/admin/src/app/(staff)/jobs/routes/page.tsx"
git commit -m "feat(admin): Route moves screen (7c)"
```

---

## Task 9: Documentation

**Files:**
- Modify: `docs/ARCHITECTURE.md`

- [ ] **Step 1:** Add a "Module 7c: Route moves" section in the style of the 7a and 7b sections: the standing-week model and its weights; the score and constants (point to `moves-score.ts`); the hard rules; the six statuses and who can do what; apply goes through `updateRound` with `rebuildFrom`; the lock order; privacy (note cleared, open moves go out of date, no portal grant, no client messages ever); the audit action names; the `route_moves` table; and a "Known limits" list: baseline is today's stored order (no reordering), insertion-only scoring of the two affected days, long-cycle rounds are balance-only, positions of other rounds are not renumbered, weekly rounds take their new position from week 0 of the model, the 28-day agreed-date limit, the 60,000-simulation budget, travel times must be fresh and complete for a property to take part.
- [ ] **Step 2:** `npm.cmd run lint` (prettier covers docs) and commit:

```bash
git add docs/ARCHITECTURE.md
git commit -m "docs: Module 7c route moves"
```

---

## Controller steps (not for implementers)

- After Task 1 is implemented and before Task 4: show the owner `migration.sql`, ask for approval, apply to dev with `npm.cmd run db:deploy -w @ace/core`, run `node scripts/test-db.mjs src/routes/moves-protection.db.test.ts`.
- After Task 9: full checks (typecheck, lint, unit tests, `npm run build` with no dev server running); the 7c DB test files plus the route and job DB test files; a real-browser check with the fake maps provider (made-up data, owner signs in, remove the made-up data and `MAPS_PROVIDER` afterwards); final whole-branch review; ask before any push or PR.
- Go-live reminders: apply `20261208150000_portal_business_contact`, `20261211120000_route_places`, `20261212120000_route_day_plan` and `20261214120000_route_moves` to the live database before deploying; Google Maps key and billing; the privacy-notice line that addresses go to Google.
