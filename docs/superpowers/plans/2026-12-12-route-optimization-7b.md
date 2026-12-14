# Route Optimization 7b (Day plan) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plan a day for the one bakkie and every team: the "All teams" and "Bakkie stays" ticks on rounds, a pure day planner (simulate a day, then search for a better order of stops), a Plan page that shows today's order beside the suggested one and applies it, and a team phone that follows the order and shows the next stop and how to get there.

**Architecture:** A pure planner (`routes/plan.ts` simulates a day with one bakkie and N teams; `routes/plan-search.ts` improves an order and numbers a day; `routes/plan-text.ts` turns a plan into words and a Maps link). A loader (`routes/plan-load.ts`) turns database rows into planner input. `planDay` and `applyDayOrder` (`routes/plan-day.ts`) are the role-checked, audited entry points; applying re-plans under the same locks as `reorderVisit` and refuses a day that changed. The week board, the team's day list and the visit gate learn about joint visits. No Google call is made anywhere in 7b.

**Tech Stack:** TypeScript, Prisma 7 (Supabase Postgres), zod 4, vitest, Next.js 16 (read `node_modules/next/dist/docs/` before writing Next code, per `apps/admin/AGENTS.md`), React 19, Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-11-route-optimization-design.md` (section "7b: Day plan" and "Cross-cutting"). Stage 7a is merged (PR #11); its code is in `packages/core/src/routes/`. Background notes on the existing code: `.superpowers/plan-notes/7b-code-facts.md` (git-ignored scratch; read it if present, the plan below quotes what matters).

## Global Constraints

- Windows machine: run npm as `npm.cmd` (or use Git Bash). Never run `next build` while a dev server runs.
- Stage files by explicit path. Never stage or change the owner's `.prettierrc.json` or `.gitattributes`.
- Every commit message ends with the line `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- No new packages. 7b makes no Google call (the Maps tour link is a plain URL).
- **Migrations are never applied by an implementer.** Task 1 writes the migration file and the schema change only. The controller shows the SQL to the owner and applies it to the shared development database only on the owner's yes. Until then implementers run unit tests only (`npm.cmd run test -w @ace/core -- <path>`); database tests (`*.db.test.ts`) are written in their tasks but run later by the controller (`npm.cmd run test:db -w @ace/core -- <path>`).
- Test data is made up only (names start `ZZ E2E`, emails `@example.com`, phones `082 000 0000`, dates in 2099 for database tests).
- Plain-language UI copy. No em dashes in UI or PDF copy. Times say "about". Fixed words come from constants, never from raw errors.
- Every core function that reads or writes route or job data checks the role first (`assertRole(actor, MANAGEMENT)` from `../customers/access`) except the internal helpers named "no role check" below. Audit every write through `logJobEvent` (`jobs/store.ts`).
- `routes/plan.ts`, `routes/plan-search.ts` and `routes/plan-text.ts` are pure: they import only `./labels` (and each other). They must not import `node:*`, Prisma or any database module.
- Lock order for anything that writes visits or rounds (documented in `jobs/store.ts`): customer locks, `lockProperties`, team rows (`lockTeams`), rounds by id, visits by id (`lockVisits`). Read, lock, read again, then write.
- Owner and manager only for every Routes page and action. Crew and handed-over phones reach only the day screens.
- The `ace_portal` role gets nothing new: new columns and tables grant it nothing and `quotes/portal-role.db.test.ts` (`EXPECTED_PORTAL_GRANTS`) must still pass with no edit.
- Time units inside the planner are whole seconds after midnight (South Africa local day). `dayStartMinute * 60` is the day start.

## Rulings made in this plan (the controller reports these to the owner)

1. **No saved plan table.** The spec says the phone shows the next stop "without a saved plan"; we derive the guidance live by simulating the day's current order. Cost if wrong: a table can be added later.
2. **Position numbers for joint visits.** A joint visit has one `position`, but each team lists it among its own stops. `numberDay` (Task 3) gives every joint stop one number and numbers each team's own stops around it, so all teams sort the same way. The same numbers are written to the rounds' `dayPosition` (always at most 50).
3. **Own stops never cross a joint stop** in the search; only stops between two joint stops (or the day's ends) are reordered.
4. **Infeasible plans rank below feasible ones.** The search compares (number of infeasible stops, finish time, bakkie driving, team waiting), smaller is better, and only accepts a strictly better order.
5. **The ordering gate binds crew and handed-over phones, not owner or manager** (the office must be able to correct records out of order).
6. **A joint stop involves every active (not archived) team.** A team with no stops of its own still joins it.
7. **Working-day length is a warning**, not infeasibility. Allowed weekdays are not checked in 7b (stage 7c uses them).
8. **After completing a job or recording Not done, the phone goes to the day list**, which shows the "Next stop" card at the top.
9. **Apply order writes positions only** (visits and the rounds' `dayPosition`, directly, not through `updateRound`, which would delete and rebuild the visits). Other days of the same rounds keep their old positions until planned again.

## File Structure

| File | Responsibility |
| --- | --- |
| `packages/core/prisma/schema.prisma`, `migrations/20261212120000_route_day_plan/migration.sql` | `rounds.allTeams`, `rounds.bakkieStays` |
| `packages/core/src/jobs/schemas.ts`, `rounds.ts` | Round input, list and update know the two ticks |
| `packages/core/src/routes/plan.ts` (new, pure) | Types and `simulateDay` |
| `packages/core/src/routes/plan-search.ts` (new, pure) | `improveDay`, `numberDay`, `planSizeProblem` |
| `packages/core/src/routes/plan-text.ts` (new, pure) | Clock text, timeline lines, step guidance, tour link, window text |
| `packages/core/src/routes/plan-load.ts` (new) | `readPlanDay`: database rows to planner input |
| `packages/core/src/routes/plan-day.ts` (new) | `planDay`, `applyDayOrder` |
| `packages/core/src/routes/guide.ts` (new) | `stepGuidance` for the phone |
| `packages/core/src/routes/on-site.ts` | Extract `readLearnedOnSite` (no role check) |
| `packages/core/src/jobs/sequence.ts` (new) | `JOINT_VISIT`, `isTeamActor`, `earlierStopUnfinished` |
| `packages/core/src/jobs/visits.ts`, `work.ts`, `store.ts` | Joint cards on the board, joint and gate in the day list, the gate in `arrive` and `markNotDone` |
| `apps/admin/src/app/(staff)/jobs/...` | Round form ticks, board joint cards, the Plan page and its actions |
| `apps/admin/src/app/day/...` | Locked stops, joint stops, the Next stop card |
| `docs/ARCHITECTURE.md` | Module 7b section |

---

### Task 1: The two ticks on a round (schema, migration, form)

**Files:**
- Modify: `packages/core/prisma/schema.prisma` (model `Round`, after `dayPosition`)
- Create: `packages/core/prisma/migrations/20261212120000_route_day_plan/migration.sql`
- Modify: `packages/core/src/jobs/schemas.ts` (`roundSchema`, `roundInputFromForm`)
- Modify: `packages/core/src/jobs/rounds.ts` (`RoundListItem`, `listRounds`, `findRound`, `updateRound`)
- Modify: `packages/core/src/customers/privacy-coverage.test.ts` (the `ROUND` map)
- Modify: `apps/admin/src/app/(staff)/jobs/properties/[propertyId]/round-form.tsx` and the page that lists the rounds (`page.tsx` in the same folder), and `apps/admin/src/app/(staff)/jobs/actions.ts` only if the round action builds its values by name
- Test: `packages/core/src/jobs/schemas.test.ts` (add; create if missing), `packages/core/src/jobs/rounds.db.test.ts` (add), `packages/core/src/routes/day-plan-protection.db.test.ts` (create)

**Interfaces:**
- Consumes: existing `roundSchema(today)`, `roundInputFromForm(values, today, storedStart?)`, `updateRound`, `changedFields` (`customers/store.ts`).
- Produces: `RoundInput` gains `allTeams?: boolean` and `bakkieStays?: boolean` (optional so existing callers still compile; `roundInputFromForm` always sets both). `RoundListItem` gains `allTeams: boolean; bakkieStays: boolean`. Prisma `Round.allTeams` and `Round.bakkieStays` (`Boolean`, default false).

- [ ] **Step 1: Change the Prisma schema.** In `model Round`, after the `dayPosition` field add (keep the file's alignment style):

```prisma
  /// Every active team works this round's visit together. The visit belongs to the round's own (lead) team.
  allTeams    Boolean        @default(false)
  /// The bakkie stays on site for the whole visit.
  bakkieStays Boolean        @default(false)
```

- [ ] **Step 2: Write the migration file** `packages/core/prisma/migrations/20261212120000_route_day_plan/migration.sql` exactly:

```sql
-- Route day plan (stage 7b): two ticks on a round.
-- allTeams: every active team works the round's visit together (one visit, under the round's own team).
-- bakkieStays: the bakkie stays on site for the whole visit.
-- Both default to off, so every existing round behaves as before.
-- The portal login (ace_portal) has no access to the rounds table at all, so these columns grant it nothing.

-- AlterTable
ALTER TABLE "rounds" ADD COLUMN "allTeams" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "bakkieStays" BOOLEAN NOT NULL DEFAULT false;
```

Then run `npm.cmd run db:generate -w @ace/core` (generates the client; this does NOT touch the database). Confirm the migration matches the schema with `npx prisma migrate diff --from-migrations packages/core/prisma/migrations --to-schema packages/core/prisma/schema.prisma --shadow-database-url <not available>`: if no shadow database is available, skip this check and instead state in your report that the SQL was written by hand. **Do not run `migrate deploy`, `migrate dev` or `db push`.**

- [ ] **Step 3: Write the failing schema tests.** In `packages/core/src/jobs/schemas.test.ts` add (create the file with the usual `import { describe, expect, it } from "vitest";` and `import { roundInputFromForm } from "./schemas";` if it does not exist; if it exists, add to it):

```ts
describe("roundInputFromForm: the two ticks", () => {
  const values = {
    name: "Weekly cut",
    teamId: "6f1d1d3c-3c52-4b8d-9d3f-6b1d1d3c3c52",
    frequency: "WEEKLY",
    startDate: "2099-01-05",
    dayPosition: "1",
    items: "Mow the lawn",
  };

  it("is off when the boxes are not sent", () => {
    const parsed = roundInputFromForm(values, "2099-01-01");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input.allTeams).toBe(false);
      expect(parsed.input.bakkieStays).toBe(false);
    }
  });

  it("is on when the boxes say on", () => {
    const parsed = roundInputFromForm({ ...values, allTeams: "on", bakkieStays: "on" }, "2099-01-01");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input.allTeams).toBe(true);
      expect(parsed.input.bakkieStays).toBe(true);
    }
  });
});
```

- [ ] **Step 4: Run it and see it fail.** Run: `npm.cmd run test -w @ace/core -- src/jobs/schemas.test.ts`. Expected: the two new tests FAIL (`allTeams` is `undefined`).

- [ ] **Step 5: Change `roundSchema` and `roundInputFromForm`** in `packages/core/src/jobs/schemas.ts`. In the object returned by `roundSchema` add after `dayPosition`:

```ts
    allTeams: z.boolean().optional(),
    bakkieStays: z.boolean().optional(),
```

and in `roundInputFromForm` add to the object passed to `checkForm(roundSchema(today), { ... })`, after `dayPosition`:

```ts
    allTeams: read(values, "allTeams") === "on",
    bakkieStays: read(values, "bakkieStays") === "on",
```

Update the JSDoc above it to say the boxes are `name`, `teamId`, `frequency`, `startDate`, `dayPosition`, `allTeams`, `bakkieStays` (a tick sends "on") and `items`.

- [ ] **Step 6: Run the schema tests.** Run: `npm.cmd run test -w @ace/core -- src/jobs/schemas.test.ts`. Expected: PASS.

- [ ] **Step 7: Teach `rounds.ts` the two fields.**
  - `RoundListItem`: add `allTeams: boolean;` and `bakkieStays: boolean;` after `dayPosition`.
  - `listRounds`: add `allTeams: true, bakkieStays: true,` to the `select`, and `allTeams: round.allTeams, bakkieStays: round.bakkieStays,` to the returned object.
  - `findRound`: add `allTeams: true, bakkieStays: true,` to the `select`.
  - `updateRound`: inside `check`, after `const data = checkedEdit(...)` and `await findOpenTeam(...)`, replace the `changedFields(...)` call and the return with:

```ts
    // A form always sends both ticks; a caller that leaves them out keeps what the round has.
    const wanted = {
      ...data,
      allTeams: data.allTeams ?? round.allTeams,
      bakkieStays: data.bakkieStays ?? round.bakkieStays,
    };
    const changed = changedFields(
      {
        name: round.name,
        teamId: round.teamId,
        frequency: round.frequency,
        startDate: toDateString(round.startDate),
        dayPosition: round.dayPosition,
        allTeams: round.allTeams,
        bakkieStays: round.bakkieStays,
        items: round.items.map((item) => item.description).join("\n"),
      },
      { ...wanted, items: wanted.items.join("\n") },
    );
    return { round, changed, data: wanted };
```

  If `changedFields` (in `customers/store.ts`) only accepts strings and numbers, widen its type to accept booleans too (compare with `!==`).
  - Replace the rebuild condition `if (changed.some((field) => field !== "name"))` with:

```ts
  // A change of name or of the two ticks leaves the visits as they are.
  const TICKS_ONLY = new Set(["name", "allTeams", "bakkieStays"]);
  if (changed.some((field) => !TICKS_ONLY.has(field))) {
```

  (declare `TICKS_ONLY` once at module level instead of inside the function), and update the JSDoc: "a change of name or of the two ticks alone leaves the visits as they are".
  - `createRound` needs no change (`...fields` already carries the two optional booleans to `store.round.create`).

- [ ] **Step 8: Privacy coverage.** In `packages/core/src/customers/privacy-coverage.test.ts`, in the `ROUND` map add:

```ts
  allTeams: "kept: yes or no setting about the work, not about the customer",
  bakkieStays: "kept: yes or no setting about the work, not about the customer",
```

- [ ] **Step 9: Write the database tests (the controller runs them later).** Add to `packages/core/src/jobs/rounds.db.test.ts` (copy the set-up pattern of the existing tests in that file: `makeTeam`, `makeJobProperty`, `makeMonthlyAgreement`, a fixed `NOW`):

```ts
  it("saves the two ticks, and changing only the ticks leaves the visits alone", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const { customerId, propertyId } = await makeJobProperty(tx);
      await makeMonthlyAgreement(tx, { customerId, propertyId });
      const input = {
        name: "ZZ E2E joint",
        teamId,
        frequency: "WEEKLY" as const,
        startDate: "2099-06-15",
        dayPosition: 1,
        items: ["Mow"],
        allTeams: true,
        bakkieStays: false,
      };
      const { id } = await createRound(tx, manager, propertyId, input, NOW);
      const created = await tx.round.findUniqueOrThrow({ where: { id } });
      expect(created.allTeams).toBe(true);
      expect(created.bakkieStays).toBe(false);

      const before = await tx.visit.findMany({ where: { propertyId }, select: { id: true } });
      expect(before.length).toBeGreaterThan(0);
      await updateRound(tx, manager, id, { ...input, bakkieStays: true }, NOW);
      const after = await tx.visit.findMany({ where: { propertyId }, select: { id: true } });
      expect(after.map((v) => v.id).sort()).toEqual(before.map((v) => v.id).sort());
      const edited = await tx.round.findUniqueOrThrow({ where: { id } });
      expect(edited.bakkieStays).toBe(true);
    });
  });
```

(Adjust names `manager`, `NOW`, imports to what the file already uses.) Create `packages/core/src/routes/day-plan-protection.db.test.ts` modelled on `routes/db-protection.db.test.ts`: it checks that `anon`, `authenticated` and `ace_portal` have no privilege on the columns `rounds.allTeams` and `rounds.bakkieStays` (copy the helper that tests column privileges from `routes/db-protection.db.test.ts`; the property columns test there is the pattern), and that both columns are `NOT NULL` with default `false` (`information_schema.columns`).

- [ ] **Step 10: The admin form.** In `round-form.tsx` add two tick boxes after the day-position field, in the same style as the form's other checkboxes (the form already has scope ticks; copy their markup):
  - `name="allTeams"`, label **"All teams work here together"**, hint "One visit, recorded by this round's team. Every other team sees it in their day."
  - `name="bakkieStays"`, label **"The bakkie stays on site"**, hint "The bakkie waits here until the visit is finished."
  Pre-check them from the round being edited (`defaultChecked={round?.allTeams}` / `bakkieStays`). In the round card list on the property's rounds page, show a small badge "All teams" and/or "Bakkie stays" when set. If the round server action reads form fields one by one into a `values` object, add the two names there so they reach `roundInputFromForm`.

- [ ] **Step 11: Check.** Run `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test -w @ace/core -- src/jobs src/customers/privacy-coverage.test.ts` and `npx prettier --check --end-of-line auto <the files you changed>`. Expected: all pass (database tests are skipped).

- [ ] **Step 12: Commit.**

```bash
git add packages/core/prisma/schema.prisma packages/core/prisma/migrations/20261212120000_route_day_plan packages/core/src/jobs/schemas.ts packages/core/src/jobs/schemas.test.ts packages/core/src/jobs/rounds.ts packages/core/src/jobs/rounds.db.test.ts packages/core/src/customers/privacy-coverage.test.ts packages/core/src/routes/day-plan-protection.db.test.ts "apps/admin/src/app/(staff)/jobs/properties/[propertyId]"
git commit -m "Route day plan: All teams and Bakkie stays ticks on a round

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

(Add any other file you changed to the `git add` list, by explicit path.)

---

### Task 2: The day simulation (`routes/plan.ts`)

**Files:**
- Create: `packages/core/src/routes/plan.ts`
- Test: `packages/core/src/routes/plan.test.ts`

**Interfaces:**
- Consumes: `BASE_NODE` from `./labels` (the string `"base"`).
- Produces (exact names; later tasks import these):

```ts
export const NO_ROUTE_SECONDS: number;               // 86_400
export type PlanStop = {
  id: string;                    // the visit id
  propertyId: string;            // a place node
  onSiteMinutes: number;
  windowStartMinute: number | null;
  windowEndMinute: number | null;
  joint: boolean;
  bakkieStays: boolean;
};
export type PlanInput = {
  dayStartMinute: number;
  dayLengthMinutes: number;
  stops: ReadonlyMap<string, PlanStop>;
  driveSeconds: (from: string, to: string) => number | null;   // null = no route; from/to are "base" or a propertyId
  walkSeconds: (from: string, to: string) => number | null;    // null = not walkable; both are property ids
};
export type TeamOrder = { teamId: string; stopIds: readonly string[] };   // joint stops appear in every team's list
export type PlanLegKind = "DROP" | "COLLECT" | "WALK" | "RETURN";
export type PlanLeg = {
  kind: PlanLegKind;
  teamIds: string[];
  stopId: string | null;   // DROP: stop reached. WALK: stop reached. COLLECT: stop the teams are collected from. RETURN: null.
  fromNode: string; toNode: string;
  departSec: number; arriveSec: number;   // COLLECT: arriveSec is the moment the teams get in
  driveSeconds: number;                   // bakkie driving in this leg (0 for WALK)
};
export type PlanVisit = { stopId: string; teamIds: string[]; arriveSec: number; startSec: number; endSec: number };
export type InfeasibleReason = "after-window" | "no-route" | "stuck";
export type Infeasible = { stopId: string; reason: InfeasibleReason };
export type DayPlan = {
  orders: TeamOrder[]; legs: PlanLeg[]; visits: PlanVisit[];
  finishSec: number;        // the bakkie back at the base
  driveSeconds: number;     // total bakkie driving
  waitSeconds: number;      // total team waiting
  infeasible: Infeasible[];
  overDay: boolean;         // finished later than dayStart + dayLengthMinutes
};
export function simulateDay(input: PlanInput, orders: readonly TeamOrder[]): DayPlan;
```

**Simulation rules (the tests below pin them down).**
1. Teams with an empty list are not in play. All teams in play start at the base, in the bakkie, at the day start. The bakkie is free at the day start.
2. A team finishes a stop at `doneAt`. If its next stop is reachable on foot (`walkSeconds(here, next)` not null) it walks and works there at once (a WALK leg), without the bakkie; it may chain several walks. Same place counts as 0 walk seconds. Otherwise it is WAITING for the bakkie at its place (also when it has no stop left: it needs the ride home).
3. Whenever the bakkie is free it picks the candidate with the earliest moment: DROP (aboard teams with the same next stop go together; moment = bakkie free time + drive) or COLLECT (a WAITING team: moment = max(free + drive, the team's `readyAt`); every WAITING team at that place that is ready by then gets in too). Ties: a drop beats a collect, then the lower team index.
4. A drop at a stop with `bakkieStays` (not joint) is considered only when no other drop is possible; after such a drop the bakkie cannot leave before that visit ends.
5. A joint stop starts when every team that has it in its list has arrived, ends after its `onSiteMinutes`, and the bakkie cannot move before it ends. Then every team continues by rule 2.
6. A team arriving before the stop's window start waits (counted in `waitSeconds`); a stop finishing after its window end is reported infeasible (`after-window`). A drive with no time (`driveSeconds` null) uses `NO_ROUTE_SECONDS` and is reported `no-route`. If nothing can move yet teams remain, the day is `stuck`.
7. When every team is aboard with nothing left, the bakkie drives to the base (a RETURN leg); `finishSec` is that arrival. With no team in play `finishSec` is the day start and there are no legs.
8. `waitSeconds` counts: waiting for a window to open, waiting at a joint stop for the other teams, and a finished team waiting for the bakkie (pick-up moment minus `readyAt`).

- [ ] **Step 1: Write the failing tests** `packages/core/src/routes/plan.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { simulateDay, type PlanInput, type PlanStop } from "./plan";

const DAY_START = 450 * 60; // 07:30 = 27000 seconds

const stop = (id: string, over: Partial<PlanStop> = {}): PlanStop => ({
  id,
  propertyId: id,
  onSiteMinutes: 60,
  windowStartMinute: null,
  windowEndMinute: null,
  joint: false,
  bakkieStays: false,
  ...over,
});

/** Symmetric drive times by pair. A pair that is not listed has no route. */
function edges(list: Array<[string, string, number]>) {
  const known = new Map<string, number>();
  for (const [a, b, seconds] of list) {
    known.set(`${a}>${b}`, seconds);
    known.set(`${b}>${a}`, seconds);
  }
  return (from: string, to: string): number | null => known.get(`${from}>${to}`) ?? null;
}

function world(
  stops: PlanStop[],
  drive: PlanInput["driveSeconds"],
  walk: PlanInput["walkSeconds"] = () => null,
): PlanInput {
  return {
    dayStartMinute: 450,
    dayLengthMinutes: 480,
    stops: new Map(stops.map((s) => [s.id, s])),
    driveSeconds: drive,
    walkSeconds: walk,
  };
}

describe("simulateDay", () => {
  it("has nothing to do on an empty day", () => {
    const plan = simulateDay(world([], edges([])), [{ teamId: "T1", stopIds: [] }]);
    expect(plan.legs).toEqual([]);
    expect(plan.finishSec).toBe(DAY_START);
    expect(plan.driveSeconds).toBe(0);
  });

  it("drops one team, waits for the job, collects it and goes home", () => {
    // base to A 600 s. Drop 27600, job 27600 to 31200, collect 31200, home 31800.
    const plan = simulateDay(world([stop("A")], edges([["base", "A", 600]])), [
      { teamId: "T1", stopIds: ["A"] },
    ]);
    expect(plan.legs.map((l) => l.kind)).toEqual(["DROP", "COLLECT", "RETURN"]);
    expect(plan.visits).toEqual([{ stopId: "A", teamIds: ["T1"], arriveSec: 27600, startSec: 27600, endSec: 31200 }]);
    expect(plan.finishSec).toBe(31800);
    expect(plan.driveSeconds).toBe(1200);
    expect(plan.waitSeconds).toBe(0);
    expect(plan.infeasible).toEqual([]);
    expect(plan.overDay).toBe(false);
  });

  it("drives a team from one stop to the next when they are not walkable", () => {
    // base-A 600, A-B 300, B-base 900. Finish 36000, driving 600 + 300 + 900.
    const drive = edges([["base", "A", 600], ["A", "B", 300], ["base", "B", 900]]);
    const plan = simulateDay(world([stop("A"), stop("B")], drive), [{ teamId: "T1", stopIds: ["A", "B"] }]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:A",
      "COLLECT:A",
      "DROP:B",
      "COLLECT:B",
      "RETURN:null",
    ]);
    expect(plan.finishSec).toBe(36000);
    expect(plan.driveSeconds).toBe(1800);
  });

  it("walks to the next stop when the pair is walkable, and the bakkie waits ahead", () => {
    // Walk A to B 480 s: arrives B 31680, job to 35280. The bakkie drives A to B (300 s) and waits.
    const drive = edges([["base", "A", 600], ["A", "B", 300], ["base", "B", 900]]);
    const walk = (a: string, b: string) => ((a === "A" && b === "B") || (a === "B" && b === "A") ? 480 : null);
    const plan = simulateDay(world([stop("A"), stop("B")], drive, walk), [{ teamId: "T1", stopIds: ["A", "B"] }]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:A",
      "WALK:B",
      "COLLECT:B",
      "RETURN:null",
    ]);
    const walkLeg = plan.legs[1]!;
    expect(walkLeg.departSec).toBe(31200);
    expect(walkLeg.arriveSec).toBe(31680);
    expect(plan.finishSec).toBe(36180);
    expect(plan.driveSeconds).toBe(600 + 300 + 900);
    expect(plan.waitSeconds).toBe(0);
  });

  it("makes a team wait for a window to open and counts the waiting", () => {
    // Window opens 09:00 = 32400. Arrives 27600, waits 4800, works to 36000, home 36600.
    const plan = simulateDay(
      world([stop("A", { windowStartMinute: 540 })], edges([["base", "A", 600]])),
      [{ teamId: "T1", stopIds: ["A"] }],
    );
    expect(plan.visits[0]).toMatchObject({ arriveSec: 27600, startSec: 32400, endSec: 36000 });
    expect(plan.waitSeconds).toBe(4800);
    expect(plan.finishSec).toBe(36600);
    expect(plan.infeasible).toEqual([]);
  });

  it("reports a job that would finish after its window ends", () => {
    // Window ends 08:00 = 28800 but the job ends 31200.
    const plan = simulateDay(
      world([stop("A", { windowEndMinute: 480 })], edges([["base", "A", 600]])),
      [{ teamId: "T1", stopIds: ["A"] }],
    );
    expect(plan.infeasible).toEqual([{ stopId: "A", reason: "after-window" }]);
  });

  it("reports a drive with no route", () => {
    const plan = simulateDay(world([stop("A")], edges([])), [{ teamId: "T1", stopIds: ["A"] }]);
    expect(plan.infeasible.some((i) => i.stopId === "A" && i.reason === "no-route")).toBe(true);
  });

  it("shares one bakkie between two teams", () => {
    // base-A 600, base-B 900, A-B 300. Drop T1 at A (27600), drop T2 at B (27900 + ...), collect both, home.
    // Drop T1 27600; then drop T2 arrives 27900 (before A's job ends 31200); T2 works 27900 to 31500.
    // Collect T1 at A (moment 31200), then T2 at B (31500); home 31500 + 900 = 32400.
    const drive = edges([["base", "A", 600], ["base", "B", 900], ["A", "B", 300]]);
    const plan = simulateDay(world([stop("A"), stop("B")], drive), [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["B"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}:${l.teamIds.join("+")}`)).toEqual([
      "DROP:A:T1",
      "DROP:B:T2",
      "COLLECT:A:T1",
      "COLLECT:B:T2",
      "RETURN:null:T1+T2",
    ]);
    expect(plan.finishSec).toBe(32400);
    expect(plan.driveSeconds).toBe(2400);
    expect(plan.waitSeconds).toBe(0);
  });

  it("drops the stop that keeps the bakkie on site last, and holds the bakkie there", () => {
    // base-A 600, base-B 600, A-B 300. A keeps the bakkie. B is dropped first (27600).
    // A is dropped 27900 and the bakkie cannot leave before 31500. T1 collected 31500.
    // T2 (ready 31200) is collected 31800 (waited 600). Home 31800 + 600 = 32400.
    const drive = edges([["base", "A", 600], ["base", "B", 600], ["A", "B", 300]]);
    const plan = simulateDay(world([stop("A", { bakkieStays: true }), stop("B")], drive), [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["B"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}`)).toEqual([
      "DROP:B",
      "DROP:A",
      "COLLECT:A",
      "COLLECT:B",
      "RETURN:null",
    ]);
    expect(plan.legs[2]!.departSec).toBe(31500);
    expect(plan.waitSeconds).toBe(600);
    expect(plan.finishSec).toBe(32400);
    expect(plan.driveSeconds).toBe(1800);
  });

  it("runs a joint stop once every team is there, nothing else moving meanwhile", () => {
    const drive = edges([["base", "J", 600]]);
    const plan = simulateDay(world([stop("J", { joint: true })], drive), [
      { teamId: "T1", stopIds: ["J"] },
      { teamId: "T2", stopIds: ["J"] },
    ]);
    expect(plan.legs.map((l) => `${l.kind}:${l.stopId}:${l.teamIds.join("+")}`)).toEqual([
      "DROP:J:T1+T2",
      "COLLECT:J:T1+T2",
      "RETURN:null:T1+T2",
    ]);
    expect(plan.visits).toEqual([{ stopId: "J", teamIds: ["T1", "T2"], arriveSec: 27600, startSec: 27600, endSec: 31200 }]);
    expect(plan.finishSec).toBe(31800);
    expect(plan.driveSeconds).toBe(1200);
    expect(plan.waitSeconds).toBe(0);
  });

  it("makes the team that arrives first wait at a joint stop", () => {
    // T1 [J], T2 [B, J]. base-J 600, base-B 300, B-J 400. B takes 30 minutes.
    // T2 works B 27300 to 29100. T1 dropped at J 27700 and waits. T2 collected 29100, at J 29500.
    // The joint stop runs 29500 to 33100. T1 waited 1800 s. Home 33100 + 600 = 33700. Driving 2100.
    const drive = edges([["base", "J", 600], ["base", "B", 300], ["B", "J", 400]]);
    const plan = simulateDay(
      world([stop("J", { joint: true }), stop("B", { onSiteMinutes: 30 })], drive),
      [
        { teamId: "T1", stopIds: ["J"] },
        { teamId: "T2", stopIds: ["B", "J"] },
      ],
    );
    expect(plan.visits.find((v) => v.stopId === "J")).toMatchObject({ arriveSec: 29500, startSec: 29500, endSec: 33100 });
    expect(plan.waitSeconds).toBe(1800);
    expect(plan.finishSec).toBe(33700);
    expect(plan.driveSeconds).toBe(2100);
  });

  it("is deterministic", () => {
    const drive = edges([["base", "A", 600], ["base", "B", 900], ["A", "B", 300]]);
    const orders = [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["B"] },
    ];
    const input = world([stop("A"), stop("B")], drive);
    expect(simulateDay(input, orders)).toEqual(simulateDay(input, orders));
  });

  it("flags a working day that runs longer than the day length", () => {
    const input = { ...world([stop("A", { onSiteMinutes: 600 })], edges([["base", "A", 600]])), dayLengthMinutes: 480 };
    expect(simulateDay(input, [{ teamId: "T1", stopIds: ["A"] }]).overDay).toBe(true);
  });
});
```

- [ ] **Step 2: Run and see it fail.** `npm.cmd run test -w @ace/core -- src/routes/plan.test.ts`. Expected: FAIL, module `./plan` not found.

- [ ] **Step 3: Write `packages/core/src/routes/plan.ts`** exactly:

```ts
// The day planner's simulation. Pure: no database, no clock, no randomness (the same input always gives the same
// plan). One bakkie carries every team; see the rules in the 7b plan and the spec.
import { BASE_NODE } from "./labels";

/** Seconds used for a drive that has no route, so the plan looks bad and is also reported. */
export const NO_ROUTE_SECONDS = 86_400;

export type PlanStop = {
  /** The visit id. */
  id: string;
  /** The place (a property id). */
  propertyId: string;
  onSiteMinutes: number;
  windowStartMinute: number | null;
  windowEndMinute: number | null;
  /** Every team works it together. */
  joint: boolean;
  /** The bakkie stays on site for the whole visit. */
  bakkieStays: boolean;
};

export type PlanInput = {
  dayStartMinute: number;
  dayLengthMinutes: number;
  stops: ReadonlyMap<string, PlanStop>;
  /** Seconds by bakkie between "base" or a property id and another, or null when there is no route. */
  driveSeconds: (from: string, to: string) => number | null;
  /** Seconds on foot between two property ids when the pair counts as walkable, else null. */
  walkSeconds: (from: string, to: string) => number | null;
};

/** One team's stops in order. A joint stop appears in the list of every team that works it. */
export type TeamOrder = { teamId: string; stopIds: readonly string[] };

export type PlanLegKind = "DROP" | "COLLECT" | "WALK" | "RETURN";

export type PlanLeg = {
  kind: PlanLegKind;
  teamIds: string[];
  /** DROP and WALK: the stop reached. COLLECT: the stop the teams are collected from. RETURN: null. */
  stopId: string | null;
  fromNode: string;
  toNode: string;
  departSec: number;
  /** For COLLECT this is the moment the teams get in. */
  arriveSec: number;
  /** Bakkie driving in this leg; 0 for a walk. */
  driveSeconds: number;
};

export type PlanVisit = {
  stopId: string;
  teamIds: string[];
  arriveSec: number;
  startSec: number;
  endSec: number;
};

export type InfeasibleReason = "after-window" | "no-route" | "stuck";
export type Infeasible = { stopId: string; reason: InfeasibleReason };

export type DayPlan = {
  orders: TeamOrder[];
  legs: PlanLeg[];
  visits: PlanVisit[];
  /** The bakkie back at the base, seconds after midnight. */
  finishSec: number;
  /** Total bakkie driving, seconds. */
  driveSeconds: number;
  /** Total team waiting, seconds. */
  waitSeconds: number;
  infeasible: Infeasible[];
  /** Finished later than the day start plus the working day length. */
  overDay: boolean;
};

type Team = {
  id: string;
  list: readonly string[];
  /** Index of the next stop in `list`. */
  next: number;
  mode: "ABOARD" | "WAITING" | "AT_JOINT";
  /** Where a WAITING or AT_JOINT team stands. */
  node: string;
  /** The stop it stands at (WAITING and AT_JOINT only). */
  stopId: string | null;
  /** WAITING: when it finished and needs the bakkie. AT_JOINT: when it arrived. */
  readyAt: number;
};

type Candidate = {
  kind: "DROP" | "COLLECT";
  /** The moment the action completes: arrival at the stop, or the teams getting in. */
  atSec: number;
  driveSeconds: number;
  node: string;
  stopId: string;
  teams: Team[];
  /** A drop that keeps the bakkie on site (not joint). */
  stays: boolean;
  rank: number;
};

/** Simulates one day for the given order of every team's stops. */
export function simulateDay(input: PlanInput, orders: readonly TeamOrder[]): DayPlan {
  const dayStart = input.dayStartMinute * 60;
  const legs: PlanLeg[] = [];
  const visits: PlanVisit[] = [];
  const infeasible: Infeasible[] = [];
  const flagged = new Set<string>();
  let driveTotal = 0;
  let waitTotal = 0;

  const flag = (stopId: string, reason: InfeasibleReason): void => {
    const key = `${stopId}:${reason}`;
    if (flagged.has(key)) return;
    flagged.add(key);
    infeasible.push({ stopId, reason });
  };

  const stopOf = (id: string): PlanStop => {
    const found = input.stops.get(id);
    if (!found) throw new Error(`Unknown stop ${id}`);
    return found;
  };

  const drive = (from: string, to: string, stopId: string): number => {
    if (from === to) return 0;
    const seconds = input.driveSeconds(from, to);
    if (seconds === null) {
      flag(stopId, "no-route");
      return NO_ROUTE_SECONDS;
    }
    return seconds;
  };

  const teams: Team[] = orders
    .filter((order) => order.stopIds.length > 0)
    .map((order) => ({
      id: order.teamId,
      list: order.stopIds,
      next: 0,
      mode: "ABOARD" as const,
      node: BASE_NODE,
      stopId: null,
      readyAt: dayStart,
    }));
  const bakkie: { node: string; stopId: string | null; free: number } = {
    node: BASE_NODE,
    stopId: null,
    free: dayStart,
  };

  /** A team works a stop that is not joint; returns when it is finished. */
  const work = (team: Team, stop: PlanStop, arrive: number): number => {
    const opens = stop.windowStartMinute === null ? 0 : stop.windowStartMinute * 60;
    const start = Math.max(arrive, opens);
    waitTotal += start - arrive;
    const end = start + stop.onSiteMinutes * 60;
    if (stop.windowEndMinute !== null && end > stop.windowEndMinute * 60) flag(stop.id, "after-window");
    visits.push({ stopId: stop.id, teamIds: [team.id], arriveSec: arrive, startSec: start, endSec: end });
    return end;
  };

  /**
   * A team has finished a job (or arrived) at `node` at `doneAt`: it walks on while its next stops are walkable,
   * and otherwise waits for the bakkie. A walk that reaches a joint stop leaves the team at it.
   */
  const runFrom = (team: Team, node: string, stopId: string, doneAt: number): void => {
    let at = node;
    let atStop = stopId;
    let done = doneAt;
    for (;;) {
      if (team.next >= team.list.length) break;
      const stop = stopOf(team.list[team.next]!);
      const walk = at === stop.propertyId ? 0 : input.walkSeconds(at, stop.propertyId);
      if (walk === null) break;
      if (walk > 0) {
        legs.push({
          kind: "WALK",
          teamIds: [team.id],
          stopId: stop.id,
          fromNode: at,
          toNode: stop.propertyId,
          departSec: done,
          arriveSec: done + walk,
          driveSeconds: 0,
        });
      }
      const arrive = done + walk;
      if (stop.joint) {
        team.mode = "AT_JOINT";
        team.node = stop.propertyId;
        team.stopId = stop.id;
        team.readyAt = arrive;
        return;
      }
      done = work(team, stop, arrive);
      team.next += 1;
      at = stop.propertyId;
      atStop = stop.id;
    }
    team.mode = "WAITING";
    team.node = at;
    team.stopId = atStop;
    team.readyAt = done;
  };

  const runJoint = (stopId: string, participants: Team[]): void => {
    const stop = stopOf(stopId);
    const arrived = Math.max(...participants.map((t) => t.readyAt));
    const opens = stop.windowStartMinute === null ? 0 : stop.windowStartMinute * 60;
    const start = Math.max(arrived, opens);
    for (const team of participants) waitTotal += start - team.readyAt;
    const end = start + stop.onSiteMinutes * 60;
    if (stop.windowEndMinute !== null && end > stop.windowEndMinute * 60) flag(stop.id, "after-window");
    visits.push({ stopId, teamIds: participants.map((t) => t.id), arriveSec: arrived, startSec: start, endSec: end });
    // Nothing else moves while the joint stop is on.
    bakkie.free = Math.max(bakkie.free, end);
    for (const team of participants) {
      team.next += 1;
      runFrom(team, stop.propertyId, stop.id, end);
    }
  };

  const settleJoints = (): void => {
    let progressed = true;
    while (progressed) {
      progressed = false;
      const heading = new Set(teams.filter((t) => t.mode === "AT_JOINT").map((t) => t.list[t.next]!));
      for (const stopId of heading) {
        const participants = teams.filter((t) => t.list.includes(stopId));
        const ready = participants.every((t) => t.mode === "AT_JOINT" && t.list[t.next] === stopId);
        if (!ready) continue;
        runJoint(stopId, participants);
        progressed = true;
        break;
      }
    }
  };

  const candidates = (): Candidate[] => {
    const list: Candidate[] = [];
    const drops = new Map<string, Team[]>();
    for (const team of teams) {
      if (team.mode !== "ABOARD" || team.next >= team.list.length) continue;
      const id = team.list[team.next]!;
      drops.set(id, [...(drops.get(id) ?? []), team]);
    }
    for (const [stopId, group] of drops) {
      const stop = stopOf(stopId);
      const seconds = drive(bakkie.node, stop.propertyId, stopId);
      list.push({
        kind: "DROP",
        atSec: bakkie.free + seconds,
        driveSeconds: seconds,
        node: stop.propertyId,
        stopId,
        teams: group,
        stays: stop.bakkieStays && !stop.joint,
        rank: teams.indexOf(group[0]!),
      });
    }
    const waiting = new Map<string, Team[]>();
    for (const team of teams) {
      if (team.mode === "WAITING") waiting.set(team.node, [...(waiting.get(team.node) ?? []), team]);
    }
    for (const [node, group] of waiting) {
      const first = group.reduce((a, b) => (b.readyAt < a.readyAt ? b : a));
      const seconds = drive(bakkie.node, node, first.stopId!);
      const pickup = Math.max(bakkie.free + seconds, first.readyAt);
      list.push({
        kind: "COLLECT",
        atSec: pickup,
        driveSeconds: seconds,
        node,
        stopId: first.stopId!,
        teams: group.filter((t) => t.readyAt <= pickup),
        stays: false,
        rank: teams.indexOf(first),
      });
    }
    return list;
  };

  const choose = (list: Candidate[]): Candidate | null => {
    const freeDrops = list.some((c) => c.kind === "DROP" && !c.stays);
    const pool = freeDrops ? list.filter((c) => !(c.kind === "DROP" && c.stays)) : list;
    const kindRank = (c: Candidate) => (c.kind === "DROP" ? 0 : 1);
    const sorted = [...pool].sort((a, b) => a.atSec - b.atSec || kindRank(a) - kindRank(b) || a.rank - b.rank);
    return sorted[0] ?? null;
  };

  const apply = (pick: Candidate): void => {
    if (pick.kind === "DROP") {
      legs.push({
        kind: "DROP",
        teamIds: pick.teams.map((t) => t.id),
        stopId: pick.stopId,
        fromNode: bakkie.node,
        toNode: pick.node,
        departSec: bakkie.free,
        arriveSec: pick.atSec,
        driveSeconds: pick.driveSeconds,
      });
      driveTotal += pick.driveSeconds;
      bakkie.node = pick.node;
      bakkie.stopId = pick.stopId;
      bakkie.free = pick.atSec;
      const stop = stopOf(pick.stopId);
      let stayUntil = pick.atSec;
      for (const team of pick.teams) {
        if (stop.joint) {
          team.mode = "AT_JOINT";
          team.node = pick.node;
          team.stopId = pick.stopId;
          team.readyAt = pick.atSec;
        } else {
          const end = work(team, stop, pick.atSec);
          stayUntil = Math.max(stayUntil, end);
          team.next += 1;
          runFrom(team, pick.node, pick.stopId, end);
        }
      }
      if (stop.bakkieStays && !stop.joint) bakkie.free = Math.max(bakkie.free, stayUntil);
      return;
    }
    legs.push({
      kind: "COLLECT",
      teamIds: pick.teams.map((t) => t.id),
      stopId: pick.stopId,
      fromNode: bakkie.node,
      toNode: pick.node,
      departSec: bakkie.free,
      arriveSec: pick.atSec,
      driveSeconds: pick.driveSeconds,
    });
    driveTotal += pick.driveSeconds;
    bakkie.node = pick.node;
    bakkie.stopId = pick.stopId;
    bakkie.free = pick.atSec;
    for (const team of pick.teams) {
      waitTotal += pick.atSec - team.readyAt;
      team.mode = "ABOARD";
    }
  };

  let stuck = false;
  for (let guard = 0; ; guard += 1) {
    settleJoints();
    const open = teams.some((t) => t.mode !== "ABOARD" || t.next < t.list.length);
    if (!open) break;
    const pick = guard > 5_000 ? null : choose(candidates());
    if (!pick) {
      const blocked = teams.find((t) => t.mode !== "ABOARD" || t.next < t.list.length)!;
      flag(blocked.list[Math.min(blocked.next, blocked.list.length - 1)]!, "stuck");
      stuck = true;
      break;
    }
    apply(pick);
  }

  let finish = bakkie.free;
  if (!stuck && teams.length > 0) {
    const home = drive(bakkie.node, BASE_NODE, bakkie.stopId ?? teams[0]!.list[0]!);
    legs.push({
      kind: "RETURN",
      teamIds: teams.map((t) => t.id),
      stopId: null,
      fromNode: bakkie.node,
      toNode: BASE_NODE,
      departSec: bakkie.free,
      arriveSec: bakkie.free + home,
      driveSeconds: home,
    });
    driveTotal += home;
    finish = bakkie.free + home;
  }

  return {
    orders: orders.map((order) => ({ teamId: order.teamId, stopIds: [...order.stopIds] })),
    legs,
    visits,
    finishSec: finish,
    driveSeconds: driveTotal,
    waitSeconds: waitTotal,
    infeasible,
    overDay: finish - dayStart > input.dayLengthMinutes * 60,
  };
}
```

- [ ] **Step 4: Run the tests.** `npm.cmd run test -w @ace/core -- src/routes/plan.test.ts`. Expected: all PASS. If a test fails, re-derive the expected numbers by hand from the rules and the arithmetic in the test's comment before changing either side; a wrong number in a test comment is fixed in the test, a wrong rule is fixed in the code.

- [ ] **Step 5: Check.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npx prettier --check --end-of-line auto packages/core/src/routes/plan.ts packages/core/src/routes/plan.test.ts`.

- [ ] **Step 6: Commit.**

```bash
git add packages/core/src/routes/plan.ts packages/core/src/routes/plan.test.ts
git commit -m "Route day plan: simulate a day for the bakkie and the teams

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Better order, numbering and size limits (`routes/plan-search.ts`)

**Files:**
- Create: `packages/core/src/routes/plan-search.ts`
- Test: `packages/core/src/routes/plan-search.test.ts`

**Interfaces:**
- Consumes: `simulateDay`, `DayPlan`, `PlanInput`, `TeamOrder` from `./plan`.
- Produces:

```ts
export const MAX_PLAN_TEAMS = 6;
export const MAX_PLAN_STOPS_PER_TEAM = 20;
export const MAX_EVALUATIONS = 20_000;
export const MAX_ROUNDS = 200;
export type PlanSizeProblem = "too-many-teams" | "too-many-stops";
export function planSizeProblem(orders: readonly TeamOrder[]): PlanSizeProblem | null;
export type Suggestion = {
  current: DayPlan;
  suggested: DayPlan;      // the same object as `current` when nothing is strictly better
  improved: boolean;
  evaluations: number;
  capped: boolean;         // stopped by MAX_EVALUATIONS
};
export function improveDay(input: PlanInput, orders: readonly TeamOrder[]): Suggestion;
export function numberDay(orders: readonly TeamOrder[], isJoint: (stopId: string) => boolean): Map<string, number>;
```

Rules: neighbours of an order are, per team, moving one own (non-joint) stop to another place in the list and swapping two non-adjacent own stops, never across a joint stop. Each round evaluates every neighbour of the best order so far and accepts the best strictly better one (key = [infeasible count, finish, bakkie driving, team waiting], smaller is better, ties keep the earliest neighbour in generation order). It stops when a round finds nothing, after `MAX_ROUNDS` rounds or `MAX_EVALUATIONS` simulations. `numberDay` gives each joint stop one number and numbers each team's own stops around it: segment 0 is the stops before the first joint stop, and so on; a joint stop's number is the previous joint number (0 for the first) plus the largest own-stop count of any team in that segment plus 1; own stops number from the previous joint number plus 1 within the segment.

- [ ] **Step 1: Write the failing tests** `plan-search.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type { PlanInput, PlanStop } from "./plan";
import { improveDay, numberDay, planSizeProblem } from "./plan-search";

const stop = (id: string, over: Partial<PlanStop> = {}): PlanStop => ({
  id,
  propertyId: id,
  onSiteMinutes: 60,
  windowStartMinute: null,
  windowEndMinute: null,
  joint: false,
  bakkieStays: false,
  ...over,
});

/** Places on a straight road: the base is at 0 and a place at `km` minutes away is `km * 60` seconds from it. */
function road(places: Record<string, number>, stops: PlanStop[]): PlanInput {
  const at = (node: string) => (node === "base" ? 0 : places[node]!);
  return {
    dayStartMinute: 450,
    dayLengthMinutes: 480,
    stops: new Map(stops.map((s) => [s.id, s])),
    driveSeconds: (from, to) => Math.abs(at(from) - at(to)) * 60,
    walkSeconds: () => null,
  };
}

describe("improveDay", () => {
  it("finds a shorter tour for one team and never makes the day worse", () => {
    // P is 30 minutes out, Q 10, R 20. P, Q, R drives 80 minutes; going outwards drives 60.
    const input = road({ P: 30, Q: 10, R: 20 }, [stop("P"), stop("Q"), stop("R")]);
    const result = improveDay(input, [{ teamId: "T1", stopIds: ["P", "Q", "R"] }]);
    expect(result.improved).toBe(true);
    expect(result.current.driveSeconds).toBe(80 * 60);
    expect(result.suggested.driveSeconds).toBe(60 * 60);
    expect(result.suggested.finishSec).toBeLessThan(result.current.finishSec);
  });

  it("keeps a good order exactly as it is", () => {
    const input = road({ P: 30, Q: 10, R: 20 }, [stop("P"), stop("Q"), stop("R")]);
    const result = improveDay(input, [{ teamId: "T1", stopIds: ["Q", "R", "P"] }]);
    expect(result.improved).toBe(false);
    expect(result.suggested).toBe(result.current);
    expect(result.suggested.orders).toEqual([{ teamId: "T1", stopIds: ["Q", "R", "P"] }]);
  });

  it("is the same every time", () => {
    const input = road({ P: 30, Q: 10, R: 20 }, [stop("P"), stop("Q"), stop("R")]);
    const orders = [{ teamId: "T1", stopIds: ["P", "Q", "R"] }];
    expect(improveDay(input, orders).suggested.orders).toEqual(improveDay(input, orders).suggested.orders);
  });

  it("never moves a stop across a joint stop", () => {
    const input = road({ P: 30, Q: 10, J: 20 }, [stop("P"), stop("Q"), stop("J", { joint: true })]);
    const result = improveDay(input, [
      { teamId: "T1", stopIds: ["P", "Q", "J"] },
      { teamId: "T2", stopIds: ["J"] },
    ]);
    const lists = result.suggested.orders;
    expect(lists[0]!.stopIds.at(-1)).toBe("J");
    expect(lists[1]!.stopIds).toEqual(["J"]);
  });

  it("prefers a day that can be done inside its windows", () => {
    // Q must be finished by 09:30 (570), so it has to come first.
    const input = road({ P: 10, Q: 10 }, [stop("P"), stop("Q", { windowEndMinute: 570 })]);
    const result = improveDay(input, [{ teamId: "T1", stopIds: ["P", "Q"] }]);
    expect(result.current.infeasible.length).toBe(1);
    expect(result.suggested.infeasible).toEqual([]);
    expect(result.suggested.orders[0]!.stopIds).toEqual(["Q", "P"]);
  });
});

describe("planSizeProblem", () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
  it("allows 6 teams of 20 stops", () => {
    const orders = Array.from({ length: 6 }, (_, i) => ({ teamId: `T${i}`, stopIds: list(20) }));
    expect(planSizeProblem(orders)).toBeNull();
  });
  it("refuses a seventh team", () => {
    const orders = Array.from({ length: 7 }, (_, i) => ({ teamId: `T${i}`, stopIds: list(1) }));
    expect(planSizeProblem(orders)).toBe("too-many-teams");
  });
  it("refuses more than 20 stops for a team", () => {
    expect(planSizeProblem([{ teamId: "T1", stopIds: list(21) }])).toBe("too-many-stops");
  });
  it("does not count a team with no stops", () => {
    const orders = [
      ...Array.from({ length: 6 }, (_, i) => ({ teamId: `T${i}`, stopIds: list(1) })),
      { teamId: "idle", stopIds: [] },
    ];
    expect(planSizeProblem(orders)).toBeNull();
  });
});

describe("numberDay", () => {
  const joint = (id: string) => id === "J" || id === "K";
  it("numbers each team from 1 when there is no joint stop", () => {
    const numbers = numberDay(
      [
        { teamId: "T1", stopIds: ["a", "b"] },
        { teamId: "T2", stopIds: ["c"] },
      ],
      joint,
    );
    expect([...numbers]).toEqual([["a", 1], ["b", 2], ["c", 1]]);
  });

  it("gives a joint stop one number and numbers the own stops around it", () => {
    // T1 has 1 stop before J, T2 has 2. J is 0 + 2 + 1 = 3. After J: T1 b = 4, T2 e = 4.
    const numbers = numberDay(
      [
        { teamId: "T1", stopIds: ["a", "J", "b"] },
        { teamId: "T2", stopIds: ["c", "d", "J", "e"] },
      ],
      joint,
    );
    expect(Object.fromEntries(numbers)).toEqual({ a: 1, J: 3, b: 4, c: 1, d: 2, e: 4 });
  });

  it("handles two joint stops", () => {
    // Segment 0: T1 has 0, T2 has 1 -> J = 2. Segment 1: T1 has 1, T2 has 0 -> K = 2 + 1 + 1 = 4.
    const numbers = numberDay(
      [
        { teamId: "T1", stopIds: ["J", "a", "K"] },
        { teamId: "T2", stopIds: ["b", "J", "K"] },
      ],
      joint,
    );
    expect(Object.fromEntries(numbers)).toEqual({ J: 2, a: 3, K: 4, b: 1 });
  });
});
```

- [ ] **Step 2: Run and see it fail.** `npm.cmd run test -w @ace/core -- src/routes/plan-search.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Write `plan-search.ts`:**

```ts
// Looking for a better order, numbering a day, and the size limits. Pure and deterministic.
import { simulateDay, type DayPlan, type PlanInput, type TeamOrder } from "./plan";

export const MAX_PLAN_TEAMS = 6;
export const MAX_PLAN_STOPS_PER_TEAM = 20;
export const MAX_EVALUATIONS = 20_000;
export const MAX_ROUNDS = 200;

export type PlanSizeProblem = "too-many-teams" | "too-many-stops";

/** A day is planned for at most 6 teams and 20 stops per team; a team with no stops does not count. */
export function planSizeProblem(orders: readonly TeamOrder[]): PlanSizeProblem | null {
  const inPlay = orders.filter((order) => order.stopIds.length > 0);
  if (inPlay.length > MAX_PLAN_TEAMS) return "too-many-teams";
  if (inPlay.some((order) => order.stopIds.length > MAX_PLAN_STOPS_PER_TEAM)) return "too-many-stops";
  return null;
}

export type Suggestion = {
  current: DayPlan;
  /** The same object as `current` when nothing is strictly better. */
  suggested: DayPlan;
  improved: boolean;
  evaluations: number;
  /** Stopped because the evaluation cap was reached. */
  capped: boolean;
};

type Key = [number, number, number, number];
const keyOf = (plan: DayPlan): Key => [plan.infeasible.length, plan.finishSec, plan.driveSeconds, plan.waitSeconds];
const better = (a: Key, b: Key): boolean => {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]! < b[i]!) return true;
    if (a[i]! > b[i]!) return false;
  }
  return false;
};

function withList(orders: readonly TeamOrder[], index: number, stopIds: string[]): TeamOrder[] {
  return orders.map((order, i) => (i === index ? { teamId: order.teamId, stopIds } : order));
}

/** Every order one move or one swap of own stops away, never across a joint stop. */
function* neighbours(orders: readonly TeamOrder[], isJoint: (id: string) => boolean): Generator<TeamOrder[]> {
  for (let t = 0; t < orders.length; t += 1) {
    const list = orders[t]!.stopIds;
    const free = (lo: number, hi: number) => !list.slice(lo, hi + 1).some(isJoint);
    for (let i = 0; i < list.length; i += 1) {
      if (isJoint(list[i]!)) continue;
      for (let j = 0; j < list.length; j += 1) {
        if (i === j || !free(Math.min(i, j), Math.max(i, j))) continue;
        const moved = [...list];
        const [item] = moved.splice(i, 1);
        moved.splice(j, 0, item!);
        yield withList(orders, t, moved);
      }
    }
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 2; j < list.length; j += 1) {
        if (!free(i, j)) continue;
        const swapped = [...list];
        [swapped[i], swapped[j]] = [swapped[j]!, swapped[i]!];
        yield withList(orders, t, swapped);
      }
    }
  }
}

/**
 * The current order's plan and the best order found by moving and swapping stops within each team. The
 * suggestion is never worse than the current order and equals it when nothing is strictly better.
 */
export function improveDay(input: PlanInput, orders: readonly TeamOrder[]): Suggestion {
  const isJoint = (id: string) => input.stops.get(id)?.joint === true;
  const current = simulateDay(input, orders);
  let best = current;
  let bestOrders: readonly TeamOrder[] = orders;
  let evaluations = 0;
  let capped = false;
  for (let round = 0; round < MAX_ROUNDS && !capped; round += 1) {
    let roundBest: { plan: DayPlan; orders: TeamOrder[] } | null = null;
    for (const candidate of neighbours(bestOrders, isJoint)) {
      if (evaluations >= MAX_EVALUATIONS) {
        capped = true;
        break;
      }
      evaluations += 1;
      const plan = simulateDay(input, candidate);
      if (better(keyOf(plan), keyOf(roundBest ? roundBest.plan : best))) roundBest = { plan, orders: candidate };
    }
    if (!roundBest) break;
    best = roundBest.plan;
    bestOrders = roundBest.orders;
  }
  return { current, suggested: best, improved: best !== current, evaluations, capped };
}

/**
 * The position number for every stop of a day, so all teams sort the day the same way. A joint stop gets one
 * number; each team's own stops are numbered around it (see the 7b plan, ruling 2). A day with no joint stop
 * numbers every team from 1.
 */
export function numberDay(
  orders: readonly TeamOrder[],
  isJoint: (stopId: string) => boolean,
): Map<string, number> {
  const jointOrder: string[] = [];
  for (const order of orders) {
    for (const id of order.stopIds) if (isJoint(id) && !jointOrder.includes(id)) jointOrder.push(id);
  }
  // Own stops of each team, by segment (segment k is after the k-th joint stop).
  const segments = orders.map((order) => {
    const bySegment: string[][] = Array.from({ length: jointOrder.length + 1 }, () => []);
    let segment = 0;
    for (const id of order.stopIds) {
      if (isJoint(id)) segment = jointOrder.indexOf(id) + 1;
      else bySegment[segment]!.push(id);
    }
    return bySegment;
  });
  const numbers = new Map<string, number>();
  let start = 0;
  for (let s = 0; s <= jointOrder.length; s += 1) {
    const widest = Math.max(0, ...segments.map((bySegment) => bySegment[s]!.length));
    for (const bySegment of segments) {
      bySegment[s]!.forEach((id, index) => numbers.set(id, start + index + 1));
    }
    if (s < jointOrder.length) {
      start = start + widest + 1;
      numbers.set(jointOrder[s]!, start);
    }
  }
  return numbers;
}
```

- [ ] **Step 4: Run the tests.** `npm.cmd run test -w @ace/core -- src/routes/plan-search.test.ts`. Expected: PASS. (`numberDay` test 3 check: jointOrder = [J, K] from T1's list. T1 segments: s0 [], s1 [a], s2 []. T2: s0 [b], s1 [], s2 []. s=0: widest 1 → b = 1; J = 0 + 1 + 1 = 2; s=1: start 2, a = 3; widest 1 → K = 2 + 1 + 1 = 4.)

- [ ] **Step 5: Check and commit.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npx prettier --check --end-of-line auto packages/core/src/routes/plan-search.ts packages/core/src/routes/plan-search.test.ts`.

```bash
git add packages/core/src/routes/plan-search.ts packages/core/src/routes/plan-search.test.ts
git commit -m "Route day plan: search for a better order and number a day

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Words and links (`routes/plan-text.ts`)

**Files:**
- Create: `packages/core/src/routes/plan-text.ts`
- Test: `packages/core/src/routes/plan-text.test.ts`

**Interfaces:**
- Consumes: `DayPlan`, `PlanLeg`, `PlanVisit` from `./plan`; `minutesToTime` from `./labels`.
- Produces:

```ts
export function clockOf(seconds: number): string;                     // 27600 -> "07:40"
export function windowText(start: number | null, end: number | null): string | null;   // "Between 08:00 and 12:00"
export type PlanLabels = { stop: (stopId: string) => string; team: (teamId: string) => string };
export type TimelineLine = { atSec: number; text: string };
export function timelineLines(plan: DayPlan, labels: PlanLabels, dayStartMinute: number): TimelineLine[];
export type StepGuide = { kind: "WALK"; minutes: number } | { kind: "BAKKIE"; atSec: number };
export function guideFor(plan: DayPlan, teamId: string, previousStopId: string, nextStopId: string): StepGuide | null;
export function guidanceText(guide: StepGuide): string;
export function bakkieStopIds(plan: DayPlan): string[];               // stops the bakkie visits, in order, DROP and COLLECT legs, consecutive repeats removed
export const MAPS_TOUR_MAX_WAYPOINTS = 9;
export function tourLink(baseAddress: string, addresses: readonly string[]): { url: string; shown: number; total: number };
```

- [ ] **Step 1: Write the failing tests** `plan-text.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { simulateDay, type PlanInput, type PlanStop } from "./plan";
import {
  bakkieStopIds,
  clockOf,
  guidanceText,
  guideFor,
  timelineLines,
  tourLink,
  windowText,
} from "./plan-text";

const stop = (id: string, over: Partial<PlanStop> = {}): PlanStop => ({
  id,
  propertyId: id,
  onSiteMinutes: 60,
  windowStartMinute: null,
  windowEndMinute: null,
  joint: false,
  bakkieStays: false,
  ...over,
});
const drive = (pairs: Record<string, number>) => (from: string, to: string) =>
  pairs[`${from}>${to}`] ?? pairs[`${to}>${from}`] ?? null;
const input = (stops: PlanStop[], pairs: Record<string, number>, walk: PlanInput["walkSeconds"] = () => null): PlanInput => ({
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  stops: new Map(stops.map((s) => [s.id, s])),
  driveSeconds: drive(pairs),
  walkSeconds: walk,
});
const labels = {
  stop: (id: string) => ({ A: "Smith", B: "Jones" })[id] ?? id,
  team: (id: string) => ({ T1: "Team 1", T2: "Team 2" })[id] ?? id,
};

describe("clockOf and windowText", () => {
  it("writes a clock time", () => {
    expect(clockOf(27600)).toBe("07:40");
  });
  it("writes a window in words", () => {
    expect(windowText(480, 720)).toBe("Between 08:00 and 12:00");
    expect(windowText(480, null)).toBe("Not before 08:00");
    expect(windowText(null, 720)).toBe("Finished by 12:00");
    expect(windowText(null, null)).toBeNull();
  });
});

describe("timelineLines", () => {
  it("tells the day in order", () => {
    const plan = simulateDay(input([stop("A")], { "base>A": 600 }), [{ teamId: "T1", stopIds: ["A"] }]);
    expect(timelineLines(plan, labels, 450).map((l) => l.text)).toEqual([
      "Everyone leaves the base in the bakkie.",
      "The bakkie drops Team 1 at Smith.",
      "Team 1 works at Smith until 08:40.",
      "The bakkie collects Team 1 from Smith.",
      "The bakkie is back at the base.",
    ]);
  });

  it("mentions a walk and a wait for a window", () => {
    const plan = simulateDay(
      input(
        [stop("A"), stop("B", { windowStartMinute: 600 })],
        { "base>A": 600, "A>B": 300, "base>B": 900 },
        (a, b) => ((a === "A" && b === "B") || (a === "B" && b === "A") ? 480 : null),
      ),
      [{ teamId: "T1", stopIds: ["A", "B"] }],
    );
    const text = timelineLines(plan, labels, 450).map((l) => l.text);
    expect(text).toContain("Team 1 walks to Jones, about 8 min.");
    expect(text.some((t) => t.startsWith("Team 1 works at Jones until") && t.includes("waits"))).toBe(true);
  });

  it("names every team at a joint stop", () => {
    const plan = simulateDay(input([stop("A", { joint: true })], { "base>A": 600 }), [
      { teamId: "T1", stopIds: ["A"] },
      { teamId: "T2", stopIds: ["A"] },
    ]);
    const text = timelineLines(plan, labels, 450).map((l) => l.text);
    expect(text).toContain("The bakkie drops Team 1 and Team 2 at Smith.");
    expect(text).toContain("Team 1 and Team 2 work at Smith until 08:40.");
  });
});

describe("guideFor", () => {
  const drivePairs = { "base>A": 600, "A>B": 300, "base>B": 900 };

  it("says walk when the team walks to the next stop", () => {
    const plan = simulateDay(
      input([stop("A"), stop("B")], drivePairs, (a, b) => ((a === "A" && b === "B") || (a === "B" && b === "A") ? 480 : null)),
      [{ teamId: "T1", stopIds: ["A", "B"] }],
    );
    const guide = guideFor(plan, "T1", "A", "B");
    expect(guide).toEqual({ kind: "WALK", minutes: 8 });
    expect(guidanceText(guide!)).toBe("Walk, about 8 minutes");
  });

  it("says when the bakkie collects the team", () => {
    const plan = simulateDay(input([stop("A"), stop("B")], drivePairs), [{ teamId: "T1", stopIds: ["A", "B"] }]);
    const guide = guideFor(plan, "T1", "A", "B");
    expect(guide).toEqual({ kind: "BAKKIE", atSec: 31200 });
    expect(guidanceText(guide!)).toBe("The bakkie collects you from here, planned about 08:40");
  });

  it("says nothing it does not know", () => {
    const plan = simulateDay(input([stop("A")], { "base>A": 600 }), [{ teamId: "T1", stopIds: ["A"] }]);
    expect(guideFor(plan, "T1", "A", "Z")).toBeNull();
  });

  it("writes one minute in the singular", () => {
    expect(guidanceText({ kind: "WALK", minutes: 1 })).toBe("Walk, about 1 minute");
  });
});

describe("bakkieStopIds and tourLink", () => {
  it("lists the stops the bakkie goes to, in order", () => {
    const plan = simulateDay(
      input([stop("A"), stop("B")], { "base>A": 600, "base>B": 900, "A>B": 300 }),
      [{ teamId: "T1", stopIds: ["A"] }, { teamId: "T2", stopIds: ["B"] }],
    );
    expect(bakkieStopIds(plan)).toEqual(["A", "B", "A", "B"]);
  });

  it("builds a Google Maps link from addresses", () => {
    const { url, shown, total } = tourLink("1 Yard Road, Boksburg", ["2 Oak Street", "3 Elm Street"]);
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe("https://www.google.com/maps/dir/");
    expect(parsed.searchParams.get("api")).toBe("1");
    expect(parsed.searchParams.get("origin")).toBe("1 Yard Road, Boksburg");
    expect(parsed.searchParams.get("destination")).toBe("1 Yard Road, Boksburg");
    expect(parsed.searchParams.get("waypoints")).toBe("2 Oak Street|3 Elm Street");
    expect([shown, total]).toEqual([2, 2]);
  });

  it("shows at most 9 stops and says how many were left out", () => {
    const addresses = Array.from({ length: 12 }, (_, i) => `${i + 1} Road`);
    const { url, shown, total } = tourLink("Base", addresses);
    expect(new URL(url).searchParams.get("waypoints")!.split("|").length).toBe(9);
    expect([shown, total]).toEqual([9, 12]);
  });
});
```

- [ ] **Step 2: Run and see it fail.** `npm.cmd run test -w @ace/core -- src/routes/plan-text.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Write `plan-text.ts`:**

```ts
// A plan in words, and the links for it. Pure.
import { minutesToTime } from "./labels";
import type { DayPlan } from "./plan";

/** "07:40" for 27600 seconds after midnight. */
export function clockOf(seconds: number): string {
  return minutesToTime(Math.round(seconds / 60));
}

/** The time window of a property in words, or null when it has none. */
export function windowText(start: number | null, end: number | null): string | null {
  if (start !== null && end !== null) return `Between ${minutesToTime(start)} and ${minutesToTime(end)}`;
  if (start !== null) return `Not before ${minutesToTime(start)}`;
  if (end !== null) return `Finished by ${minutesToTime(end)}`;
  return null;
}

export type PlanLabels = { stop: (stopId: string) => string; team: (teamId: string) => string };
export type TimelineLine = { atSec: number; text: string };

const minutesOf = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The day as lines in time order. The caller puts `clockOf(atSec)` in front. */
export function timelineLines(plan: DayPlan, labels: PlanLabels, dayStartMinute: number): TimelineLine[] {
  const lines: Array<TimelineLine & { rank: number; seq: number }> = [];
  let seq = 0;
  const add = (atSec: number, rank: number, text: string) => lines.push({ atSec, rank, seq: seq++, text });
  const names = (ids: readonly string[]) => joinNames(ids.map((id) => labels.team(id)));

  if (plan.legs.length > 0) add(dayStartMinute * 60, -1, "Everyone leaves the base in the bakkie.");
  for (const leg of plan.legs) {
    const place = leg.stopId === null ? "" : labels.stop(leg.stopId);
    if (leg.kind === "DROP") add(leg.arriveSec, 0, `The bakkie drops ${names(leg.teamIds)} at ${place}.`);
    else if (leg.kind === "WALK") {
      add(leg.departSec, 2, `${names(leg.teamIds)} walks to ${place}, about ${minutesOf(leg.arriveSec - leg.departSec)} min.`);
    } else if (leg.kind === "COLLECT") add(leg.arriveSec, 3, `The bakkie collects ${names(leg.teamIds)} from ${place}.`);
    else add(leg.arriveSec, 4, "The bakkie is back at the base.");
  }
  for (const visit of plan.visits) {
    const wait = visit.startSec - visit.arriveSec;
    const waits = wait > 0 ? `, waits ${minutesOf(wait)} min` : "";
    const verb = visit.teamIds.length === 1 ? "works" : "work";
    add(
      visit.startSec,
      1,
      `${names(visit.teamIds)} ${verb} at ${labels.stop(visit.stopId)} until ${clockOf(visit.endSec)}${waits}.`,
    );
  }
  lines.sort((a, b) => a.atSec - b.atSec || a.rank - b.rank || a.seq - b.seq);
  return lines.map(({ atSec, text }) => ({ atSec, text }));
}

export type StepGuide = { kind: "WALK"; minutes: number } | { kind: "BAKKIE"; atSec: number };

/**
 * How a team gets from the stop it just finished to the next one: on foot, or collected by the bakkie where it
 * is. Null when the plan does not say.
 */
export function guideFor(
  plan: DayPlan,
  teamId: string,
  previousStopId: string,
  nextStopId: string,
): StepGuide | null {
  const walk = plan.legs.find((l) => l.kind === "WALK" && l.stopId === nextStopId && l.teamIds.includes(teamId));
  if (walk) return { kind: "WALK", minutes: minutesOf(walk.arriveSec - walk.departSec) };
  const collect = plan.legs.find(
    (l) => l.kind === "COLLECT" && l.stopId === previousStopId && l.teamIds.includes(teamId),
  );
  return collect ? { kind: "BAKKIE", atSec: collect.arriveSec } : null;
}

export function guidanceText(guide: StepGuide): string {
  if (guide.kind === "WALK") {
    return `Walk, about ${guide.minutes} ${guide.minutes === 1 ? "minute" : "minutes"}`;
  }
  return `The bakkie collects you from here, planned about ${clockOf(guide.atSec)}`;
}

/** The stops the bakkie goes to, in order (drops and collections), without immediate repeats. */
export function bakkieStopIds(plan: DayPlan): string[] {
  const ids: string[] = [];
  for (const leg of plan.legs) {
    if ((leg.kind === "DROP" || leg.kind === "COLLECT") && leg.stopId !== null && ids.at(-1) !== leg.stopId) {
      ids.push(leg.stopId);
    }
  }
  return ids;
}

/** Google Maps allows 9 waypoints in a link. */
export const MAPS_TOUR_MAX_WAYPOINTS = 9;

/** A plain Maps directions link for the bakkie's tour: from the base, past the stops, back to the base. */
export function tourLink(
  baseAddress: string,
  addresses: readonly string[],
): { url: string; shown: number; total: number } {
  const shownStops = addresses.slice(0, MAPS_TOUR_MAX_WAYPOINTS);
  const params = new URLSearchParams({
    api: "1",
    origin: baseAddress,
    destination: baseAddress,
    travelmode: "driving",
  });
  if (shownStops.length > 0) params.set("waypoints", shownStops.join("|"));
  return {
    url: `https://www.google.com/maps/dir/?${params.toString()}`,
    shown: shownStops.length,
    total: addresses.length,
  };
}
```

- [ ] **Step 4: Run the tests.** `npm.cmd run test -w @ace/core -- src/routes/plan-text.test.ts`. Expected: PASS. If `minutesToTime(520)` is not "08:40", read `routes/labels.ts` (`minutesToTime(450)` is "07:30") and fix the test's expectation, not the arithmetic.

- [ ] **Step 5: Check and commit.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npx prettier --check --end-of-line auto packages/core/src/routes/plan-text.ts packages/core/src/routes/plan-text.test.ts`.

```bash
git add packages/core/src/routes/plan-text.ts packages/core/src/routes/plan-text.test.ts
git commit -m "Route day plan: the plan in words and a Maps tour link

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

### Task 5: Loading a day (`routes/plan-load.ts`)

**Files:**
- Create: `packages/core/src/routes/plan-load.ts`
- Modify: `packages/core/src/routes/on-site.ts` (extract `readLearnedOnSite`)
- Modify: `packages/core/src/routes/test-helpers.ts` (add `makePlanDay`, `PLAN_DATE`, `PLAN_NOW`)
- Test: `packages/core/src/routes/plan-load.db.test.ts`

**Interfaces:**
- Consumes: Task 2's `PlanInput`, `PlanStop`, `TeamOrder`; Task 4's `windowText`; 7a's `readRouteSettings`, `readWalkOverrides`, `walkKey`, `isWalkable`, `haversineMeters`, `walkSecondsEstimate`, `displayAddress`, `UNREACHABLE_SECONDS`, `UNREACHABLE_METERS`, `BASE_NODE`.
- Produces:

```ts
export type PlanStore = Pick<Db, "team" | "visit" | "travelTime" | "walkOverride" | "routeSettings" | "$queryRaw">;
export const PLAN_STATUSES: readonly VisitStatusValue[];    // ["PLANNED"]
export const GUIDE_STATUSES: readonly VisitStatusValue[];   // ["PLANNED", "IN_PROGRESS", "COMPLETED", "MISSED"]
export type PlanStopInfo = {
  id: string; propertyId: string; label: string; customerName: string; address: string;
  leadTeamId: string; joint: boolean; position: number; windowText: string | null;
};
export type LeftOut = { visitId: string; label: string; customerName: string; reason: "no-location" | "no-travel-times" };
export type PlanDay = {
  date: string;
  closed: "past" | "started" | null;
  baseReady: boolean;
  baseAddress: string | null;
  settings: RouteSettingsValues;
  teams: { id: string; name: string }[];
  input: PlanInput;
  orders: TeamOrder[];            // one per team in `teams`, joint stops in every team's list
  stops: Map<string, PlanStopInfo>;   // by visit id, only stops in the plan
  leftOut: LeftOut[];
};
/** No role check: callers check the role (planDay) or are the team's own phone (stepGuidance). */
export async function readPlanDay(store: PlanStore, date: string, opts: { statuses: readonly VisitStatusValue[]; now?: Date }): Promise<PlanDay>;
// on-site.ts
export async function readLearnedOnSite(store: Pick<Db, "$queryRaw">): Promise<Map<string, number>>;   // no role check
```

`Db` is imported the way `routes/travel.ts` imports it (copy that import line). `VisitStatusValue` is the visit status type from `../jobs/labels` (`import type`).

- [ ] **Step 1: Extract `readLearnedOnSite`** in `routes/on-site.ts`. Move the body of `learnedOnSiteMinutes` (everything after its `assertRole`) into `export async function readLearnedOnSite(store: Pick<Db, "$queryRaw">): Promise<Map<string, number>>`, and make `learnedOnSiteMinutes(store, actor)` do `assertRole(actor, MANAGEMENT); return readLearnedOnSite(store);`. Behaviour of the existing function and its tests must not change.

- [ ] **Step 2: Add the shared test world** to `routes/test-helpers.ts` (add the imports it needs from `../jobs/test-helpers`, `../quotes/reference` and `./settings`):

```ts
export const PLAN_DATE = "2099-06-16";
/** The day before PLAN_DATE, 10:00 in South Africa. */
export const PLAN_NOW = new Date("2099-06-15T08:00:00.000Z");

/**
 * One team and three made-up properties P, Q and R on a straight road (30, 10 and 20 minutes from the base),
 * located, with fresh drive times, a base, and one planned visit each on PLAN_DATE in the given order.
 * Every other team and property in the database is set aside inside the transaction.
 */
export async function makePlanDay(
  tx: Tx,
  order: string[] = ["P", "Q", "R"],
): Promise<{ teamId: string; propertyIds: Record<string, string>; visitIds: Record<string, string> }> {
  await cleanRouteTables(tx);
  const teamId = await makeTeam(tx);
  await tx.team.updateMany({ where: { id: { not: teamId } }, data: { archivedAt: new Date() } });
  const minutes: Record<string, number> = { P: 30, Q: 10, R: 20 };
  const propertyIds: Record<string, string> = {};
  for (const name of Object.keys(minutes)) {
    const { propertyId } = await makeJobProperty(tx);
    propertyIds[name] = propertyId;
    await placeAt(tx, propertyId, -26.2 - minutes[name]! / 1000, 28.2);
  }
  await isolateProperties(tx, Object.values(propertyIds));
  await tx.routeSettings.create({
    data: {
      id: ROUTE_SETTINGS_ID,
      baseAddress: "1 Made Up Yard",
      baseLatitude: -26.2,
      baseLongitude: 28.2,
      baseLocatedAt: new Date("2099-06-01T08:00:00.000Z"),
    },
  });
  const nameOf = (node: string) => Object.keys(propertyIds).find((k) => propertyIds[k] === node);
  const at = (node: string) => (node === "base" ? 0 : minutes[nameOf(node)!]!);
  const nodes = ["base", ...Object.values(propertyIds)];
  await tx.travelTime.createMany({
    data: nodes.flatMap((from) =>
      nodes
        .filter((to) => to !== from)
        .map((to) => ({
          fromNode: from,
          toNode: to,
          mode: "DRIVE" as const,
          seconds: Math.abs(at(from) - at(to)) * 60,
          meters: 1000,
          fetchedAt: new Date("2099-06-10T08:00:00.000Z"),
        })),
    ),
  });
  const visitIds: Record<string, string> = {};
  for (const [index, name] of order.entries()) {
    visitIds[name] = await makeVisit(tx, {
      propertyId: propertyIds[name]!,
      teamId,
      date: PLAN_DATE,
      status: "PLANNED",
      position: index + 1,
    });
  }
  return { teamId, propertyIds, visitIds };
}
```

(`Tx` is the `Prisma.TransactionClient` alias already used in that file. `placeAt` locates a property at the default time 2099-06-01, before the travel rows' `fetchedAt`, so the rows are fresh.)

- [ ] **Step 3: Write the database tests** `plan-load.db.test.ts` (the controller runs them after the migration is applied; write them now):

```ts
import { describe, expect, it } from "vitest";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { makeVisit } from "../jobs/test-helpers";
import { readPlanDay, PLAN_STATUSES } from "./plan-load";
import { makePlanDay, PLAN_DATE, PLAN_NOW } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("readPlanDay", () => {
  it("puts the day's planned visits in the team's order, with the base and the drive times", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      const day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.closed).toBeNull();
      expect(day.baseReady).toBe(true);
      expect(day.leftOut).toEqual([]);
      expect(day.orders).toEqual([{ teamId, stopIds: [visitIds.P, visitIds.Q, visitIds.R] }]);
      const p = day.stops.get(visitIds.P!)!;
      expect(day.input.driveSeconds("base", p.propertyId)).toBe(30 * 60);
      expect(day.input.driveSeconds(p.propertyId, "base")).toBe(30 * 60);
    });
  });

  it("leaves out a property that has no position, and one with no travel times", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds, visitIds } = await makePlanDay(tx);
      await tx.property.update({ where: { id: propertyIds.Q! }, data: { latitude: null, longitude: null, locationStatus: "NONE" } });
      await tx.travelTime.deleteMany({ where: { OR: [{ fromNode: propertyIds.R! }, { toNode: propertyIds.R! }] } });
      const day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.orders).toEqual([{ teamId, stopIds: [visitIds.P] }]);
      expect(day.leftOut.map((l) => [l.visitId, l.reason]).sort()).toEqual(
        [[visitIds.Q, "no-location"], [visitIds.R, "no-travel-times"]].sort(),
      );
    });
  });

  it("ignores a travel time older than the position of either end", async () => {
    await withRollback(async (tx) => {
      const { propertyIds, visitIds } = await makePlanDay(tx);
      await tx.property.update({ where: { id: propertyIds.P! }, data: { locatedAt: new Date("2099-06-12T08:00:00.000Z") } });
      const day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.leftOut.map((l) => [l.visitId, l.reason])).toEqual([[visitIds.P, "no-travel-times"]]);
    });
  });

  it("uses a walk only when the pair is walkable, and the override wins", async () => {
    await withRollback(async (tx) => {
      const { propertyIds, visitIds } = await makePlanDay(tx);
      const [q, r] = [propertyIds.Q!, propertyIds.R!];
      await tx.travelTime.createMany({
        data: [
          { fromNode: q, toNode: r, mode: "WALK", seconds: 480, meters: 600, fetchedAt: new Date("2099-06-10T08:00:00.000Z") },
        ],
      });
      let day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.input.walkSeconds(q, r)).toBe(480); // 600 m is inside the default 1000 m limit
      expect(day.input.walkSeconds(r, q)).toBe(480); // the pair is looked at both ways
      expect(day.input.walkSeconds(q, propertyIds.P!)).toBeNull();
      const [low, high] = q < r ? [q, r] : [r, q];
      await tx.walkOverride.create({ data: { propertyAId: low, propertyBId: high, walkable: false } });
      day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.input.walkSeconds(q, r)).toBeNull();
      expect(visitIds.Q).toBeTruthy();
    });
  });

  it("uses the usual time on site until a property has two finished visits", async () => {
    await withRollback(async (tx) => {
      const { propertyIds, visitIds } = await makePlanDay(tx);
      let day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.input.stops.get(visitIds.P!)!.onSiteMinutes).toBe(60);
      for (const date of ["2099-06-01", "2099-06-02"]) {
        const done = await makeVisit(tx, { propertyId: propertyIds.P!, teamId: (await tx.team.findFirstOrThrow({ where: { archivedAt: null } })).id, date, status: "COMPLETED" });
        await tx.visit.update({
          where: { id: done },
          data: { arrivedAt: new Date(`${date}T06:00:00.000Z`), completedAt: new Date(`${date}T06:45:00.000Z`) },
          select: { id: true },
        });
      }
      day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(day.input.stops.get(visitIds.P!)!.onSiteMinutes).toBe(45);
    });
  });

  it("says why a day cannot be planned", async () => {
    await withRollback(async (tx) => {
      const { propertyIds, teamId } = await makePlanDay(tx);
      const past = await readPlanDay(tx, "2099-06-14", { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(past.closed).toBe("past");
      const started = await makeVisit(tx, { propertyId: propertyIds.P!, teamId, date: "2099-06-15", status: "IN_PROGRESS" });
      expect(started).toBeTruthy();
      const today = await readPlanDay(tx, "2099-06-15", { statuses: PLAN_STATUSES, now: PLAN_NOW });
      expect(today.closed).toBe("started");
    });
  });

  it("puts a joint visit in every active team's list, once as one stop", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      const other = await tx.team.create({ data: { name: "ZZ E2E Second team" }, select: { id: true } });
      const visit = await tx.visit.findUniqueOrThrow({ where: { id: visitIds.Q! }, select: { propertyId: true } });
      const round = await tx.round.create({
        data: { propertyId: visit.propertyId, teamId, name: "ZZ E2E joint", frequency: "WEEKLY", startDate: new Date("2099-06-16T00:00:00.000Z"), createdById: "ZZ E2E", allTeams: true, bakkieStays: true },
        select: { id: true },
      });
      await tx.visitRound.create({ data: { visitId: visitIds.Q!, roundId: round.id, roundDate: new Date("2099-06-16T00:00:00.000Z") } });
      const day = await readPlanDay(tx, PLAN_DATE, { statuses: PLAN_STATUSES, now: PLAN_NOW });
      const lists = Object.fromEntries(day.orders.map((o) => [o.teamId, o.stopIds]));
      expect(lists[teamId]).toEqual([visitIds.P, visitIds.Q, visitIds.R]);
      expect(lists[other.id]).toEqual([visitIds.Q]);
      const stop = day.input.stops.get(visitIds.Q!)!;
      expect(stop.joint).toBe(true);
      expect(stop.bakkieStays).toBe(true);
      expect(day.stops.get(visitIds.Q!)!.leadTeamId).toBe(teamId);
    });
  });
});
```

(`tx.team.create` may need the extra required fields of the `Team` model; copy what `makeTeam` writes in `jobs/test-helpers.ts`. If a created round needs other required fields, copy `makeRound`.)

- [ ] **Step 4: Write `plan-load.ts`:**

```ts
// Turns the database rows of one day into the planner's input. No role check here: planDay (plan-day.ts) checks
// the role, and the team's own phone reads its own day through stepGuidance (guide.ts).
import type { Db } from "../db"; // copy the exact Db import line used in ./travel.ts
import type { VisitStatusValue } from "../jobs/labels";
import { fromDateString, todaySA } from "../quotes/reference";
import { haversineMeters, isWalkable, walkSecondsEstimate } from "./geo";
import { BASE_NODE } from "./labels";
import { displayAddress } from "./locations";
import { readLearnedOnSite } from "./on-site";
import type { PlanInput, PlanStop, TeamOrder } from "./plan";
import { windowText } from "./plan-text";
import { readRouteSettings, type RouteSettingsValues } from "./settings";
import { UNREACHABLE_METERS, UNREACHABLE_SECONDS } from "./travel";
import { readWalkOverrides, walkKey } from "./walk";

export type PlanStore = Pick<Db, "team" | "visit" | "travelTime" | "walkOverride" | "routeSettings" | "$queryRaw">;

/** Visits that can be planned. */
export const PLAN_STATUSES: readonly VisitStatusValue[] = ["PLANNED"];
/** Visits that make up a day for the guidance on a team's phone (the whole day as planned in the morning). */
export const GUIDE_STATUSES: readonly VisitStatusValue[] = ["PLANNED", "IN_PROGRESS", "COMPLETED", "MISSED"];

export type PlanStopInfo = {
  id: string;
  propertyId: string;
  label: string;
  customerName: string;
  address: string;
  leadTeamId: string;
  joint: boolean;
  position: number;
  windowText: string | null;
};

export type LeftOut = {
  visitId: string;
  label: string;
  customerName: string;
  reason: "no-location" | "no-travel-times";
};

export type PlanDay = {
  date: string;
  /** Why the day cannot be planned: a day before today, or today once a visit has started. */
  closed: "past" | "started" | null;
  baseReady: boolean;
  baseAddress: string | null;
  settings: RouteSettingsValues;
  teams: { id: string; name: string }[];
  input: PlanInput;
  orders: TeamOrder[];
  stops: Map<string, PlanStopInfo>;
  leftOut: LeftOut[];
};

export async function readPlanDay(
  store: PlanStore,
  date: string,
  opts: { statuses: readonly VisitStatusValue[]; now?: Date },
): Promise<PlanDay> {
  const now = opts.now ?? new Date();
  const today = todaySA(now);
  const dateValue = fromDateString(date);
  const settings = await readRouteSettings(store);

  let closed: PlanDay["closed"] = null;
  if (date < today) closed = "past";
  else if (date === today) {
    const started = await store.visit.count({
      where: {
        date: dateValue,
        OR: [{ status: { in: ["IN_PROGRESS", "COMPLETED", "MISSED"] } }, { arrivedAt: { not: null } }],
      },
    });
    if (started > 0) closed = "started";
  }

  const rows = await store.visit.findMany({
    where: { date: dateValue, status: { in: [...opts.statuses] } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      teamId: true,
      propertyId: true,
      position: true,
      property: {
        select: {
          // Plus every field `displayAddress` reads (see ./locations.ts).
          label: true,
          addressLine1: true,
          addressLine2: true,
          suburb: true,
          city: true,
          postalCode: true,
          latitude: true,
          longitude: true,
          locationStatus: true,
          locatedAt: true,
          windowStartMinute: true,
          windowEndMinute: true,
          customer: { select: { displayName: true } },
        },
      },
      rounds: { select: { round: { select: { allTeams: true, bakkieStays: true } } } },
    },
  });
  const teams = await store.team.findMany({
    where: { OR: [{ archivedAt: null }, { id: { in: [...new Set(rows.map((r) => r.teamId))] } }] },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });

  const baseReady = settings.baseLatitude !== null && settings.baseLongitude !== null;
  const leftOut: LeftOut[] = [];
  const out = (row: (typeof rows)[number], reason: LeftOut["reason"]) =>
    leftOut.push({
      visitId: row.id,
      label: row.property.label,
      customerName: row.property.customer.displayName,
      reason,
    });

  const located = rows.filter((row) => {
    const p = row.property;
    const ok =
      (p.locationStatus === "FOUND" || p.locationStatus === "MANUAL") && p.latitude !== null && p.longitude !== null;
    if (!ok) out(row, "no-location");
    return ok;
  });

  // Travel times: a row is stale when either end's position is newer than it (the base counts as an end).
  const stamp = new Map<string, number>([[BASE_NODE, settings.baseLocatedAt?.getTime() ?? 0]]);
  for (const row of located) stamp.set(row.propertyId, row.property.locatedAt?.getTime() ?? 0);
  const nodes = [...stamp.keys()];
  const driveRows = new Map<string, number>();
  const walkRows = new Map<string, { seconds: number; meters: number }>();
  if (baseReady && nodes.length > 1) {
    const travel = await store.travelTime.findMany({
      where: { fromNode: { in: nodes }, toNode: { in: nodes } },
      select: { fromNode: true, toNode: true, mode: true, seconds: true, meters: true, fetchedAt: true },
    });
    for (const row of travel) {
      const newest = Math.max(stamp.get(row.fromNode) ?? 0, stamp.get(row.toNode) ?? 0);
      if (row.fetchedAt.getTime() < newest) continue;
      const key = `${row.fromNode}>${row.toNode}`;
      if (row.mode === "DRIVE") {
        if (row.seconds < UNREACHABLE_SECONDS) driveRows.set(key, row.seconds);
      } else {
        walkRows.set(key, { seconds: row.seconds, meters: row.meters });
      }
    }
  }
  const included = located.filter((row) => {
    const ok =
      baseReady &&
      driveRows.has(`${BASE_NODE}>${row.propertyId}`) &&
      driveRows.has(`${row.propertyId}>${BASE_NODE}`);
    if (!ok) out(row, "no-travel-times");
    return ok;
  });

  const overrides = await readWalkOverrides(store);
  const learned = await readLearnedOnSite(store);
  const coordinates = new Map(
    included.map((row) => [row.propertyId, { lat: row.property.latitude!, lng: row.property.longitude! }]),
  );

  const stops = new Map<string, PlanStop>();
  const infos = new Map<string, PlanStopInfo>();
  for (const row of included) {
    const rounds = row.rounds.map((r) => r.round);
    const joint = rounds.some((r) => r.allTeams);
    stops.set(row.id, {
      id: row.id,
      propertyId: row.propertyId,
      onSiteMinutes: learned.get(row.propertyId) ?? settings.defaultOnSiteMinutes,
      windowStartMinute: row.property.windowStartMinute,
      windowEndMinute: row.property.windowEndMinute,
      joint,
      bakkieStays: rounds.some((r) => r.bakkieStays),
    });
    infos.set(row.id, {
      id: row.id,
      propertyId: row.propertyId,
      label: row.property.label,
      customerName: row.property.customer.displayName,
      address: displayAddress(row.property),
      leadTeamId: row.teamId,
      joint,
      position: row.position,
      windowText: windowText(row.property.windowStartMinute, row.property.windowEndMinute),
    });
  }

  const orders: TeamOrder[] = teams.map((team) => ({
    teamId: team.id,
    stopIds: included.filter((row) => row.teamId === team.id || infos.get(row.id)!.joint).map((row) => row.id),
  }));

  const input: PlanInput = {
    dayStartMinute: settings.dayStartMinute,
    dayLengthMinutes: settings.dayLengthMinutes,
    stops,
    driveSeconds: (from, to) => (from === to ? 0 : (driveRows.get(`${from}>${to}`) ?? null)),
    walkSeconds: (from, to) => {
      if (from === to) return 0;
      const a = coordinates.get(from);
      const b = coordinates.get(to);
      if (!a || !b) return null;
      const found = walkRows.get(`${from}>${to}`) ?? walkRows.get(`${to}>${from}`);
      const walkMeters = found && found.meters < UNREACHABLE_METERS ? found.meters : null;
      const override = overrides.get(walkKey(from, to)) ?? null;
      if (!isWalkable({ walkMeters, limitMeters: settings.walkLimitMeters, override })) return null;
      return found && found.seconds < UNREACHABLE_SECONDS
        ? found.seconds
        : walkSecondsEstimate(haversineMeters(a, b));
    },
  };

  return {
    date,
    closed,
    baseReady,
    baseAddress: settings.baseAddress,
    settings,
    teams,
    input,
    orders,
    stops: infos,
    leftOut,
  };
}
```

If `displayAddress` takes a different shape or needs other fields, adjust the `select` to match (read `routes/locations.ts`); do not change `displayAddress`.

- [ ] **Step 5: Check.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test -w @ace/core -- src/routes` (database tests skip), `npx prettier --check --end-of-line auto packages/core/src/routes/plan-load.ts packages/core/src/routes/plan-load.db.test.ts packages/core/src/routes/on-site.ts packages/core/src/routes/test-helpers.ts`.

- [ ] **Step 6: Commit.**

```bash
git add packages/core/src/routes/plan-load.ts packages/core/src/routes/plan-load.db.test.ts packages/core/src/routes/on-site.ts packages/core/src/routes/test-helpers.ts
git commit -m "Route day plan: load a day's visits, places and times for the planner

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Planning and applying a day (`routes/plan-day.ts`)

**Files:**
- Create: `packages/core/src/routes/plan-day.ts`
- Modify: `packages/core/src/routes/labels.ts` (`ROUTE_MESSAGES`)
- Modify: `packages/core/src/routes/index.ts` (barrel)
- Test: `packages/core/src/routes/plan-day.db.test.ts`

**Interfaces:**
- Consumes: Task 3 (`improveDay`, `numberDay`, `planSizeProblem`, `Suggestion`, `MAX_PLAN_STOPS_PER_TEAM`, `MAX_PLAN_TEAMS`), Task 5 (`readPlanDay`, `PlanStore`, `PlanDay`, `PLAN_STATUSES`), `lockProperties`, `lockTeams`, `lockVisits`, `logJobEvent`, `checked` from `../jobs/store`, `DAY_POSITION_MAX` from `../jobs/schemas`, `assertRole`, `MANAGEMENT`, `Actor` from `../customers/access`, `DomainError`, `isValidDateString` from `../quotes/reference`.
- Produces:

```ts
export type PlanResult = { day: PlanDay; suggestion: Suggestion | null; problem: PlanSizeProblem | "no-base" | null };
export async function planDay(store: PlanStore, actor: Actor, date: string, now?: Date): Promise<PlanResult>;   // MANAGEMENT; reads only
export type ApplyStore = PlanStore & Pick<Db, "round" | "visitRound" | "auditLog" | "$executeRaw">;
export type ApplyInput = { date: string; orders: { teamId: string; stopIds: string[] }[] };
export async function applyDayOrder(store: ApplyStore, actor: Actor, input: ApplyInput, now?: Date): Promise<{ visits: number; rounds: number }>;
```
`ROUTE_MESSAGES` gains `planDayChanged: "The day changed. Plan it again."`, `planClosed: "That day can no longer be planned."`, `planBadDate: "Choose a date."`, `planTooLarge: "That day is too large to plan."`.

Behaviour of `applyDayOrder`: MANAGEMENT only; the posted orders (non-empty lists, any team order) must equal the day's suggested orders or its current orders, re-computed from the database both before and after taking the locks (properties, teams, rounds by id, visits), else `planDayChanged`; posting the current orders writes nothing; otherwise it renumbers the day's planned visits with `numberDay` (writes `position` only where it differs, does not set `adjusted`), sets `dayPosition` of the rounds linked to those visits (rounds not ended) to the same number directly (never through `updateRound`), refuses if a number is above `DAY_POSITION_MAX`, and logs `route.plan_applied` (entity type `route_day_plan`, entity id the date, after `{ date, visits, rounds }`).

- [ ] **Step 1: Add the messages** to `ROUTE_MESSAGES` in `routes/labels.ts` (keep the existing keys):

```ts
  planDayChanged: "The day changed. Plan it again.",
  planClosed: "That day can no longer be planned.",
  planBadDate: "Choose a date.",
  planTooLarge: "That day is too large to plan.",
```

- [ ] **Step 2: Write the failing database tests** `plan-day.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { fromDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { crew, makeRound, manager } from "../jobs/test-helpers";
import { applyDayOrder, planDay } from "./plan-day";
import { ROUTE_MESSAGES } from "./labels";
import { makePlanDay, PLAN_DATE, PLAN_NOW } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("planDay", () => {
  it("suggests a shorter order for the day", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx); // P, Q, R: 30 + 20 + 10 + 30 = 80 minutes of driving
      const result = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      expect(result.problem).toBeNull();
      expect(result.suggestion!.improved).toBe(true);
      expect(result.suggestion!.current.driveSeconds).toBe(80 * 60);
      expect(result.suggestion!.suggested.driveSeconds).toBe(60 * 60);
    });
  });

  it("is for owner and manager only", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx);
      await expect(planDay(tx, crew, PLAN_DATE, PLAN_NOW)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("says when the base is not on the map", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx);
      await tx.routeSettings.updateMany({ data: { baseLatitude: null, baseLongitude: null } });
      const result = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      expect(result.problem).toBe("no-base");
      expect(result.suggestion).toBeNull();
    });
  });

  it("does not plan a day that is past", async () => {
    await withRollback(async (tx) => {
      await makePlanDay(tx);
      const result = await planDay(tx, manager, "2099-06-14", PLAN_NOW);
      expect(result.day.closed).toBe("past");
      expect(result.suggestion).toBeNull();
    });
  });
});

describe.skipIf(!dbTestsEnabled)("applyDayOrder", () => {
  const positions = async (tx: Parameters<Parameters<typeof withRollback>[0]>[0], ids: string[]) =>
    Object.fromEntries(
      (await tx.visit.findMany({ where: { id: { in: ids } }, select: { id: true, position: true } })).map((v) => [v.id, v.position]),
    );

  it("renumbers the visits and the rounds, and logs it", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds, visitIds } = await makePlanDay(tx);
      const roundId = await makeRound(tx, { propertyId: propertyIds.P!, teamId, dayPosition: 1 });
      await tx.visitRound.create({
        data: { visitId: visitIds.P!, roundId, roundDate: fromDateString(PLAN_DATE) },
      });
      const { suggestion } = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      const orders = suggestion!.suggested.orders.filter((o) => o.stopIds.length > 0).map((o) => ({ teamId: o.teamId, stopIds: [...o.stopIds] }));
      const result = await applyDayOrder(tx, manager, { date: PLAN_DATE, orders }, PLAN_NOW);
      expect(result.visits).toBeGreaterThan(0);
      const now = await positions(tx, Object.values(visitIds));
      const byPosition = Object.entries(now).sort((a, b) => a[1] - b[1]).map(([id]) => id);
      expect(byPosition).toEqual(orders[0]!.stopIds);
      expect(Object.values(now).sort()).toEqual([1, 2, 3]);
      const round = await tx.round.findUniqueOrThrow({ where: { id: roundId } });
      expect(round.dayPosition).toBe(now[visitIds.P!]);
      const visit = await tx.visit.findUniqueOrThrow({ where: { id: visitIds.P! } });
      expect(visit.adjusted).toBe(false);
      const logged = await tx.auditLog.findFirst({ where: { action: "route.plan_applied" } });
      expect(logged).not.toBeNull();
    });
  });

  it("writes nothing when the current order is posted", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      const result = await applyDayOrder(
        tx,
        manager,
        { date: PLAN_DATE, orders: [{ teamId, stopIds: [visitIds.P!, visitIds.Q!, visitIds.R!] }] },
        PLAN_NOW,
      );
      expect(result).toEqual({ visits: 0, rounds: 0 });
      expect(await tx.auditLog.findFirst({ where: { action: "route.plan_applied" } })).toBeNull();
    });
  });

  it("refuses an order that is not the plan for the day as it is now", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      const { suggestion } = await planDay(tx, manager, PLAN_DATE, PLAN_NOW);
      const orders = suggestion!.suggested.orders.map((o) => ({ teamId: o.teamId, stopIds: [...o.stopIds] }));
      // Someone cancels a visit after the plan was made.
      await tx.visit.update({ where: { id: visitIds.R! }, data: { status: "CANCELLED" }, select: { id: true } });
      await expect(applyDayOrder(tx, manager, { date: PLAN_DATE, orders }, PLAN_NOW)).rejects.toThrow(ROUTE_MESSAGES.planDayChanged);
      expect(teamId).toBeTruthy();
    });
  });

  it("is for owner and manager only", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      await expect(
        applyDayOrder(tx, crew, { date: PLAN_DATE, orders: [{ teamId, stopIds: [visitIds.Q!, visitIds.R!, visitIds.P!] }] }, PLAN_NOW),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("refuses a day that is past", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      await expect(
        applyDayOrder(tx, manager, { date: "2099-06-14", orders: [{ teamId, stopIds: [visitIds.P!] }] }, PLAN_NOW),
      ).rejects.toThrow(ROUTE_MESSAGES.planClosed);
    });
  });
});
```

(`makeRound` returns the round id; its `startDate` default is "2099-01-05", which only matters for visit generation and is irrelevant here since the test links the visit to the round by hand.)

- [ ] **Step 3: Write `plan-day.ts`:**

```ts
// Planning a day and applying the suggested order. See the 7b plan for the rules.
import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db"; // copy the exact Db import line used in ./travel.ts
import { DAY_POSITION_MAX } from "../jobs/schemas";
import { checked, lockProperties, lockTeams, lockVisits, logJobEvent } from "../jobs/store";
import { isValidDateString } from "../quotes/reference";
import { ROUTE_MESSAGES } from "./labels";
import type { TeamOrder } from "./plan";
import {
  improveDay,
  MAX_PLAN_STOPS_PER_TEAM,
  MAX_PLAN_TEAMS,
  numberDay,
  planSizeProblem,
  type PlanSizeProblem,
  type Suggestion,
} from "./plan-search";
import { PLAN_STATUSES, readPlanDay, type PlanDay, type PlanStore } from "./plan-load";

export type PlanResult = {
  day: PlanDay;
  suggestion: Suggestion | null;
  problem: PlanSizeProblem | "no-base" | null;
};

async function computePlan(store: PlanStore, date: string, now: Date): Promise<PlanResult> {
  const day = await readPlanDay(store, date, { statuses: PLAN_STATUSES, now });
  if (day.closed) return { day, suggestion: null, problem: null };
  if (!day.baseReady) return { day, suggestion: null, problem: "no-base" };
  const problem = planSizeProblem(day.orders);
  if (problem) return { day, suggestion: null, problem };
  return { day, suggestion: improveDay(day.input, day.orders), problem: null };
}

/** The day's current order and the suggested one. Reads only; nothing is written. */
export async function planDay(store: PlanStore, actor: Actor, date: string, now: Date = new Date()): Promise<PlanResult> {
  assertRole(actor, MANAGEMENT);
  if (!isValidDateString(date)) throw new DomainError(ROUTE_MESSAGES.planBadDate);
  return computePlan(store, date, now);
}

export type ApplyStore = PlanStore & Pick<Db, "round" | "visitRound" | "auditLog" | "$executeRaw">;

const applySchema = z.object({
  date: z.string().refine(isValidDateString, ROUTE_MESSAGES.planBadDate),
  orders: z
    .array(z.object({ teamId: z.uuid(), stopIds: z.array(z.uuid()).max(MAX_PLAN_STOPS_PER_TEAM) }))
    .max(MAX_PLAN_TEAMS),
});
export type ApplyInput = z.input<typeof applySchema>;

/** Orders as a comparable string: teams with stops only, by team id. */
const normal = (orders: readonly TeamOrder[]): string =>
  JSON.stringify(
    orders
      .filter((order) => order.stopIds.length > 0)
      .map((order) => [order.teamId, [...order.stopIds]] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
  );

/**
 * Applies the suggested order of a day: renumbers the planned visits and sets the rounds' standing positions to
 * match. The posted order must still be the plan for the day as it is now, else the day is refused as changed.
 *
 * Run it in a transaction: it takes the property, team, round and visit locks (in that order) and writes rows.
 */
export async function applyDayOrder(
  store: ApplyStore,
  actor: Actor,
  input: ApplyInput,
  now: Date = new Date(),
): Promise<{ visits: number; rounds: number }> {
  assertRole(actor, MANAGEMENT);
  const data = checked(applySchema, input);
  const posted = normal(data.orders);

  const check = async () => {
    const result = await computePlan(store, data.date, now);
    if (result.day.closed) throw new DomainError(ROUTE_MESSAGES.planClosed);
    if (!result.suggestion) {
      throw new DomainError(result.problem === "no-base" ? ROUTE_MESSAGES.noBase : ROUTE_MESSAGES.planTooLarge);
    }
    const { suggested, current } = result.suggestion;
    const isCurrent = posted === normal(current.orders);
    if (!isCurrent && posted !== normal(suggested.orders)) throw new DomainError(ROUTE_MESSAGES.planDayChanged);
    return { ...result, suggestion: result.suggestion, isCurrent };
  };

  const first = await check();
  if (first.isCurrent) return { visits: 0, rounds: 0 };

  const visitIds = [...first.day.stops.keys()];
  const propertyIds = [...new Set([...first.day.stops.values()].map((stop) => stop.propertyId))];
  await lockProperties(store, propertyIds);
  await lockTeams(store, first.day.teams.map((team) => team.id));
  const links = await store.visitRound.findMany({
    where: { visitId: { in: visitIds }, round: { endedAt: null } },
    select: { roundId: true },
  });
  for (const roundId of [...new Set(links.map((link) => link.roundId))].sort()) {
    await store.round.updateMany({ where: { id: roundId }, data: { updatedAt: new Date() } });
  }
  await lockVisits(store, visitIds);

  const held = await check();
  if (held.isCurrent) return { visits: 0, rounds: 0 };

  const isJoint = (id: string) => held.day.stops.get(id)?.joint === true;
  const numbers = numberDay(held.suggestion.suggested.orders, isJoint);
  if (Math.max(0, ...numbers.values()) > DAY_POSITION_MAX) throw new DomainError(ROUTE_MESSAGES.planTooLarge);

  let visits = 0;
  for (const [id, position] of numbers) {
    const info = held.day.stops.get(id);
    if (!info || info.position === position) continue;
    await store.visit.update({ where: { id }, data: { position }, select: { id: true } });
    visits += 1;
  }
  let rounds = 0;
  const heldLinks = await store.visitRound.findMany({
    where: { visitId: { in: [...numbers.keys()] }, round: { endedAt: null } },
    select: { visitId: true, roundId: true, round: { select: { dayPosition: true } } },
  });
  for (const link of heldLinks) {
    const position = numbers.get(link.visitId);
    if (position === undefined || link.round.dayPosition === position) continue;
    await store.round.update({ where: { id: link.roundId }, data: { dayPosition: position }, select: { id: true } });
    rounds += 1;
  }
  await logJobEvent(store, actor, "route.plan_applied", "route_day_plan", data.date, {
    date: data.date,
    visits,
    rounds,
  });
  return { visits, rounds };
}
```

If `checked`, `lockProperties` and the others have different import locations or parameter types than assumed, follow the real ones (read `jobs/store.ts`); `logJobEvent`'s store parameter type may need `ApplyStore` widened to match.

- [ ] **Step 4: Export from the barrel.** In `routes/index.ts` add (keep the file's comment about functions without a role check not being exported; `readPlanDay` stays out):

```ts
export * from "./plan";
export * from "./plan-search";
export * from "./plan-text";
export { applyDayOrder, planDay, type ApplyInput, type PlanResult } from "./plan-day";
export type { LeftOut, PlanDay, PlanStopInfo } from "./plan-load";
```

If an `export *` causes a duplicate-name error with an existing export, rename the new symbol in its own file rather than the old one.

- [ ] **Step 5: Check.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test -w @ace/core -- src/routes`, `npx prettier --check --end-of-line auto` on the files. (Database tests skip; the controller runs `plan-load.db.test.ts` and `plan-day.db.test.ts` later.)

- [ ] **Step 6: Commit.**

```bash
git add packages/core/src/routes/plan-day.ts packages/core/src/routes/plan-day.db.test.ts packages/core/src/routes/labels.ts packages/core/src/routes/index.ts
git commit -m "Route day plan: plan a day and apply the suggested order

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Joint visits on the week board

**Files:**
- Modify: `packages/core/src/jobs/visits.ts` (`VisitCard`, `getWeekBoard`)
- Modify: `apps/admin/src/app/(staff)/jobs/page.tsx` (the card list)
- Test: `packages/core/src/jobs/visits.db.test.ts` (add)

**Interfaces:**
- Consumes: `Round.allTeams` (Task 1).
- Produces: `VisitCard` gains `joint: "LEAD" | "OTHER" | null` and `leadTeamName: string | null`. A joint visit (one with a linked round that has `allTeams`) appears in its own team's column as `LEAD` and, as a copy with the same `id`, in the column of every other active (not archived) team as `OTHER`. Cards keep the board's order (`position`, `createdAt`, `id`) in every column.

- [ ] **Step 1: Write the failing database test** in `visits.db.test.ts` (reuse the file's set-up helpers; the test makes two teams, a joint round on one property and a visit linked to it):

```ts
  it("shows a joint visit in every active team's column", async () => {
    await withRollback(async (tx) => {
      const lead = await makeTeam(tx, { name: "ZZ E2E Lead" });
      const other = await makeTeam(tx, { name: "ZZ E2E Other" });
      const gone = await makeTeam(tx, { name: "ZZ E2E Gone", archived: true });
      const { propertyId } = await makeJobProperty(tx);
      const date = "2099-06-16";
      const visitId = await makeVisit(tx, { propertyId, teamId: lead, date, status: "PLANNED", position: 1 });
      const roundId = await makeRound(tx, { propertyId, teamId: lead });
      await tx.round.update({ where: { id: roundId }, data: { allTeams: true }, select: { id: true } });
      await tx.visitRound.create({ data: { visitId, roundId, roundDate: fromDateString(date) } });

      const board = await getWeekBoard(tx, manager, "2099-06-15", NOW);
      const cardsOf = (teamId: string) => board.teams.find((t) => t.id === teamId)?.days[date] ?? [];
      expect(cardsOf(lead).map((c) => [c.id, c.joint, c.leadTeamName])).toEqual([[visitId, "LEAD", "ZZ E2E Lead"]]);
      expect(cardsOf(other).map((c) => [c.id, c.joint, c.leadTeamName])).toEqual([[visitId, "OTHER", "ZZ E2E Lead"]]);
      expect(cardsOf(gone)).toEqual([]);
    });
  });

  it("marks an ordinary visit as not joint", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const { propertyId } = await makeJobProperty(tx);
      const visitId = await makeVisit(tx, { propertyId, teamId, date: "2099-06-16", status: "PLANNED" });
      const board = await getWeekBoard(tx, manager, "2099-06-15", NOW);
      const card = board.teams.find((t) => t.id === teamId)!.days["2099-06-16"]!.find((c) => c.id === visitId)!;
      expect(card.joint).toBeNull();
      expect(card.leadTeamName).toBeNull();
    });
  });
```

(Use the file's own `NOW`, `manager`, helper imports; if `getWeekBoard` runs `syncVisits` on all properties it may create visits from real rounds in the dev database: the assertions above only look at the made-up teams.)

- [ ] **Step 2: Change `VisitCard` and `getWeekBoard`.** In `VisitCard` add:

```ts
  /** LEAD: the visit's own team column. OTHER: a copy in another team's column. Null: not a joint visit. */
  joint: "LEAD" | "OTHER" | null;
  /** The lead team's name for a joint visit. */
  leadTeamName: string | null;
```

In the `getWeekBoard` visit query, add to the `select`: `team: { select: { name: true } },` and `rounds: { select: { round: { select: { allTeams: true } } } },`. In the `teams` query, add `archivedAt: true` to its `select` (the board response still returns only `{ id, name, days }` per team: keep a local `Set` of active team ids, do not add `archivedAt` to the response). Replace the loop that pushes cards with:

```ts
  const activeIds = new Set(teams.filter((team) => team.archivedAt === null).map((team) => team.id));
  for (const visit of visits) {
    const day = toDateString(visit.date);
    const isJoint = visit.rounds.some((link) => link.round.allTeams);
    const card = {
      /* the same fields the loop builds today (id, date, position, status, source, adjusted,
         propertyLabel, customerName, suburb, itemCount) */
    };
    byId.get(visit.teamId)?.days[day]?.push({
      ...card,
      joint: isJoint ? "LEAD" : null,
      leadTeamName: isJoint ? visit.team.name : null,
    });
    if (!isJoint) continue;
    for (const other of board) {
      if (other.id !== visit.teamId && activeIds.has(other.id)) {
        other.days[day]?.push({ ...card, joint: "OTHER", leadTeamName: visit.team.name });
      }
    }
  }
```

Keep exactly the card fields the loop builds today (read it first). Update the JSDoc of `getWeekBoard`: a joint visit shows in every active team's column.

- [ ] **Step 3: Update the board page** `apps/admin/src/app/(staff)/jobs/page.tsx`: use the key `${team.id}-${card.id}` for each card (the same visit id can now appear in several columns). For a card with `card.joint === "OTHER"` render a quiet card (same box and spacing as the others) with the property and customer, the line **"Joint stop, led by {card.leadTeamName}"**, and no buttons (no Up, Down, Move, Skip or Cancel). For `card.joint === "LEAD"` render the normal card plus a small badge **"All teams"**. Keep every existing button rule for the other cards.

- [ ] **Step 4: Check.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test -w @ace/core -- src/jobs`, `npm.cmd run test -w @ace/admin`, prettier on the changed files. Fix any other code that builds a `VisitCard` literal (tests, office helpers) by adding the two fields.

- [ ] **Step 5: Commit.**

```bash
git add packages/core/src/jobs/visits.ts packages/core/src/jobs/visits.db.test.ts "apps/admin/src/app/(staff)/jobs/page.tsx"
git commit -m "Route day plan: a joint visit shows in every team's column on the week board

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

(Add any other file you changed, by explicit path.)

---

### Task 8: The team's day follows the order (gate and joint stops)

**Files:**
- Create: `packages/core/src/jobs/sequence.ts`
- Modify: `packages/core/src/jobs/store.ts` (`JOB_MESSAGES.finishEarlierJob`)
- Modify: `packages/core/src/jobs/work.ts` (`arrive`, `markNotDone`, `getDayList`, `getJob`, types)
- Test: `packages/core/src/jobs/sequence.test.ts`, `packages/core/src/jobs/work.db.test.ts` (add)

**Interfaces:**
- Consumes: `Round.allTeams` (Task 1), `windowText` from `../routes/plan-text`.
- Produces:

```ts
// jobs/sequence.ts
export const JOINT_VISIT: { rounds: { some: { round: { allTeams: true } } } };   // a Prisma `where` fragment
export function isTeamActor(who: JobActor): boolean;   // field phone or crew sign-in
export function earlierStopUnfinished(store: Pick<JobStore, "visit">, visitId: string): Promise<boolean>;
export function isDone(status: string): boolean;       // COMPLETED or MISSED
// store.ts
JOB_MESSAGES.finishEarlierJob = "Finish the job before this one.";
// work.ts
DayListVisit gains: teamId: string; joint: "LEAD" | "OTHER" | null; leadTeamName: string | null; locked: boolean; windowText: string | null;
JobView gains: locked: boolean;
```

Rules: a team's day is its own non-cancelled, non-skipped visits plus every joint visit of the day, in the board's order (`position`, `createdAt`, `id`). A stop is **earlier** when it comes before the visit in that order. A stop is **done** when it is COMPLETED or MISSED ("Not done"). The gate binds crew sign-ins and handed-over phones (`isTeamActor`), not owner or manager. A locked stop cannot be started (`arrive`) or recorded Not done (`markNotDone` from PLANNED), and says "Finish the job before this one." A joint visit is opened only by its lead team's phone (the existing access rule already refuses other teams' crew and phones); other teams see it in their list as a joint stop.

- [ ] **Step 1: Write the failing pure test** `sequence.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isDone, isTeamActor } from "./sequence";

describe("isDone", () => {
  it("counts completed and Not done jobs as done", () => {
    expect(isDone("COMPLETED")).toBe(true);
    expect(isDone("MISSED")).toBe(true);
    expect(isDone("PLANNED")).toBe(false);
    expect(isDone("IN_PROGRESS")).toBe(false);
  });
});

describe("isTeamActor", () => {
  it("is true for a handed-over phone and for crew, false for owner and manager", () => {
    const field = { kind: "field", sessionId: "s", teamId: "t", memberId: "m", memberName: "n", date: "2099-06-16" } as const;
    const staff = (role: "OWNER" | "MANAGER" | "CREW") => ({ kind: "staff", actor: { id: "a", role }, name: "n" }) as const;
    expect(isTeamActor(field)).toBe(true);
    expect(isTeamActor(staff("CREW"))).toBe(true);
    expect(isTeamActor(staff("OWNER"))).toBe(false);
    expect(isTeamActor(staff("MANAGER"))).toBe(false);
  });
});
```

- [ ] **Step 2: Run and see it fail.** `npm.cmd run test -w @ace/core -- src/jobs/sequence.test.ts`. Expected: FAIL (module not found).

- [ ] **Step 3: Write `jobs/sequence.ts`:**

```ts
// The order of a team's day: which stops come before a visit, and whether they are finished.
import type { JobActor } from "./access";
import type { JobStore } from "./store";

/** A visit linked to a round that every team works together. Use inside a visit `where`. */
export const JOINT_VISIT = { rounds: { some: { round: { allTeams: true } } } } as const;

/** A handed-over phone or a crew sign-in: the people the order of the day binds. */
export function isTeamActor(who: JobActor): boolean {
  return who.kind === "field" || who.actor.role === "CREW";
}

/** A job that is completed or recorded as Not done. */
export function isDone(status: string): boolean {
  return status === "COMPLETED" || status === "MISSED";
}

/**
 * True when a stop before this visit in its team's day (the team's own visits and every joint visit, in the
 * order of the board) is not yet completed or recorded as Not done. Skipped and cancelled visits are not stops.
 */
export async function earlierStopUnfinished(store: Pick<JobStore, "visit">, visitId: string): Promise<boolean> {
  const visit = await store.visit.findUnique({ where: { id: visitId }, select: { teamId: true, date: true } });
  if (!visit) return false;
  const day = await store.visit.findMany({
    where: {
      date: visit.date,
      status: { notIn: ["CANCELLED", "SKIPPED"] },
      OR: [{ teamId: visit.teamId }, JOINT_VISIT],
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: { id: true, status: true },
  });
  const at = day.findIndex((stop) => stop.id === visitId);
  return day.slice(0, Math.max(at, 0)).some((stop) => !isDone(stop.status));
}
```

(Use `JobActor` from `./access`, where it is defined; `JobStore` from `./store`.)

- [ ] **Step 4: Run the pure tests.** `npm.cmd run test -w @ace/core -- src/jobs/sequence.test.ts`. Expected: PASS.

- [ ] **Step 5: Add the message** to `JOB_MESSAGES` in `jobs/store.ts` next to `jobNotArrived`: `finishEarlierJob: "Finish the job before this one.",`.

- [ ] **Step 6: The gate in `work.ts`.**
  - `arrive`: inside `check`, after `requireNotAnonymised(visit);` and before `return visit;`, add
    `if (isTeamActor(who) && (await earlierStopUnfinished(store, visitId))) throw new DomainError(JOB_MESSAGES.finishEarlierJob);`
    (an IN_PROGRESS visit already returned `null` above, so pressing Arrived twice stays harmless).
  - `markNotDone`: in its check, when the visit is PLANNED (not IN_PROGRESS), add the same line.
  - `getJob`: add `locked: boolean` to `JobView` and set it to `isTeamActor(who) && job.status === "PLANNED" && (await earlierStopUnfinished(store, visitId))`.
  - Import `earlierStopUnfinished`, `isTeamActor`, `isDone`, `JOINT_VISIT` from `./sequence`.

- [ ] **Step 7: The day list in `work.ts`.** Extend the types:

```ts
export type DayListVisit = {
  /* every field it has today, plus: */
  teamId: string;
  /** LEAD: this team's own joint visit. OTHER: another team's joint visit shown here. */
  joint: "LEAD" | "OTHER" | null;
  leadTeamName: string | null;
  /** Not yet open: an earlier stop is not completed or Not done. Only for crew and handed-over phones. */
  locked: boolean;
  /** "Between 08:00 and 12:00", or null. */
  windowText: string | null;
};
```

In `getDayList`'s final query (the one that reads `rows`), replace `where: { teamId, date: fromDateString(date), status: { notIn: ["CANCELLED", "SKIPPED"] } }` with

```ts
    where: {
      date: fromDateString(date),
      status: { notIn: ["CANCELLED", "SKIPPED"] },
      OR: [{ teamId }, JOINT_VISIT],
    },
```

add to its `select`: `teamId: true, team: { select: { name: true } }, rounds: { select: { round: { select: { allTeams: true } } } },` and add `windowStartMinute: true, windowEndMinute: true` to the property select. Build the returned list with a running gate:

```ts
  const gated = isTeamActor(who);
  let blocked = false;
  const visits = rows.map((row): DayListVisit => {
    const joint = row.rounds.some((link) => link.round.allTeams);
    const locked = gated && blocked && row.status === "PLANNED";
    if (!isDone(row.status)) blocked = true;
    return {
      /* every field the map returns today */
      teamId: row.teamId,
      joint: !joint ? null : row.teamId === teamId ? "LEAD" : "OTHER",
      leadTeamName: joint ? row.team.name : null,
      locked,
      windowText: windowText(row.property.windowStartMinute, row.property.windowEndMinute),
    };
  });
```

(`windowText` from `../routes/plan-text`: a pure module, no import cycle.) The visit sync that runs before the query is unchanged. Update the JSDoc: the list holds the team's own stops and every joint visit of the day.

- [ ] **Step 8: Write the database tests** in `work.db.test.ts` (copy the crew-actor and day set-up already used in that file for `arrive` and `getDayList`; the visits are dated `todaySA(NOW)` of that file):

```ts
  describe("the order of the day", () => {
    it("refuses to start a job before the one ahead of it is finished", async () => {
      await withRollback(async (tx) => {
        const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx); // the file's existing helper, or build it the way the other tests do
        const first = await makeVisit(tx, { propertyId: propertyA, teamId, date: TODAY, status: "PLANNED", position: 1 });
        const second = await makeVisit(tx, { propertyId: propertyB, teamId, date: TODAY, status: "PLANNED", position: 2 });
        await expect(arrive(tx, crewActor, second, NOW)).rejects.toThrow(JOB_MESSAGES.finishEarlierJob);
        await markNotDone(tx, crewActor, first, { reason: "RAIN", note: "" }, NOW);
        await arrive(tx, crewActor, second, NOW);
        expect((await tx.visit.findUniqueOrThrow({ where: { id: second } })).status).toBe("IN_PROGRESS");
      });
    });

    it("does not bind the office", async () => {
      await withRollback(async (tx) => {
        const { teamId, propertyA, propertyB } = await crewDay(tx);
        await makeVisit(tx, { propertyId: propertyA, teamId, date: TODAY, status: "PLANNED", position: 1 });
        const second = await makeVisit(tx, { propertyId: propertyB, teamId, date: TODAY, status: "PLANNED", position: 2 });
        await arrive(tx, staffJobActor(manager), second, NOW); // use the file's way of making a manager's JobActor
        expect((await tx.visit.findUniqueOrThrow({ where: { id: second } })).status).toBe("IN_PROGRESS");
      });
    });

    it("marks the list: the second stop is locked until the first is done", async () => {
      await withRollback(async (tx) => {
        const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
        await makeVisit(tx, { propertyId: propertyA, teamId, date: TODAY, status: "PLANNED", position: 1 });
        await makeVisit(tx, { propertyId: propertyB, teamId, date: TODAY, status: "PLANNED", position: 2 });
        const list = await getDayList(tx, crewActor, {}, NOW);
        expect(list.visits.map((v) => v.locked)).toEqual([false, true]);
      });
    });

    it("lists another team's joint visit, and an unfinished joint visit blocks the later stops", async () => {
      await withRollback(async (tx) => {
        const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
        const leadTeam = await makeTeam(tx, { name: "ZZ E2E Lead" });
        const jointVisit = await makeVisit(tx, { propertyId: propertyA, teamId: leadTeam, date: TODAY, status: "PLANNED", position: 1 });
        const roundId = await makeRound(tx, { propertyId: propertyA, teamId: leadTeam });
        await tx.round.update({ where: { id: roundId }, data: { allTeams: true }, select: { id: true } });
        await tx.visitRound.create({ data: { visitId: jointVisit, roundId, roundDate: fromDateString(TODAY) } });
        const own = await makeVisit(tx, { propertyId: propertyB, teamId, date: TODAY, status: "PLANNED", position: 2 });
        const list = await getDayList(tx, crewActor, {}, NOW);
        expect(list.visits.map((v) => [v.id, v.joint, v.locked])).toEqual([
          [jointVisit, "OTHER", false],
          [own, null, true],
        ]);
        await tx.visit.update({ where: { id: jointVisit }, data: { status: "COMPLETED" }, select: { id: true } });
        const later = await getDayList(tx, crewActor, {}, NOW);
        expect(later.visits.map((v) => v.locked)).toEqual([false, false]);
      });
    });
  });
```

The `crewDay`, `TODAY`, `NOW` and the way of building a manager `JobActor` and a crew actor are whatever `work.db.test.ts` already uses for its `arrive` and `getDayList` tests; follow them and keep the assertions. (`makeRound` leaves `getDayList`'s visit sync harmless: its default start date is far from `TODAY`.)

- [ ] **Step 9: Check.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test -w @ace/core -- src/jobs`, `npm.cmd run test -w @ace/admin` (the admin day page uses `DayListVisit`; fix any literal that now lacks the new fields), prettier on the changed files.

- [ ] **Step 10: Commit.**

```bash
git add packages/core/src/jobs/sequence.ts packages/core/src/jobs/sequence.test.ts packages/core/src/jobs/store.ts packages/core/src/jobs/work.ts packages/core/src/jobs/work.db.test.ts
git commit -m "Route day plan: a team's jobs open in order, and joint stops show in every team's day

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 9: The next stop on the team phone

**Files:**
- Create: `packages/core/src/routes/guide.ts`
- Modify: `packages/core/src/jobs/work.ts` (`getDayList`: the `next` card; store type)
- Modify: `apps/admin/src/app/day/page.tsx`, `apps/admin/src/app/day/actions.ts`, `apps/admin/src/app/day/[visitId]/page.tsx`
- Create: `apps/admin/src/app/day/_lib/next-stop.tsx`
- Test: `packages/core/src/routes/guide.db.test.ts`, `packages/core/src/jobs/work.db.test.ts` (add)

**Interfaces:**
- Consumes: Task 5 (`readPlanDay`, `GUIDE_STATUSES`, `PlanStore`), Task 2 (`simulateDay`), Task 4 (`guideFor`, `guidanceText`), Task 8 (`DayListVisit`).
- Produces:

```ts
// routes/guide.ts
export async function stepGuidance(
  store: PlanStore, date: string, teamId: string, previousStopId: string, nextStopId: string, now?: Date,
): Promise<string | null>;   // "Walk, about 8 minutes" | "The bakkie collects you from here, planned about 10:40" | null. Never throws.
// work.ts
export type NextStop = {
  visitId: string | null;       // null for another team's joint visit (this phone cannot open it)
  customerName: string; propertyLabel: string; address: string; mapUrl: string;
  windowText: string | null;
  /** How to get there from the stop just finished; null when unknown. */
  how: string | null;
  /** For a joint visit of another team: "All teams work here together. {lead}'s phone records it."; else null. */
  jointNote: string | null;
};
export type DayList = { teamName: string; date: string; visits: DayListVisit[]; next: NextStop | null };
type DayStore = JobStore & PlanStore;   // getDayList's store type
```

Rules: `next` is the first stop of the list that is PLANNED, shown only when every stop before it is completed or Not done (no job is in progress). `how` is computed only when there is a stop before it (the one just finished) and the base and the places are on the map; otherwise `how` is null and the card shows only the customer, the address and the Map link. Guidance is the simulated plan of the day's current order (`GUIDE_STATUSES`), never saved anywhere. It must never make the phone fail: any problem gives `how: null`.

- [ ] **Step 1: Write `routes/guide.ts`:**

```ts
// The line on a team's phone that says how to get to the next stop. The plan is simulated from the day's
// current order each time; nothing is saved.
import { simulateDay } from "./plan";
import { GUIDE_STATUSES, readPlanDay, type PlanStore } from "./plan-load";
import { guidanceText, guideFor } from "./plan-text";

export async function stepGuidance(
  store: PlanStore,
  date: string,
  teamId: string,
  previousStopId: string,
  nextStopId: string,
  now: Date = new Date(),
): Promise<string | null> {
  try {
    const day = await readPlanDay(store, date, { statuses: GUIDE_STATUSES, now });
    if (!day.baseReady) return null;
    const guide = guideFor(simulateDay(day.input, day.orders), teamId, previousStopId, nextStopId);
    return guide ? guidanceText(guide) : null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 2: Write the database test** `guide.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { stepGuidance } from "./guide";
import { makePlanDay, PLAN_DATE, PLAN_NOW } from "./test-helpers";

describe.skipIf(!dbTestsEnabled)("stepGuidance", () => {
  it("says the bakkie collects the team when the next stop is not walkable", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx, ["Q", "R", "P"]);
      const text = await stepGuidance(tx, PLAN_DATE, teamId, visitIds.Q!, visitIds.R!, PLAN_NOW);
      // Q is dropped at 07:30 + 10 minutes and worked for 60 minutes, so the bakkie collects at 08:40.
      expect(text).toBe("The bakkie collects you from here, planned about 08:40");
    });
  });

  it("says walk when the pair is walkable", async () => {
    await withRollback(async (tx) => {
      const { teamId, propertyIds, visitIds } = await makePlanDay(tx, ["Q", "R", "P"]);
      await tx.travelTime.create({
        data: { fromNode: propertyIds.Q!, toNode: propertyIds.R!, mode: "WALK", seconds: 480, meters: 600, fetchedAt: new Date("2099-06-10T08:00:00.000Z") },
      });
      expect(await stepGuidance(tx, PLAN_DATE, teamId, visitIds.Q!, visitIds.R!, PLAN_NOW)).toBe("Walk, about 8 minutes");
    });
  });

  it("says nothing when the base is not on the map", async () => {
    await withRollback(async (tx) => {
      const { teamId, visitIds } = await makePlanDay(tx);
      await tx.routeSettings.updateMany({ data: { baseLatitude: null, baseLongitude: null } });
      expect(await stepGuidance(tx, PLAN_DATE, teamId, visitIds.P!, visitIds.Q!, PLAN_NOW)).toBeNull();
    });
  });
});
```

- [ ] **Step 3: `getDayList` gets `next`.** Change the store type of `getDayList` to `DayStore = JobStore & PlanStore` (import `PlanStore` as a type from `../routes/plan-load` and `stepGuidance` from `../routes/guide`; callers pass a transaction client, which satisfies both). The query already selects each row's `id`, `status`, `teamId`, `team.name`, `property` (label, address fields, window) and `rounds`; add what the card needs if missing. After building `visits`, compute:

```ts
  let next: NextStop | null = null;
  const at = rows.findIndex((row) => row.status === "PLANNED");
  if (at >= 0 && rows.slice(0, at).every((row) => isDone(row.status))) {
    const row = rows[at]!;
    const mine = visits[at]!;
    const previous = at > 0 ? rows[at - 1]! : null;
    const how = previous ? await stepGuidance(store, date, teamId, previous.id, row.id, now) : null;
    next = {
      visitId: mine.joint === "OTHER" ? null : mine.id,
      customerName: mine.customerName,
      propertyLabel: mine.propertyLabel,
      address: mine.address,
      mapUrl: mine.mapUrl,
      windowText: mine.windowText,
      how,
      jointNote:
        mine.joint === "OTHER" ? `All teams work here together. ${mine.leadTeamName}'s phone records it.` : null,
    };
  }
  return { teamName: team.name, date, visits, next };
```

Export `NextStop` and add `next: NextStop | null` to `DayList`.

- [ ] **Step 4: Database test for `next`** (add to `work.db.test.ts`, same set-up as Task 8's tests):

```ts
    it("names the next stop once the one before is finished, and not while a job is in progress", async () => {
      await withRollback(async (tx) => {
        const { crewActor, teamId, propertyA, propertyB } = await crewDay(tx);
        const first = await makeVisit(tx, { propertyId: propertyA, teamId, date: TODAY, status: "PLANNED", position: 1 });
        const second = await makeVisit(tx, { propertyId: propertyB, teamId, date: TODAY, status: "PLANNED", position: 2 });
        expect((await getDayList(tx, crewActor, {}, NOW)).next?.visitId).toBe(first);
        await tx.visit.update({ where: { id: first }, data: { status: "IN_PROGRESS", arrivedAt: NOW }, select: { id: true } });
        expect((await getDayList(tx, crewActor, {}, NOW)).next).toBeNull();
        await tx.visit.update({ where: { id: first }, data: { status: "COMPLETED", completedAt: NOW }, select: { id: true } });
        const list = await getDayList(tx, crewActor, {}, NOW);
        expect(list.next?.visitId).toBe(second);
        expect(list.next?.how).toBeNull(); // no base or places in this test: only the customer and the Map link
        expect(list.next?.mapUrl).toContain("google.com/maps");
      });
    });
```

- [ ] **Step 5: The phone screens.** Read `apps/admin/src/app/day/page.tsx`, `day/_lib/ui.tsx`, `day/actions.ts` and `day/[visitId]/page.tsx` first, and keep their style (large touch targets, the classes in `_lib/ui.tsx`).
  - Create `day/_lib/next-stop.tsx`: a server component `NextStopCard({ next }: { next: NextStop })` that renders a box titled **"Next stop"** with the customer name and property label, the address, a **Map** link (`next.mapUrl`, opens in a new tab, same markup as the list's Map link), the window text when present, the line `next.how` when present, the `next.jointNote` when present, and, when `next.visitId` is not null, an **Open** link to `/day/${next.visitId}` styled like the list's Open link.
  - `day/page.tsx`: show `{list.next ? <NextStopCard next={list.next} /> : null}` above the list. In the list, for a stop with `visit.joint === "OTHER"` show the text **"Joint stop. {visit.leadTeamName}'s phone records it."** instead of the Open link (keep the status and the Map link); for a stop with `visit.locked` show **"Finish the job before this one."** instead of the Open link; show `visit.windowText` under the address when present; for `visit.joint === "LEAD"` add the label **"All teams"**. Add notice text for `?notice=completed` ("Job completed.") and `?notice=not-done` ("Recorded as Not done.") using the page's existing notice mechanism, if it has one; otherwise a small line at the top.
  - `day/actions.ts`: `completeAction` redirects to `/day?notice=completed` (today it redirects to the visit page); after a successful `notDoneAction` redirect to `/day?notice=not-done`. Keep the report delivery call and every error path as they are.
  - `day/[visitId]/page.tsx`: where the page shows `<ArriveButton ... />` for a PLANNED job, show instead, when `job.locked` is true, the text **"Finish the job before this one."** and a link **"Back to the day"** to `/day`.

- [ ] **Step 6: Check.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test -w @ace/core -- src/jobs src/routes`, `npm.cmd run test -w @ace/admin`, prettier on the changed files. If a handed-over phone uses another page that calls `getDayList` (for example an `/api/day` route), make sure it still type-checks with the new `next` field.

- [ ] **Step 7: Commit.**

```bash
git add packages/core/src/routes/guide.ts packages/core/src/routes/guide.db.test.ts packages/core/src/jobs/work.ts packages/core/src/jobs/work.db.test.ts apps/admin/src/app/day
git commit -m "Route day plan: the next stop and how to get there on the team's phone

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 10: The Plan page (owner and manager)

**Files:**
- Create: `apps/admin/src/app/(staff)/jobs/routes/day/page.tsx`, `actions.ts`, `plan-view.tsx`
- Modify: `apps/admin/src/lib/route-notice.ts`
- Modify: `apps/admin/src/app/(staff)/jobs/routes/page.tsx` (a link), `apps/admin/src/app/(staff)/jobs/page.tsx` (a link next to "Routes")
- Test: `apps/admin/src/lib/route-notice.test.ts` (add or create)

**Interfaces:**
- Consumes: `planDay`, `applyDayOrder`, `PlanResult`, `PlanDay`, `DayPlan`, `timelineLines`, `bakkieStopIds`, `tourLink`, `clockOf` from `@ace/core` (the routes barrel, Task 6); `ROUTE_MESSAGES`; the page helpers of the 7a Routes page.
- Produces: the page `/jobs/routes/day?date=YYYY-MM-DD` and the server action `applyOrderAction`.

Copy the import lines for `requireStaff`, `toActor`, `getDb`, `inTx`, `MANAGEMENT`, `todaySA`, `addDays`, the `Notice` component, `first`/`Param`, `backLinkClass`, `secondaryButtonClass`, `PendingButton`, `SelectField` and `TextField` from `(staff)/jobs/routes/page.tsx` and `actions.ts`; read both files first, and read the Next.js docs under `node_modules/next/dist/docs/` for `searchParams` and server actions in this version before writing the page.

- [ ] **Step 1: Write the failing notice tests** (add to `apps/admin/src/lib/route-notice.test.ts`; create it with the usual vitest import if it is missing):

```ts
import { describe, expect, it } from "vitest";
import { DomainError } from "@ace/core";
import { ROUTE_MESSAGES } from "@ace/core";
import { routeNoticeCode, ROUTE_ERROR_NOTICES } from "./route-notice";

describe("plan notices", () => {
  it("maps the plan messages to fixed notice codes", () => {
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planDayChanged))).toBe("plan-day-changed");
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planClosed))).toBe("plan-closed");
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planTooLarge))).toBe("plan-too-large");
    expect(routeNoticeCode(new DomainError(ROUTE_MESSAGES.planBadDate))).toBe("plan-bad-date");
  });
  it("has words for each code, and none ends with a raw error", () => {
    for (const code of ["plan-day-changed", "plan-closed", "plan-too-large", "plan-bad-date"]) {
      expect(ROUTE_ERROR_NOTICES[code]?.text).toBeTruthy();
      expect(ROUTE_ERROR_NOTICES[code]?.ok).toBe(false);
    }
  });
});
```

(If `DomainError` and `ROUTE_MESSAGES` are imported differently elsewhere in the admin app, follow that.)

- [ ] **Step 2: Run and see it fail.** `npm.cmd run test -w @ace/admin -- src/lib/route-notice.test.ts`. Expected: FAIL.

- [ ] **Step 3: Extend `lib/route-notice.ts`.** In `routeNoticeCode`'s `DomainError` message switch add the four cases returning `"plan-day-changed"`, `"plan-closed"`, `"plan-too-large"`, `"plan-bad-date"` for `ROUTE_MESSAGES.planDayChanged`, `planClosed`, `planTooLarge`, `planBadDate`. In `ROUTE_ERROR_NOTICES` add (all `ok: false`):
  - `plan-day-changed`: "The day changed. Plan it again."
  - `plan-closed`: "That day can no longer be planned."
  - `plan-too-large`: "That day is too large to plan: at most 6 teams and 20 stops a team."
  - `plan-bad-date`: "Choose a date."

- [ ] **Step 4: Run the notice tests.** Expected: PASS.

- [ ] **Step 5: The action** `routes/day/actions.ts`:

```ts
"use server";

import { redirect } from "next/navigation";
// plus the imports copied from ../actions.ts: requireStaff, toActor, MANAGEMENT, inTx, applyDayOrder, routeNoticeCode ...

/** Applies the suggested order the page posted. The server plans the day again and refuses a day that changed. */
export async function applyOrderAction(formData: FormData): Promise<void> {
  const actor = await toActor(await requireStaff(MANAGEMENT));
  const date = String(formData.get("date") ?? "");
  let code = "applied";
  try {
    const orders: unknown = JSON.parse(String(formData.get("orders") ?? "[]"));
    await inTx((tx) => applyDayOrder(tx, actor, { date, orders: orders as never }));
  } catch (error) {
    code = routeNoticeCode(error);
  }
  redirect(`/jobs/routes/day?date=${encodeURIComponent(date)}&notice=${code}`);
}
```

Follow the way `routes/actions.ts` (7a) turns a caught error into a notice code and treats a `ForbiddenError` (copy it exactly; do not rethrow raw errors to the page). Do not put the `JSON.parse` failure message in the URL: it becomes the code `cannot`. `applyDayOrder` validates the shape itself (`applySchema`).

- [ ] **Step 6: The page** `routes/day/page.tsx`. `export const maxDuration = 120;`. Behaviour:
  1. `staff = await requireStaff(MANAGEMENT)`, `actor = await toActor(staff)`, `today = todaySA()`.
  2. The day comes from `?date=`: use it when it is a valid `YYYY-MM-DD` date, else tomorrow (`addDays(today, 1)`).
  3. `const result = await planDay(getDb(), actor, date)` (reads only, so no transaction).
  4. Render: a back link to `/jobs/routes`; the heading **"Plan a day"**; a GET form with a date input (`name="date"`, `min` today, default the chosen date) and a **"Show the plan"** button; the notice from `?notice=` (success `applied`: "The order is applied. The week board and the teams' days follow it."; the error codes from `ROUTE_ERROR_NOTICES`; build it the way the 7a page builds its `Notice`).
  5. When `result.day.closed === "past"`: "That day has passed." When `"started"`: "Work on that day has already started, so it can no longer be planned." Stop there.
  6. When `result.problem === "no-base"`: "The base is not on the map yet." with a link to `/settings/routes`. When `"too-many-teams"` or `"too-many-stops"`: "That day is too large to plan: at most 6 teams and 20 stops a team." Stop there.
  7. When `result.day.leftOut` is not empty: a warning list "Not in this plan" with, per item, `{customerName}, {label}` and the reason in words: `no-location` is "needs a location" (link to `/jobs/routes`), `no-travel-times` is "needs travel times" (link to `/jobs/routes`).
  8. When the day has no stops: "There are no planned visits on that day."
  9. Otherwise two columns (stacked on a phone), **"Today's order"** and **"Suggested order"**, each rendered by `PlanView`. When `suggestion.improved` is false the second column is replaced by the line "The current order is already the best this planner found." When improved, under the second column show the comparison line (finish time difference, driving difference, waiting difference in minutes, using "earlier"/"later" and "less"/"more") and the apply form: a `<form action={applyOrderAction}>` with `<input type="hidden" name="date" value={date}>`, `<input type="hidden" name="orders" value={JSON.stringify(nonEmptyOrders)}>` (the suggested orders with at least one stop, as `{ teamId, stopIds }`), and `<PendingButton label="Apply this order" pendingLabel="Applying..." />`; next to it a link **"Discard"** back to `/jobs/routes/day?date={date}` that writes nothing. A line explains: "Applying renumbers this day and sets the standing order of the rounds, so later weeks follow. Other days of the same teams may need planning again."
  10. When `suggestion.capped`: a small note "The search stopped early on a large day; the order shown is the best found so far."

- [ ] **Step 7: `plan-view.tsx`** (server component) `PlanView({ title, plan, day })`:
  - Totals line: **Finish** `clockOf(plan.finishSec)`, **Bakkie driving** `Math.round(plan.driveSeconds / 60)` min, **Team waiting** `Math.round(plan.waitSeconds / 60)` min.
  - Warnings (a red or amber box as the other pages do): for each `plan.infeasible` item `{stop label}: {reason}` with reasons **"would finish after its time window"** (`after-window`), **"has no drive time between the places"** (`no-route`), **"could not be fitted in"** (`stuck`); and, when `plan.overDay`, **"The day runs longer than the working day."**
  - Per team (in `day.teams` order, only teams with stops): the team name and its ordered stops, each `{index}. {customer}, {label}` with `(joint)` after a joint stop and the window text when present. Stop labels and customers come from `day.stops.get(id)`.
  - The timeline: `timelineLines(plan, { stop: (id) => `${info.customerName}, ${info.label}`, team: (id) => team name }, day.settings.dayStartMinute)`, one row per line with `clockOf(line.atSec)` in front.
  - The tour link: `const ids = bakkieStopIds(plan)`, `const tour = tourLink(day.baseAddress!, ids.map((id) => day.stops.get(id)!.address))`, an anchor **"Open the bakkie's tour in Google Maps"** (`href={tour.url}`, `target="_blank"`, `rel="noopener noreferrer"`), and when `tour.shown < tour.total` the line `The link shows the first {tour.shown} of {tour.total} stops.` This is a plain link: no lookup, no cost.

- [ ] **Step 8: Links.** On the 7a Routes page add a link **"Plan a day"** to `/jobs/routes/day` near its heading, and on the board page (`(staff)/jobs/page.tsx`) add a secondary button **"Plan a day"** to `/jobs/routes/day` next to the existing "Routes" button.

- [ ] **Step 9: Check.** `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test -w @ace/admin`, `npx prettier --check --end-of-line auto` on the files. Do not start the dev server or run `next build` here; the controller checks the page in a real browser.

- [ ] **Step 10: Commit.**

```bash
git add "apps/admin/src/app/(staff)/jobs/routes" "apps/admin/src/app/(staff)/jobs/page.tsx" apps/admin/src/lib/route-notice.ts apps/admin/src/lib/route-notice.test.ts
git commit -m "Route day plan: the Plan page, side by side, with Apply and Discard

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Notes and final checks

**Files:**
- Modify: `docs/ARCHITECTURE.md`

- [ ] **Step 1: Write the notes.** Add a section **"Module 7b: Day plan"** after the "Module 7a: Route places" section, in the same style, covering: the two ticks and the joint visit (one visit under the lead team, shown in every active team's column and day); the planner files (`plan.ts`, `plan-search.ts`, `plan-text.ts`: pure and server-only like the rest of the routes barrel), its rules in six short lines (one bakkie, earliest arrival wins, drops before collects on a tie, stays-on drops last, joint stops start when everyone is there, windows wait or make the plan infeasible); `readPlanDay`, `planDay`, `applyDayOrder` (re-plans under the property, team, round and visit locks, refuses a changed day with "The day changed. Plan it again.", writes positions only, never through `updateRound`); the phone (the gate binds crew and handed-over phones, not the office; `getDayList` returns `locked`, `joint` and `next`; guidance is simulated from the current order, nothing is saved); the numbering of joint stops (`numberDay`). Update the roadmap row for Module 7 to say 7a and 7b are done and 7c (moves) remains. Add to the go-live list: apply migration `20261212120000_route_day_plan` before this stage deploys.

  Known limits to list: a joint stop sits in other teams' days by its position number, so editing a round or moving a visit by hand can shift it until the day is planned again; apply order changes only this day's visits and the rounds' standing position, so other already-made days of the same teams keep their old order until planned; visits without a position or travel times are left out of the plan and keep their old positions; the search is a deterministic local search, good but not optimal; the time on site and walking times are estimates; the guidance on the phone is simulated from day start times and is not live.

- [ ] **Step 2: Whole-repo checks.** Make sure no dev server is running, then run: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test`, `npm.cmd run build` (builds both apps), and `npx prettier --check --end-of-line auto docs/ARCHITECTURE.md` plus every file changed in this stage (`git diff --name-only main...HEAD` lists them; leave out the owner's two files). Expected: all pass. Report the test counts.

- [ ] **Step 3: Commit.**

```bash
git add docs/ARCHITECTURE.md
git commit -m "Route day plan: architecture notes and go-live step

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## Self-review (done by the plan's author)

**Spec coverage (7b section and cross-cutting):**
- Rounds `allTeams` and `bakkieStays`, off by default: Task 1. One visit under the lead team, shown in every team's column on the board and day: Tasks 7 and 8; counts as completed for other teams when the lead completes: the gate reads the joint visit's own status (Task 8). Planner never changes a joint round's team: the search only reorders (Task 3).
- The planner as a pure function, simulation rules, search with deterministic order, strictly-better rule, limits of 6 teams and 20 stops: Tasks 2 and 3. Infeasible stops named: Tasks 2, 4 and 10.
- What is planned (tomorrow on, today only before anything started, planned visits only, no position left out and listed, order only): Task 5 (`closed`, `PLAN_STATUSES`, `leftOut`), Task 6.
- Pages: day picker, current and suggested side by side with timelines and totals, warnings, Maps link, Apply (same locking, sets rounds' standing positions, logged), Discard: Tasks 6 and 10.
- Team phone: order shown, job opens only after the earlier ones (server-checked in `arrive` and `markNotDone`), next-stop card with customer, address, Map, window and how, no card detail without positions, no new sign-in, crew cannot reorder: Tasks 8 and 9.
- Roles, audit `route.plan_applied`, concurrency refusal text, failures in plain words: Tasks 6 and 10. No new packages, no Google call: Global Constraints.
- Testing: unit tests for every pure module; database tests for the column, loader, plan and apply, board and day list; the real-browser check at phone and desktop size is done by the controller after Task 11.

**Placeholder scan:** no "TBD" or "implement later". Places where the real code must be read first are named (the card fields in `getWeekBoard`, the crew helpers in `work.db.test.ts`, the 7a page imports, the `Db` import line) and each says exactly what to copy.

**Type consistency:** `TeamOrder`, `PlanInput`, `DayPlan`, `Suggestion`, `PlanDay`, `PlanStopInfo`, `numberDay`, `readPlanDay`, `stepGuidance`, `DayListVisit.joint` (`"LEAD" | "OTHER" | null`) and `VisitCard.joint` use the same names in every task that mentions them. Stop ids are visit ids everywhere (`PlanStop.id`, `PlanStopInfo.id`, `TeamOrder.stopIds`, the apply form).
