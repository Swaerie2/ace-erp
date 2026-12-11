# Route optimization, stage 7a (Places) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record where properties are and how long it takes to get between them: map positions found by Google, saved drive and walk times, allowed weekdays and a time window on each property, route settings, and the owner's Routes pages. Nothing changes in how days run.

**Architecture:** A new core module `packages/core/src/routes/` holds pure helpers (distance, coordinate parsing, walkable rule, time on site), a `MapsProvider` interface with a fake and a Google implementation (plain `fetch`), a monthly usage cap, route settings, location lookups, a travel-time cache and walk overrides. Property restrictions extend the existing property form and schema. The staff app gets a Routes page (managers and owner) and a Route settings page (owner). One migration adds the columns and tables.

**Tech Stack:** Next.js 16 (App Router, server actions), React 19, TypeScript strict, Prisma 7 with `@prisma/adapter-pg`, Supabase Postgres, zod 4, vitest, Tailwind 4. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-11-route-optimization-design.md` (section "7a: Places" and "Cross-cutting"). This plan covers stage 7a only. Stages 7b and 7c get their own plans.

## Global Constraints

- **Roles:** every Routes page and action is for `MANAGEMENT` (owner and manager). The Route settings page and saving settings are `OWNER_ONLY`. Crew and handed-over phones reach none of it. Every core function that touches data calls `assertRole(actor, ...)` as its first line (the few internal helpers that do not are not exported from the barrel, and say so).
- **Google is called from the server only.** The key is `GOOGLE_MAPS_API_KEY` in the server's environment. It is never put in the browser, in git, in a log, in an audit line or in an error message. No new packages: use the platform `fetch`.
- **Lookups only on a button press** (never on a page view, never on save). A save of an address only marks the property for lookup (`locationStatus` back to `NONE`). Every Google call first reserves its count against the monthly cap (`maps_usage`) and is refused with a plain message at the cap.
- **Staff only.** Positions, travel times, walk overrides, usage and settings are never readable by the portal login. The portal role gets no grant on any new table or new property column, and the frozen portal rights test (`EXPECTED_PORTAL_GRANTS`) must still match exactly without edits.
- **Privacy (POPIA):** latitude, longitude, location status and located time are wiped by `anonymiseCustomer`; travel times and walk overrides involving the customer's properties are deleted by it. The privacy coverage test classifies every new property column.
- **Made-up data only** in tests, fixtures and samples: names "ZZ E2E ...", emails `@example.com`, phone `082 000 0000`, addresses like "12 Made Up Street". No real address or coordinates of a real client in git. Tests never call Google: they use the fake provider or an injected fake `fetch`.
- **Migration:** the migration is written and committed but NOT applied. The controller shows the SQL to the owner and applies it only after the owner says yes. Database tests (`*.db.test.ts`) can only run after that.
- **UI copy:** plain words, no em dashes. Pages follow the patterns of the existing `(staff)/jobs` and `(staff)/settings/jobs` pages.
- **Commits** end with a blank line and `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Stage files by explicit path. The files `.prettierrc.json` (modified) and `.gitattributes` (untracked) at the repo root belong to another task: never stage or change them.
- **Windows:** run npm as `npm.cmd` (or use Git Bash). Format check for changed files: `npx prettier --check --end-of-line auto <files>`; fix with `--write --end-of-line auto`. Never run `next build` while a dev server runs.
- **Run tests:** unit: `npm.cmd run test -w @ace/core -- <path>`; database: `npm.cmd run test:db -w @ace/core -- <path relative to packages/core/src, e.g. routes/db-protection.db.test.ts>` (development database, every test rolls back).

## File structure

Create (all under `packages/core/src/routes/` unless noted):

| File | Responsibility |
| --- | --- |
| `labels.ts` | Constants and labels (location statuses, defaults, the `base` node name) and the time helpers `minutesToTime` / `timeToMinutes`. Pure, no imports of Node or the database. |
| `geo.ts` | Pure: `haversineMeters`, `parseCoordinates` (plain pair or a full Google Maps link), the walkable rule. |
| `on-site.ts` | Time on site: pure `onSiteMinutes` and the database read `learnedOnSiteMinutes`. |
| `maps.ts` | `MapsProvider` interface, `MapsError`, the fake provider, the Google provider, `getMapsProvider`. |
| `usage.ts` | `reserveLookups` (atomic monthly cap) and `getUsage`. |
| `schemas.ts` | zod form schema and parser for the route settings. |
| `settings.ts` | Read and save the route settings; find or place the base. |
| `locations.ts` | The places list, Find locations (all or one), place by hand. |
| `travel.ts` | Missing or stale travel pairs, fetching them in batches, saving them, reading them back, status. |
| `walk.ts` | Walk overrides (set, clear, list). |
| `index.ts` | The barrel (exports only functions that check the role). |
| `*.test.ts`, `*.db.test.ts` | Unit and database tests next to each file. |
| `packages/core/prisma/migrations/20261211120000_route_places/migration.sql` | The migration (not applied by the implementer). |
| `apps/admin/src/app/(staff)/jobs/routes/page.tsx`, `actions.ts`, `place-forms.tsx` | The Routes page and its actions. |
| `apps/admin/src/app/(staff)/settings/routes/page.tsx`, `actions.ts`, `settings-form.tsx` | The owner's Route settings page. |

Modify: `packages/core/prisma/schema.prisma`; `packages/core/src/index.ts` (export the routes barrel); `packages/core/src/customers/{schemas,mappers,properties,store,privacy}.ts` and their tests (`privacy-coverage.test.ts`, `privacy.db.test.ts`, `contacts-properties.db.test.ts`); `apps/admin/src/app/(staff)/customers/_components/property-fields.tsx` and the customer property tab files; `apps/admin/src/app/(staff)/jobs/page.tsx` and `apps/admin/src/app/(staff)/layout.tsx` (links); `.env.example`; `docs/ARCHITECTURE.md`.

---

### Task 1: Data and privacy

**Files:**
- Modify: `packages/core/prisma/schema.prisma`
- Create: `packages/core/prisma/migrations/20261211120000_route_places/migration.sql`
- Create: `packages/core/src/routes/db-protection.db.test.ts`
- Modify: `packages/core/src/customers/privacy-coverage.test.ts`, `packages/core/src/customers/privacy.ts`, `packages/core/src/customers/store.ts`, `packages/core/src/customers/privacy.db.test.ts`

**Interfaces:**
- Produces (Prisma models used by later tasks): `routeSettings` (singleton, id `"singleton"`), `travelTime` (`@@id([fromNode, toNode, mode])`), `walkOverride` (`@@id([propertyAId, propertyBId])`, `propertyAId < propertyBId`), `mapsUsage` (`@@id([month, kind])`), enums `LocationStatus`, `TravelMode`, `MapsUsageKind`; new `Property` fields `latitude`, `longitude`, `locationStatus`, `locatedAt`, `allowedWeekdays`, `windowStartMinute`, `windowEndMinute`.

- [ ] **Step 1: Edit the schema.** In `schema.prisma`, add these enums (near the other enums) and models (after `JobSettings`), and the new fields and relations on `Property`.

```prisma
/// Module 7: where a property's map position came from.
enum LocationStatus {
  NONE
  FOUND
  NOT_FOUND
  MANUAL
}

enum TravelMode {
  DRIVE
  WALK
}

enum MapsUsageKind {
  GEOCODE
  ROUTE_PAIRS
}

/// Module 7: the owner's route settings. One row (id "singleton"); no row means the defaults.
model RouteSettings {
  id                   String    @id @default("singleton")
  /// Where every team's day starts and ends. Typed by the owner; its position is looked up on request.
  baseAddress          String?
  baseLatitude         Float?
  baseLongitude        Float?
  baseLocatedAt        DateTime?
  /// Minutes after midnight (450 is 07:30).
  dayStartMinute       Int       @default(450)
  /// Working day including driving, in minutes.
  dayLengthMinutes     Int       @default(480)
  defaultOnSiteMinutes Int       @default(60)
  walkLimitMeters      Int       @default(1000)
  maxMoveSuggestions   Int       @default(10)
  /// Monthly caps on Google lookups: address lookups, and drive or walk time pairs.
  geocodeCapPerMonth   Int       @default(500)
  pairCapPerMonth      Int       @default(20000)
  updatedAt            DateTime  @updatedAt
  updatedById          String?

  @@map("route_settings")
}

/// Module 7: a saved travel time between two places. A place is a property id or the word "base".
/// A row is stale when either end's position changed after `fetchedAt`.
model TravelTime {
  fromNode  String
  toNode    String
  mode      TravelMode
  seconds   Int
  meters    Int
  fetchedAt DateTime

  @@id([fromNode, toNode, mode])
  @@index([toNode])
  @@map("travel_times")
}

/// Module 7: staff say two properties are (or are never) walkable from one to the other. The smaller id is A.
model WalkOverride {
  propertyAId String   @db.Uuid
  propertyBId String   @db.Uuid
  walkable    Boolean
  updatedAt   DateTime @updatedAt
  updatedById String?

  propertyA Property @relation("WalkOverrideA", fields: [propertyAId], references: [id], onDelete: Restrict)
  propertyB Property @relation("WalkOverrideB", fields: [propertyBId], references: [id], onDelete: Restrict)

  @@id([propertyAId, propertyBId])
  @@index([propertyBId])
  @@map("walk_overrides")
}

/// Module 7: how many Google lookups were asked for in a month (South African calendar month, "2099-06").
model MapsUsage {
  month String
  kind  MapsUsageKind
  count Int           @default(0)

  @@id([month, kind])
  @@map("maps_usage")
}
```

In `model Property`, after `isComplex` add:

```prisma
  /// Module 7: the map position, found from the address or placed by hand. Staff only. Cleared on anonymise.
  latitude          Float?
  longitude         Float?
  locationStatus    LocationStatus @default(NONE)
  locatedAt         DateTime?
  /// Module 7: weekdays visits may happen on (same names as preferredDay). Empty means any day.
  allowedWeekdays   String[]       @default([])
  /// Module 7: no earlier than / finished by, minutes after midnight. Both or neither.
  windowStartMinute Int?
  windowEndMinute   Int?
```

and with the other relations on `Property` add:

```prisma
  walkOverridesA WalkOverride[] @relation("WalkOverrideA")
  walkOverridesB WalkOverride[] @relation("WalkOverrideB")
```

- [ ] **Step 2: Validate and generate.**

Run: `npm.cmd run db:validate -w @ace/core` then `npm.cmd run db:generate -w @ace/core`
Expected: "The schema ... is valid" and the client is generated with `routeSettings`, `travelTime`, `walkOverride`, `mapsUsage` on the client.

- [ ] **Step 3: Write the migration SQL.** From `packages/core` (Git Bash):

```bash
cd packages/core
mkdir -p prisma/migrations/20261211120000_route_places
OLD=$(mktemp -d)
git show HEAD:packages/core/prisma/schema.prisma > "$OLD/old.prisma"
npx prisma migrate diff --from-schema "$OLD/old.prisma" --to-schema prisma/schema.prisma --script > prisma/migrations/20261211120000_route_places/migration.sql
```

If `--from-schema` is rejected, run `npx prisma migrate diff --help` and use the flag it names for "from a schema file". Expected: the file contains three `CREATE TYPE`, `ALTER TABLE "properties" ADD COLUMN` for the seven columns, `CREATE TABLE` for the four tables, indexes and the two foreign keys, and nothing else (no change to existing columns). Then append this block to the end of the file:

```sql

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
```

- [ ] **Step 4: Write the database protection test** `packages/core/src/routes/db-protection.db.test.ts`.

```ts
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { makeJobProperty } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";

// Database protections for Module 7 stage 7a. These need the 20261211120000_route_places migration applied.

const TABLES = ["route_settings", "travel_times", "walk_overrides", "maps_usage"];
const NEW_PROPERTY_COLUMNS = [
  "latitude",
  "longitude",
  "locationStatus",
  "locatedAt",
  "allowedWeekdays",
  "windowStartMinute",
  "windowEndMinute",
];

type Tx = Prisma.TransactionClient;

/** The write is refused by the database rule with this name. */
async function refusedBy(name: string, run: (tx: Tx) => Promise<unknown>) {
  await expect(
    withRollback(async (tx) => {
      await run(tx);
    }),
  ).rejects.toThrow(name);
}

describe.skipIf(!dbTestsEnabled)("route places database protections", () => {
  it("has row level security on for every route table", async () => {
    await withRollback(async (tx) => {
      const rls = await tx.$queryRaw<{ relname: string; relrowsecurity: boolean }[]>`
        select relname, relrowsecurity from pg_class
        where relnamespace = 'public'::regnamespace and relname in (${Prisma.join(TABLES)})`;
      expect(rls.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
      for (const row of rls) expect(row.relrowsecurity, row.relname).toBe(true);
    });
  });

  it("gives the public roles and the portal login nothing on the route tables or the new property columns", async () => {
    await withRollback(async (tx) => {
      for (const role of ["anon", "authenticated", "ace_portal"]) {
        for (const table of TABLES) {
          for (const p of ["select", "insert", "update", "delete"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_table_privilege(${role}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on ${table}`).toBe(false);
          }
          for (const p of ["select", "insert", "update"]) {
            const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
              select has_any_column_privilege(${role}, ${table}, ${p}) as allowed`;
            expect(row?.allowed, `${role} ${p} on a column of ${table}`).toBe(false);
          }
        }
        for (const column of NEW_PROPERTY_COLUMNS) {
          const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
            select has_column_privilege(${role}, 'properties', ${column}, 'select') as allowed`;
          expect(row?.allowed, `${role} select on properties.${column}`).toBe(false);
        }
      }
    });
  });

  it("keeps the route settings to one row with sane ranges", async () => {
    await refusedBy("route_settings_singleton", (tx) =>
      tx.routeSettings.create({ data: { id: "other" } }),
    );
    await refusedBy("route_settings_ranges", (tx) =>
      tx.routeSettings.create({ data: { id: "singleton", dayLengthMinutes: 10 } }),
    );
    await refusedBy("route_settings_base_pair", (tx) =>
      tx.routeSettings.create({ data: { id: "singleton", baseLatitude: -26.2 } }),
    );
    await withRollback(async (tx) => {
      await tx.routeSettings.deleteMany({});
      const row = await tx.routeSettings.create({ data: { id: "singleton" } });
      expect(row).toMatchObject({
        dayStartMinute: 450,
        dayLengthMinutes: 480,
        defaultOnSiteMinutes: 60,
        walkLimitMeters: 1000,
        maxMoveSuggestions: 10,
        geocodeCapPerMonth: 500,
        pairCapPerMonth: 20000,
      });
    });
  });

  it("refuses a position that is half given or out of range, and a status that does not match", async () => {
    await refusedBy("properties_location_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({ where: { id: propertyId }, data: { latitude: -26.2 } });
    });
    await refusedBy("properties_location_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: propertyId },
        data: { latitude: 95, longitude: 28.1, locationStatus: "FOUND" },
      });
    });
    await refusedBy("properties_location_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: propertyId },
        data: { latitude: -26.2, longitude: 28.1 },
      });
    });
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      const row = await tx.property.update({
        where: { id: propertyId },
        data: { latitude: -26.2, longitude: 28.1, locationStatus: "MANUAL", locatedAt: new Date() },
      });
      expect(row.locationStatus).toBe("MANUAL");
    });
  });

  it("refuses a time window with one end, a backwards window, and unknown weekdays", async () => {
    await refusedBy("properties_window_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({ where: { id: propertyId }, data: { windowStartMinute: 840 } });
    });
    await refusedBy("properties_window_pair", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({
        where: { id: propertyId },
        data: { windowStartMinute: 900, windowEndMinute: 840 },
      });
    });
    await refusedBy("properties_allowed_weekdays", async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await tx.property.update({ where: { id: propertyId }, data: { allowedWeekdays: ["Funday"] } });
    });
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      const row = await tx.property.update({
        where: { id: propertyId },
        data: { allowedWeekdays: ["Tuesday", "Thursday"], windowStartMinute: 840, windowEndMinute: 1020 },
      });
      expect(row.allowedWeekdays).toEqual(["Tuesday", "Thursday"]);
    });
  });

  it("keeps walk overrides in id order and travel times and usage non-negative", async () => {
    await refusedBy("walk_overrides_order", async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      const [low, high] = [a.propertyId, b.propertyId].sort();
      await tx.walkOverride.create({
        data: { propertyAId: high!, propertyBId: low!, walkable: true },
      });
    });
    await refusedBy("travel_times_non_negative", (tx) =>
      tx.travelTime.create({
        data: { fromNode: "base", toNode: "x", mode: "DRIVE", seconds: -1, meters: 0, fetchedAt: new Date() },
      }),
    );
    await refusedBy("maps_usage_non_negative", (tx) =>
      tx.mapsUsage.create({ data: { month: "2099-06", kind: "GEOCODE", count: -1 } }),
    );
  });
});
```

- [ ] **Step 5: Classify the new property columns in the privacy coverage test.** In `privacy-coverage.test.ts`, add to the `PROPERTY` record (after `preferredDay`):

```ts
  latitude: "scrubbed",
  longitude: "scrubbed",
  locationStatus: "kept: enum, set back to NONE by the scrub",
  locatedAt: "scrubbed",
  allowedWeekdays: "kept: days of the week, not personal",
  windowStartMinute: "kept: a time of day, not personal",
  windowEndMinute: "kept: a time of day, not personal",
```

Run: `npm.cmd run test -w @ace/core -- customers/privacy-coverage.test.ts`
Expected: PASS (it fails first if a column is left out, so run it before this edit too and see it list the seven names).

- [ ] **Step 6: Scrub on anonymise.** In `privacy.ts`, in the `store.property.updateMany` data for the customer's properties add `latitude: null, longitude: null, locationStatus: "NONE", locatedAt: null`. Directly after that `updateMany`, add (inside the same function, same transaction):

```ts
  const propertyIds = (
    await store.property.findMany({ where: { customerId: id }, select: { id: true } })
  ).map((p) => p.id);
  // Saved travel times and walk overrides say where the property is, so they go too.
  await store.travelTime.deleteMany({
    where: { OR: [{ fromNode: { in: propertyIds } }, { toNode: { in: propertyIds } }] },
  });
  await store.walkOverride.deleteMany({
    where: { OR: [{ propertyAId: { in: propertyIds } }, { propertyBId: { in: propertyIds } }] },
  });
```

In `customers/store.ts`, add `| "travelTime"` and `| "walkOverride"` to the `Store` `Pick<Db, ...>` list.

- [ ] **Step 7: Prove the scrub in the database test.** In `customers/privacy.db.test.ts`, add a test that follows the pattern of the file's existing anonymise tests (read them first and reuse their customer helper and the `anonymiseCustomer` call exactly as they do). It must: make a customer with two properties; set one property's `latitude -26.2, longitude 28.1, locationStatus "FOUND", locatedAt now, allowedWeekdays ["Tuesday"], windowStartMinute 840, windowEndMinute 1020`; create two `travelTime` rows (`base` to that property, that property to the other property, mode `DRIVE`, `seconds 600`, `meters 5000`, `fetchedAt now`) and one `walkOverride` between the two properties (ids in sorted order); anonymise; then assert for both properties `latitude`, `longitude`, `locatedAt` are `null` and `locationStatus` is `"NONE"`; the kept property fields `allowedWeekdays` (`["Tuesday"]`) and the window are unchanged; and `tx.travelTime.count({ where: { OR: [{ fromNode: { in: ids } }, { toNode: { in: ids } }] } })` and `tx.walkOverride.count()` for those ids are `0`.

- [ ] **Step 8: Typecheck and unit tests (no database yet).**

Run: `npm.cmd run typecheck -w @ace/core` then `npm.cmd run test -w @ace/core`
Expected: PASS. The `*.db.test.ts` files are skipped without `ACE_DB_TESTS`.

- [ ] **Step 9: Format and commit.** Do NOT apply the migration.

```bash
npx prettier --write --end-of-line auto packages/core/src/routes/db-protection.db.test.ts packages/core/src/customers/privacy.ts packages/core/src/customers/store.ts packages/core/src/customers/privacy-coverage.test.ts packages/core/src/customers/privacy.db.test.ts
git add packages/core/prisma/schema.prisma packages/core/prisma/migrations/20261211120000_route_places/migration.sql packages/core/src/routes/db-protection.db.test.ts packages/core/src/customers/privacy.ts packages/core/src/customers/store.ts packages/core/src/customers/privacy-coverage.test.ts packages/core/src/customers/privacy.db.test.ts
git commit -m "Route places: schema, migration, protections and privacy scrub

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

**Controller note (not for the implementer):** after this task, show `migration.sql` to the owner and wait for a yes; then `npm.cmd run db:deploy -w @ace/core`, then run `npm.cmd run test:db -w @ace/core -- routes/db-protection.db.test.ts customers/privacy.db.test.ts customers/privacy-coverage.test.ts quotes/portal-role.db.test.ts` and expect all PASS.

---

### Task 2: Distance, coordinates and the walkable rule (pure)

**Files:**
- Create: `packages/core/src/routes/labels.ts`, `packages/core/src/routes/labels.test.ts`
- Create: `packages/core/src/routes/geo.ts`, `packages/core/src/routes/geo.test.ts`

**Interfaces:**
- Produces from `labels.ts`: `LOCATION_STATUSES`, `type LocationStatusValue`, `LOCATION_STATUS_LABELS`, `ROUTE_DEFAULTS`, `BASE_NODE` (`"base"`), `minutesToTime(minutes: number | null | undefined): string`, `timeToMinutes(text: string): number | null`.
- Produces from `geo.ts`: `type Coord = { lat: number; lng: number }`, `haversineMeters(a: Coord, b: Coord): number`, `parseCoordinates(input: string): Coord | null`, `WALK_PREFILTER_FACTOR` (1.5), `needsWalkLookup(straightMeters: number, limitMeters: number): boolean`, `isWalkable(input: { walkMeters: number | null; limitMeters: number; override: boolean | null }): boolean`, `walkSecondsEstimate(straightMeters: number): number`.

- [ ] **Step 1: Write the failing tests.** `labels.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { BASE_NODE, minutesToTime, ROUTE_DEFAULTS, timeToMinutes } from "./labels";

describe("route labels", () => {
  it("turns minutes after midnight into HH:MM and back", () => {
    expect(minutesToTime(450)).toBe("07:30");
    expect(minutesToTime(0)).toBe("00:00");
    expect(minutesToTime(1020)).toBe("17:00");
    expect(minutesToTime(null)).toBe("");
    expect(minutesToTime(undefined)).toBe("");
    expect(timeToMinutes("07:30")).toBe(450);
    expect(timeToMinutes("7:05")).toBe(425);
    expect(timeToMinutes("23:59")).toBe(1439);
  });

  it("refuses times that are not a time of day", () => {
    for (const bad of ["", "24:00", "12:60", "7", "07-30", "ab:cd", "12:5"]) {
      expect(timeToMinutes(bad), bad).toBeNull();
    }
  });

  it("holds the agreed defaults", () => {
    expect(ROUTE_DEFAULTS).toEqual({
      dayStartMinute: 450,
      dayLengthMinutes: 480,
      defaultOnSiteMinutes: 60,
      walkLimitMeters: 1000,
      maxMoveSuggestions: 10,
      geocodeCapPerMonth: 500,
      pairCapPerMonth: 20000,
    });
    expect(BASE_NODE).toBe("base");
  });
});
```

`geo.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  haversineMeters,
  isWalkable,
  needsWalkLookup,
  parseCoordinates,
  walkSecondsEstimate,
} from "./geo";

describe("haversineMeters", () => {
  it("is zero for the same place", () => {
    expect(haversineMeters({ lat: -26.2, lng: 28.1 }, { lat: -26.2, lng: 28.1 })).toBe(0);
  });

  it("measures a tenth of a degree of longitude at this latitude as about 9.99 km", () => {
    const d = haversineMeters({ lat: -26.2, lng: 28.0 }, { lat: -26.2, lng: 28.1 });
    expect(Math.abs(d - 9989)).toBeLessThan(60);
  });

  it("is the same in both directions", () => {
    const a = { lat: -26.1, lng: 28.05 };
    const b = { lat: -26.25, lng: 28.2 };
    expect(haversineMeters(a, b)).toBeCloseTo(haversineMeters(b, a), 6);
  });
});

describe("parseCoordinates", () => {
  it("reads a plain latitude and longitude", () => {
    expect(parseCoordinates("-26.2041, 28.0473")).toEqual({ lat: -26.2041, lng: 28.0473 });
    expect(parseCoordinates("  -26.2041 28.0473 ")).toEqual({ lat: -26.2041, lng: 28.0473 });
    expect(parseCoordinates("-26.2;28.0")).toEqual({ lat: -26.2, lng: 28.0 });
  });

  it("reads a full Google Maps link, preferring the place pin over the view centre", () => {
    expect(
      parseCoordinates("https://www.google.com/maps/place/Made+Up/@-26.3,28.3,17z/data=!3d-26.2041!4d28.0473"),
    ).toEqual({ lat: -26.2041, lng: 28.0473 });
    expect(parseCoordinates("https://www.google.com/maps/@-26.2041,28.0473,15z")).toEqual({
      lat: -26.2041,
      lng: 28.0473,
    });
    expect(parseCoordinates("https://www.google.com/maps?q=-26.2041,28.0473")).toEqual({
      lat: -26.2041,
      lng: 28.0473,
    });
    expect(parseCoordinates("https://maps.google.com/?ll=-26.2041%2C28.0473")).toEqual({
      lat: -26.2041,
      lng: 28.0473,
    });
  });

  it("refuses a short link, an empty box, text and numbers out of range", () => {
    for (const bad of [
      "https://maps.app.goo.gl/AbCdEf123",
      "https://goo.gl/maps/AbCdEf123",
      "",
      "   ",
      "12 Made Up Street",
      "-96.2, 28.0",
      "-26.2, 190.0",
      "-26,2041; 28,0473",
    ]) {
      expect(parseCoordinates(bad), bad).toBeNull();
    }
  });
});

describe("walking", () => {
  it("only looks up a walk for pairs that could be within the limit", () => {
    expect(needsWalkLookup(1400, 1000)).toBe(true);
    expect(needsWalkLookup(1500, 1000)).toBe(true);
    expect(needsWalkLookup(1501, 1000)).toBe(false);
    expect(needsWalkLookup(10, 0)).toBe(false);
  });

  it("decides by the walking distance unless staff overrode it", () => {
    expect(isWalkable({ walkMeters: 900, limitMeters: 1000, override: null })).toBe(true);
    expect(isWalkable({ walkMeters: 1000, limitMeters: 1000, override: null })).toBe(true);
    expect(isWalkable({ walkMeters: 1001, limitMeters: 1000, override: null })).toBe(false);
    expect(isWalkable({ walkMeters: null, limitMeters: 1000, override: null })).toBe(false);
    expect(isWalkable({ walkMeters: 900, limitMeters: 0, override: null })).toBe(false);
    expect(isWalkable({ walkMeters: 5000, limitMeters: 1000, override: true })).toBe(true);
    expect(isWalkable({ walkMeters: 100, limitMeters: 1000, override: false })).toBe(false);
    expect(isWalkable({ walkMeters: null, limitMeters: 1000, override: true })).toBe(true);
  });

  it("estimates a walk of 1 km along the streets at about 13 minutes", () => {
    expect(walkSecondsEstimate(1000)).toBe(Math.round((1000 * 1.2) / (5000 / 3600)));
  });
});
```

- [ ] **Step 2: Run to verify they fail.** `npm.cmd run test -w @ace/core -- routes/labels.test.ts routes/geo.test.ts` Expected: FAIL (modules not found).

- [ ] **Step 3: Write `labels.ts`.**

```ts
// Constants and labels for route planning. Pure: no Node modules and no database code.

export const LOCATION_STATUSES = ["NONE", "FOUND", "NOT_FOUND", "MANUAL"] as const;
export type LocationStatusValue = (typeof LOCATION_STATUSES)[number];

export const LOCATION_STATUS_LABELS: Record<LocationStatusValue, string> = {
  NONE: "Not looked up yet",
  FOUND: "Found",
  NOT_FOUND: "Not found",
  MANUAL: "Placed by hand",
};

/** What the settings are before the owner changes anything. */
export const ROUTE_DEFAULTS = {
  /** 07:30, as minutes after midnight. */
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  defaultOnSiteMinutes: 60,
  walkLimitMeters: 1000,
  maxMoveSuggestions: 10,
  geocodeCapPerMonth: 500,
  pairCapPerMonth: 20000,
} as const;

/** The name the base has in the travel time table (a property is its id). */
export const BASE_NODE = "base";

/** 450 -> "07:30". Nothing -> "". */
export function minutesToTime(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "07:30" or "7:30" -> 450. Anything that is not a time of day -> null. */
export function timeToMinutes(text: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}
```

- [ ] **Step 4: Write `geo.ts`.**

```ts
// Distance, coordinate reading and the walkable rule. Pure.

export type Coord = { lat: number; lng: number };

const EARTH_RADIUS_METERS = 6_371_000;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Straight-line distance over the ground, in metres. */
export function haversineMeters(a: Coord, b: Coord): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

const inRange = (lat: number, lng: number): Coord | null =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng }
    : null;

const NUMBER = "(-?\\d{1,3}(?:\\.\\d+)?)";
/** In the order to try: the place pin, then the view centre, then a query. */
const LINK_PATTERNS = [
  new RegExp(`!3d${NUMBER}!4d${NUMBER}`),
  new RegExp(`@${NUMBER},${NUMBER}`),
  new RegExp(`[?&](?:q|ll|query|destination)=${NUMBER}(?:,|%2C)${NUMBER}`, "i"),
];
const PLAIN_PAIR = new RegExp(`^${NUMBER}\\s*(?:,|;|\\s)\\s*${NUMBER}$`);

/**
 * Reads "-26.2041, 28.0473" or a full Google Maps link that holds the position. A short link
 * (maps.app.goo.gl, goo.gl/maps) cannot be read without asking Google, so it gives null, as does
 * anything that is not a position in range.
 */
export function parseCoordinates(input: string): Coord | null {
  const text = input.trim();
  if (text === "" || text.length > 600) return null;
  if (/^https?:\/\//i.test(text)) {
    for (const pattern of LINK_PATTERNS) {
      const match = pattern.exec(text);
      if (match) return inRange(Number(match[1]), Number(match[2]));
    }
    return null;
  }
  const match = PLAIN_PAIR.exec(text);
  return match ? inRange(Number(match[1]), Number(match[2])) : null;
}

/** A walk is only worth looking up for pairs this many times the limit apart in a straight line. */
export const WALK_PREFILTER_FACTOR = 1.5;

export function needsWalkLookup(straightMeters: number, limitMeters: number): boolean {
  return limitMeters > 0 && straightMeters <= limitMeters * WALK_PREFILTER_FACTOR;
}

/** Staff's override wins; otherwise walkable when the walking distance is within the limit. */
export function isWalkable(input: {
  walkMeters: number | null;
  limitMeters: number;
  override: boolean | null;
}): boolean {
  if (input.override !== null) return input.override;
  return input.walkMeters !== null && input.limitMeters > 0 && input.walkMeters <= input.limitMeters;
}

/** A walk along the streets is about 20% longer than the straight line, at 5 km an hour. */
export function walkSecondsEstimate(straightMeters: number): number {
  return Math.round((straightMeters * 1.2) / (5000 / 3600));
}
```

- [ ] **Step 5: Run to verify they pass.** `npm.cmd run test -w @ace/core -- routes/labels.test.ts routes/geo.test.ts` Expected: PASS.

- [ ] **Step 6: Format and commit.**

```bash
npx prettier --write --end-of-line auto packages/core/src/routes/labels.ts packages/core/src/routes/labels.test.ts packages/core/src/routes/geo.ts packages/core/src/routes/geo.test.ts
git add packages/core/src/routes/labels.ts packages/core/src/routes/labels.test.ts packages/core/src/routes/geo.ts packages/core/src/routes/geo.test.ts
git commit -m "Route places: distance, coordinate reading and the walkable rule

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Restrictions on a property (allowed weekdays and a time window)

**Files:**
- Modify: `packages/core/src/routes/labels.ts`, `packages/core/src/routes/labels.test.ts` (add `describeRestrictions`)
- Modify: `packages/core/src/customers/schemas.ts`, `packages/core/src/customers/mappers.ts`, `packages/core/src/customers/store.ts` (`changedFields`), `packages/core/src/customers/properties.ts`
- Create: `packages/core/src/customers/property-restrictions.test.ts`, `packages/core/src/customers/changed-fields.test.ts`, `packages/core/src/customers/property-location.db.test.ts`
- Modify: `apps/admin/src/app/(staff)/customers/_components/property-fields.tsx` and the customer property tab files under `apps/admin/src/app/(staff)/customers/[id]/` (`properties-tab.tsx`, `property-form.tsx`)

**Interfaces:**
- Consumes: `timeToMinutes`, `minutesToTime` from Task 2.
- Produces: `describeRestrictions(allowedWeekdays: readonly string[], windowStartMinute: number | null, windowEndMinute: number | null): string | null`; `propertySchema` fields `allowDayMonday` ... `allowDaySunday` (checkboxes), `windowStart`, `windowEnd` (output minutes after midnight or undefined); `propertyData` returns `allowedWeekdays: string[]`, `windowStartMinute: number | null`, `windowEndMinute: number | null`; `changedFields` compares arrays by content; `updateProperty` puts the property back to `locationStatus: "NONE"` with no position when an address field changed.

- [ ] **Step 1: Write the failing tests.**

Add to `labels.test.ts` (import `describeRestrictions` too):

```ts
describe("describeRestrictions", () => {
  it("says nothing when there are no restrictions", () => {
    expect(describeRestrictions([], null, null)).toBeNull();
  });

  it("lists the days in week order and the window", () => {
    expect(describeRestrictions(["Thursday", "Tuesday"], 840, 1020)).toBe(
      "Tuesday, Thursday, 14:00 to 17:00",
    );
    expect(describeRestrictions(["Friday"], null, null)).toBe("Friday");
    expect(describeRestrictions([], 480, 660)).toBe("08:00 to 11:00");
  });
});
```

`customers/property-restrictions.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { propertyData } from "./mappers";
import { propertySchema } from "./schemas";

const base = { label: "ZZ E2E Main", addressLine1: "12 Made Up Street" };

describe("property restrictions", () => {
  it("collects the ticked weekdays in week order and the window in minutes", () => {
    const parsed = propertySchema.parse({
      ...base,
      allowDayThursday: "on",
      allowDayTuesday: "on",
      windowStart: "14:00",
      windowEnd: "17:00",
    });
    const data = propertyData(parsed);
    expect(data.allowedWeekdays).toEqual(["Tuesday", "Thursday"]);
    expect(data.windowStartMinute).toBe(840);
    expect(data.windowEndMinute).toBe(1020);
  });

  it("means any day and no window when nothing is given", () => {
    const data = propertyData(propertySchema.parse({ ...base, windowStart: "", windowEnd: "" }));
    expect(data.allowedWeekdays).toEqual([]);
    expect(data.windowStartMinute).toBeNull();
    expect(data.windowEndMinute).toBeNull();
  });

  it("asks for both times or neither", () => {
    const one = propertySchema.safeParse({ ...base, windowStart: "14:00" });
    expect(one.success).toBe(false);
    expect(one.error?.issues[0]?.message).toBe("Give both times, or leave both empty.");
    const other = propertySchema.safeParse({ ...base, windowEnd: "17:00" });
    expect(other.success).toBe(false);
  });

  it("refuses a finish at or before the start, and a time that is not a time", () => {
    const backwards = propertySchema.safeParse({ ...base, windowStart: "17:00", windowEnd: "14:00" });
    expect(backwards.error?.issues[0]?.message).toBe("The finish time must be after the start time.");
    const same = propertySchema.safeParse({ ...base, windowStart: "14:00", windowEnd: "14:00" });
    expect(same.success).toBe(false);
    const bad = propertySchema.safeParse({ ...base, windowStart: "25:00", windowEnd: "26:00" });
    expect(bad.error?.issues[0]?.message).toBe("Enter a time like 14:00.");
  });
});
```

`customers/changed-fields.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { changedFields } from "./store";

describe("changedFields", () => {
  it("treats a missing value and null as the same", () => {
    expect(changedFields({ a: null }, { a: undefined })).toEqual([]);
  });

  it("compares lists by their items, not by identity", () => {
    expect(changedFields({ days: ["Tuesday"] }, { days: ["Tuesday"] })).toEqual([]);
    expect(changedFields({ days: ["Tuesday"] }, { days: ["Tuesday", "Friday"] })).toEqual(["days"]);
    expect(changedFields({ days: [] }, { days: [] })).toEqual([]);
    expect(changedFields({ days: ["Friday", "Tuesday"] }, { days: ["Tuesday", "Friday"] })).toEqual(["days"]);
  });

  it("still reports a plain change", () => {
    expect(changedFields({ a: 1, b: "x" }, { a: 2, b: "x" })).toEqual(["a"]);
  });
});
```

`customers/property-location.db.test.ts` (needs the Task 1 migration applied):

```ts
import { describe, expect, it } from "vitest";
import type { Prisma } from "../generated/prisma/client";
import { makeJobProperty, manager } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { updateProperty } from "./properties";
import { propertySchema } from "./schemas";

type Tx = Prisma.TransactionClient;

/** The form input that matches the property as stored, with some boxes changed. */
async function asInput(tx: Tx, propertyId: string, over: Record<string, string> = {}) {
  const p = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
  return propertySchema.parse({
    label: p.label,
    addressLine1: p.addressLine1,
    addressLine2: p.addressLine2 ?? "",
    suburb: p.suburb ?? "",
    city: p.city ?? "",
    postalCode: p.postalCode ?? "",
    ...over,
  });
}

async function located(tx: Tx, propertyId: string) {
  await tx.property.update({
    where: { id: propertyId },
    data: { latitude: -26.2, longitude: 28.1, locationStatus: "FOUND", locatedAt: new Date() },
  });
}

describe.skipIf(!dbTestsEnabled)("property restrictions and position", () => {
  it("saves the weekdays and window and keeps the position when the address is unchanged", async () => {
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await located(tx, propertyId);
      const input = await asInput(tx, propertyId, {
        allowDayTuesday: "on",
        allowDayThursday: "on",
        windowStart: "14:00",
        windowEnd: "17:00",
      });
      await updateProperty(tx, manager, propertyId, input);
      const after = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
      expect(after.allowedWeekdays).toEqual(["Tuesday", "Thursday"]);
      expect([after.windowStartMinute, after.windowEndMinute]).toEqual([840, 1020]);
      expect(after.locationStatus).toBe("FOUND");
      expect(after.latitude).toBe(-26.2);
    });
  });

  it("sends the property back to not looked up when its address changes", async () => {
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await located(tx, propertyId);
      const input = await asInput(tx, propertyId, { addressLine1: "14 Made Up Street" });
      await updateProperty(tx, manager, propertyId, input);
      const after = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
      expect(after.locationStatus).toBe("NONE");
      expect([after.latitude, after.longitude, after.locatedAt]).toEqual([null, null, null]);
    });
  });

  it("writes nothing when a save changes nothing, even with weekdays ticked", async () => {
    await withRollback(async (tx) => {
      const { propertyId } = await makeJobProperty(tx);
      await updateProperty(
        tx,
        manager,
        propertyId,
        await asInput(tx, propertyId, { allowDayFriday: "on" }),
      );
      const first = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
      await updateProperty(
        tx,
        manager,
        propertyId,
        await asInput(tx, propertyId, { allowDayFriday: "on" }),
      );
      const second = await tx.property.findUniqueOrThrow({ where: { id: propertyId } });
      expect(second.updatedAt).toEqual(first.updatedAt);
    });
  });
});
```

- [ ] **Step 2: Run to verify they fail.** `npm.cmd run test -w @ace/core -- routes/labels.test.ts customers/property-restrictions.test.ts customers/changed-fields.test.ts` Expected: FAIL (`describeRestrictions` missing, schema fields missing, arrays reported as changed).

- [ ] **Step 3: `describeRestrictions` in `labels.ts`.** Append:

```ts
const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "Tuesday, Thursday, 14:00 to 17:00" for a property's restrictions, or null when it has none. */
export function describeRestrictions(
  allowedWeekdays: readonly string[],
  windowStartMinute: number | null,
  windowEndMinute: number | null,
): string | null {
  const parts: string[] = WEEK.filter((day) => allowedWeekdays.includes(day));
  if (windowStartMinute !== null && windowEndMinute !== null) {
    parts.push(`${minutesToTime(windowStartMinute)} to ${minutesToTime(windowEndMinute)}`);
  }
  return parts.length === 0 ? null : parts.join(", ");
}
```

- [ ] **Step 4: Schema.** In `customers/schemas.ts` add `import { timeToMinutes } from "../routes/labels";` and, before `propertySchema`:

```ts
/** "14:00" -> minutes after midnight. Blank means not given. */
const timeOfDay = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === "") return undefined;
    const minutes = timeToMinutes(v);
    if (minutes === null) {
      ctx.addIssue({ code: "custom", message: "Enter a time like 14:00." });
      return z.NEVER;
    }
    return minutes;
  })
  .optional();
```

Change `propertySchema` to add the boxes after `preferredDay` and chain two checks:

```ts
export const propertySchema = z
  .object({
    // ...all the existing fields exactly as they are, then:
    allowDayMonday: checkbox,
    allowDayTuesday: checkbox,
    allowDayWednesday: checkbox,
    allowDayThursday: checkbox,
    allowDayFriday: checkbox,
    allowDaySaturday: checkbox,
    allowDaySunday: checkbox,
    windowStart: timeOfDay,
    windowEnd: timeOfDay,
  })
  .refine((p) => (p.windowStart === undefined) === (p.windowEnd === undefined), {
    message: "Give both times, or leave both empty.",
    path: ["windowEnd"],
  })
  .refine(
    (p) => p.windowStart === undefined || p.windowEnd === undefined || p.windowStart < p.windowEnd,
    { message: "The finish time must be after the start time.", path: ["windowEnd"] },
  );
```

If `propertySchema` is used with `.extend`, `.pick` or `.shape` anywhere (grep `propertySchema` across `packages/core/src` and `apps`), a refined object no longer has those methods: keep an exported `propertyObjectSchema` (the plain `z.object`) and build `propertySchema` from it with the two refines, and use `propertyObjectSchema` at those call sites.

- [ ] **Step 5: Mapper.** In `customers/mappers.ts` import `WEEKDAYS` from `./schemas` (if not already) and add to the object returned by `propertyData`:

```ts
    allowedWeekdays: WEEKDAYS.filter(
      (day) =>
        ({
          Monday: p.allowDayMonday,
          Tuesday: p.allowDayTuesday,
          Wednesday: p.allowDayWednesday,
          Thursday: p.allowDayThursday,
          Friday: p.allowDayFriday,
          Saturday: p.allowDaySaturday,
          Sunday: p.allowDaySunday,
        })[day],
    ),
    windowStartMinute: p.windowStart ?? null,
    windowEndMinute: p.windowEnd ?? null,
```

- [ ] **Step 6: `changedFields` compares lists by content.** In `customers/store.ts` replace the body of `changedFields`:

```ts
export function changedFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): string[] {
  const norm = (v: unknown) => (v === undefined ? null : v);
  const same = (a: unknown, b: unknown) =>
    Array.isArray(a) && Array.isArray(b)
      ? a.length === b.length && a.every((item, i) => Object.is(item, b[i]))
      : Object.is(norm(a), norm(b));
  return Object.keys(after).filter((key) => !same(before[key], after[key]));
}
```

(Keep the file's existing signature and any existing comment; only the comparison changes.)

- [ ] **Step 7: `updateProperty` resets the position when the address changed.** In `customers/properties.ts`, add above `updateProperty`:

```ts
/** The fields a map position is looked up from. */
const ADDRESS_FIELDS = ["addressLine1", "addressLine2", "suburb", "city", "postalCode"];
```

and replace the `await store.property.update({ where: { id: propertyId }, data });` line with:

```ts
  const moved = ADDRESS_FIELDS.some((field) => changed.includes(field));
  await store.property.update({
    where: { id: propertyId },
    data: moved
      ? { ...data, latitude: null, longitude: null, locationStatus: "NONE", locatedAt: null }
      : data,
  });
```

(`changed` is the list `changedFields` already gives in that function; if it is named differently, use that name.)

- [ ] **Step 8: Run the unit tests.** `npm.cmd run test -w @ace/core -- routes/labels.test.ts customers/property-restrictions.test.ts customers/changed-fields.test.ts` and then the whole core unit suite `npm.cmd run test -w @ace/core`. Expected: PASS. Then `npm.cmd run typecheck -w @ace/core` Expected: PASS (fix any caller that builds a property input by hand; the CSV import and quote actions pass plain strings, so they need no change).

- [ ] **Step 9: The form (staff app).** In `property-fields.tsx`, after the grid that holds Service and Preferred day, add (use the file's own helper names for the field name function and the values and errors records; below they are `n`, `v`, `e`, as in the existing fields; use the `CheckboxField`/`TextField` components from `@/components/form` the file already imports, adding what is missing):

```tsx
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-charcoal">Days we can visit</legend>
        <p className="text-xs text-charcoal/70">
          Tick the days this client can have a visit. Leave them all empty if any day is fine.
        </p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {WEEKDAYS.map((day) => (
            <CheckboxField
              key={day}
              label={day}
              name={n(`allowDay${day}`)}
              defaultChecked={v[n(`allowDay${day}`)] === "on"}
            />
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Visit no earlier than"
          name={n("windowStart")}
          type="time"
          defaultValue={v[n("windowStart")]}
          error={e[n("windowStart")]}
          hint="Only for clients who set times, like a school"
        />
        <TextField
          label="Visit finished by"
          name={n("windowEnd")}
          type="time"
          defaultValue={v[n("windowEnd")]}
          error={e[n("windowEnd")]}
        />
      </div>
```

Then find where the edit form's `values` record is built from a stored property (search `preferredDay` under `apps/admin/src/app/(staff)/customers/[id]/`) and add, next to `preferredDay`:

```ts
...Object.fromEntries(
  WEEKDAYS.map((day) => [`allowDay${day}`, property.allowedWeekdays.includes(day) ? "on" : ""]),
),
windowStart: minutesToTime(property.windowStartMinute),
windowEnd: minutesToTime(property.windowEndMinute),
```

(import `minutesToTime` from `@ace/core`; if that file is a client component, compute these strings in its server parent and pass them down.) In `properties-tab.tsx`, where a property card shows its preferred day, add a line "Days and times: {text}" using `describeRestrictions(property.allowedWeekdays, property.windowStartMinute, property.windowEndMinute)`, shown only when the result is not null. Because the routes barrel arrives in Task 5, in THIS task export the labels from the core entry by adding `export * from "./routes/labels";` to `packages/core/src/index.ts` (Task 5 replaces this line with the full routes barrel, which re-exports labels). If the property list query in the admin app uses an explicit `select`, add the three new fields to it.

- [ ] **Step 10: Check the staff app.** Run `npm.cmd run typecheck -w @ace/admin` and `npm.cmd run lint -w @ace/admin`. Expected: PASS.

- [ ] **Step 11: Format and commit.**

```bash
npx prettier --write --end-of-line auto <every file you changed or created in this task>
git add <the same files, listed one by one>
git commit -m "Route places: allowed weekdays and a time window on a property

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

**Controller note:** after the migration is applied, run `npm.cmd run test:db -w @ace/core -- customers/property-location.db.test.ts customers/contacts-properties.db.test.ts customers/customers.db.test.ts customers/import.db.test.ts`. Expected PASS.

---

### Task 4: The map service (interface, fake, Google)

**Files:**
- Create: `packages/core/src/routes/maps.ts`, `packages/core/src/routes/maps.test.ts`
- Modify: `.env.example`

**Interfaces:**
- Consumes: `Coord`, `haversineMeters` from Task 2; `DomainError` from `../customers/access`.
- Produces: `type MapsMode = "DRIVE" | "WALK"`, `type MatrixCell = { from: number; to: number; seconds: number; meters: number }`, `interface MapsProvider { geocode(address: string): Promise<Coord | null>; matrix(origins: readonly Coord[], destinations: readonly Coord[], mode: MapsMode): Promise<MatrixCell[]> }`, `MAPS_MESSAGES`, `type MapsErrorCode`, `class MapsError extends DomainError` (with `code`), `MAX_MATRIX_SIDE` (25), `fakeMapsProvider()`, `googleMapsProvider(apiKey: string, fetchImpl?: typeof fetch)`, `getMapsProvider(env?: NodeJS.ProcessEnv)`.

- [ ] **Step 1: Write the failing tests** `maps.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { haversineMeters } from "./geo";
import {
  fakeMapsProvider,
  getMapsProvider,
  googleMapsProvider,
  MAPS_MESSAGES,
  MapsError,
} from "./maps";

const KEY = "secret-test-key";
const json = (body: unknown, ok = true) =>
  ({ ok, json: async () => body }) as unknown as Response;

function fakeFetch(response: Response | Error) {
  return vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

describe("the fake map service", () => {
  it("gives the same made-up position for the same address, and none for 'not found'", async () => {
    const maps = fakeMapsProvider();
    const a = await maps.geocode("12 Made Up Street, Testville");
    const b = await maps.geocode("  12 MADE UP STREET, testville ");
    expect(a).not.toBeNull();
    expect(b).toEqual(a);
    expect(await maps.geocode("1 ZZ E2E Not Found Road")).toBeNull();
    expect(a!.lat).toBeGreaterThan(-26.5);
    expect(a!.lat).toBeLessThan(-26.0);
  });

  it("makes drive times slower than the straight line and walks slower than drives", async () => {
    const maps = fakeMapsProvider();
    const o = { lat: -26.2, lng: 28.0 };
    const d = { lat: -26.2, lng: 28.02 };
    const [drive] = await maps.matrix([o], [d], "DRIVE");
    const [walk] = await maps.matrix([o], [d], "WALK");
    const straight = haversineMeters(o, d);
    expect(drive!.meters).toBeGreaterThan(straight);
    expect(walk!.seconds).toBeGreaterThan(drive!.seconds);
    expect([drive!.from, drive!.to]).toEqual([0, 0]);
    const same = await maps.matrix([o], [o], "DRIVE");
    expect(same[0]).toMatchObject({ seconds: 0, meters: 0 });
  });
});

describe("the Google map service", () => {
  it("looks up an address in South Africa and reads the position", async () => {
    const fetchImpl = fakeFetch(
      json({
        status: "OK",
        results: [{ geometry: { location: { lat: -26.2, lng: 28.1 }, location_type: "ROOFTOP" } }],
      }),
    );
    const found = await googleMapsProvider(KEY, fetchImpl).geocode("12 Made Up Street, Testville");
    expect(found).toEqual({ lat: -26.2, lng: 28.1 });
    const url = new URL(String(fetchImpl.mock.calls[0]![0]));
    expect(url.hostname).toBe("maps.googleapis.com");
    expect(url.searchParams.get("address")).toBe("12 Made Up Street, Testville");
    expect(url.searchParams.get("components")).toBe("country:ZA");
    expect(url.searchParams.get("key")).toBe(KEY);
  });

  it("says not found for no result, a partial match or only an approximate place", async () => {
    const maps = (body: unknown) => googleMapsProvider(KEY, fakeFetch(json(body)));
    expect(await maps({ status: "ZERO_RESULTS", results: [] }).geocode("x")).toBeNull();
    expect(
      await maps({
        status: "OK",
        results: [{ partial_match: true, geometry: { location: { lat: 1, lng: 2 } } }],
      }).geocode("x"),
    ).toBeNull();
    expect(
      await maps({
        status: "OK",
        results: [{ geometry: { location: { lat: 1, lng: 2 }, location_type: "APPROXIMATE" } }],
      }).geocode("x"),
    ).toBeNull();
  });

  it("fails with a plain message that never contains the key", async () => {
    const cases: Response[] = [
      json({ status: "REQUEST_DENIED", results: [] }),
      json({}, false),
      json({ status: "OK", results: [] }),
    ];
    for (const response of cases) {
      const error = await googleMapsProvider(KEY, fakeFetch(response))
        .geocode("x")
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MapsError);
      expect((error as MapsError).code).toBe("FAILED");
      expect((error as MapsError).message).toBe(MAPS_MESSAGES.failed);
      expect(String(error)).not.toContain(KEY);
    }
    const down = await googleMapsProvider(KEY, fakeFetch(new Error(`boom ${KEY}`)))
      .geocode("x")
      .catch((e: unknown) => e);
    expect(down).toBeInstanceOf(MapsError);
    expect(String(down)).not.toContain(KEY);
  });

  it("asks for drive times without live traffic and reads the answers, with index 0 left out", async () => {
    const fetchImpl = fakeFetch(
      json([
        { destinationIndex: 0, duration: "600s", distanceMeters: 5200, condition: "ROUTE_EXISTS" },
        { originIndex: 0, destinationIndex: 1, duration: "90.4s", condition: "ROUTE_EXISTS" },
        { originIndex: 1, destinationIndex: 0, condition: "ROUTE_NOT_FOUND" },
      ]),
    );
    const maps = googleMapsProvider(KEY, fetchImpl);
    const cells = await maps.matrix(
      [{ lat: -26.2, lng: 28.0 }, { lat: -26.3, lng: 28.1 }],
      [{ lat: -26.25, lng: 28.05 }, { lat: -26.26, lng: 28.06 }],
      "DRIVE",
    );
    expect(cells).toEqual([
      { from: 0, to: 0, seconds: 600, meters: 5200 },
      { from: 0, to: 1, seconds: 90, meters: 0 },
    ]);
    const [url, init] = fetchImpl.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix");
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe(KEY);
    expect(headers["X-Goog-FieldMask"]).toBe(
      "originIndex,destinationIndex,duration,distanceMeters,condition",
    );
    const body = JSON.parse(String(init.body));
    expect(body.travelMode).toBe("DRIVE");
    expect(body.routingPreference).toBe("TRAFFIC_UNAWARE");
    expect(body.origins).toHaveLength(2);
    expect(body.origins[0]).toEqual({
      waypoint: { location: { latLng: { latitude: -26.2, longitude: 28.0 } } },
    });
  });

  it("asks for walks without a routing preference", async () => {
    const fetchImpl = fakeFetch(json([]));
    await googleMapsProvider(KEY, fetchImpl).matrix(
      [{ lat: -26.2, lng: 28.0 }],
      [{ lat: -26.21, lng: 28.0 }],
      "WALK",
    );
    const body = JSON.parse(String((fetchImpl.mock.calls[0]![1] as RequestInit).body));
    expect(body.travelMode).toBe("WALK");
    expect(body.routingPreference).toBeUndefined();
  });

  it("refuses a request with more than 25 places a side, and fails on a bad answer", async () => {
    const many = Array.from({ length: 26 }, () => ({ lat: -26.2, lng: 28.0 }));
    const maps = googleMapsProvider(KEY, fakeFetch(json([])));
    await expect(maps.matrix(many, [many[0]!], "DRIVE")).rejects.toThrow(/at most 25/);
    const bad = googleMapsProvider(KEY, fakeFetch(json({ nope: true })));
    await expect(bad.matrix([many[0]!], [many[1]!], "DRIVE")).rejects.toBeInstanceOf(MapsError);
  });
});

describe("getMapsProvider", () => {
  it("uses the fake only when asked and not in production", async () => {
    const env = { NODE_ENV: "development", MAPS_PROVIDER: "fake" } as unknown as NodeJS.ProcessEnv;
    expect(await getMapsProvider(env).geocode("12 Made Up Street")).not.toBeNull();
    const prod = { NODE_ENV: "production", MAPS_PROVIDER: "fake" } as unknown as NodeJS.ProcessEnv;
    expect(() => getMapsProvider(prod)).toThrow(MAPS_MESSAGES.notConfigured);
  });

  it("needs the key otherwise, and says so without naming any value", () => {
    const none = { NODE_ENV: "development" } as unknown as NodeJS.ProcessEnv;
    try {
      getMapsProvider(none);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(MapsError);
      expect((error as MapsError).code).toBe("NOT_CONFIGURED");
    }
    const keyed = { NODE_ENV: "production", GOOGLE_MAPS_API_KEY: KEY } as unknown as NodeJS.ProcessEnv;
    expect(typeof getMapsProvider(keyed).geocode).toBe("function");
  });
});
```

- [ ] **Step 2: Run to verify it fails.** `npm.cmd run test -w @ace/core -- routes/maps.test.ts` Expected: FAIL (module not found).

- [ ] **Step 3: Write `maps.ts`.**

```ts
// The map service: positions for addresses and travel times between places. Server only.
// The Google key is read from the server's environment and never appears in a message or a log.

import { createHash } from "node:crypto";
import { DomainError } from "../customers/access";
import { haversineMeters, type Coord } from "./geo";

export type MapsMode = "DRIVE" | "WALK";
/** One answer of a matrix request: `from` and `to` are positions in the lists that were sent. */
export type MatrixCell = { from: number; to: number; seconds: number; meters: number };

export interface MapsProvider {
  /** The position of an address, or null when it cannot be found with confidence. */
  geocode(address: string): Promise<Coord | null>;
  /** Travel times for every origin and destination pair (at most 25 of each per call). */
  matrix(
    origins: readonly Coord[],
    destinations: readonly Coord[],
    mode: MapsMode,
  ): Promise<MatrixCell[]>;
}

export const MAPS_MESSAGES = {
  notConfigured: "Map lookups are not set up yet. Ask the owner to add the Google Maps key.",
  failed: "The map service could not be reached. Try again later.",
  cap: "This month's map lookup limit has been reached. The owner can raise it in Route settings.",
  coordinates:
    "Enter the latitude and longitude, like -26.2041, 28.0473, or paste a full Google Maps link (not a short link).",
} as const;

export type MapsErrorCode = "NOT_CONFIGURED" | "FAILED" | "CAP";

/** A map lookup that could not be done. The message is safe to show. */
export class MapsError extends DomainError {
  constructor(
    readonly code: MapsErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MapsError";
  }
}

/** Google's limit is 625 pairs a request; 25 by 25 stays inside it. */
export const MAX_MATRIX_SIDE = 25;

// --- the fake, for development and tests: made-up positions and times, no network ---------------

export function fakeMapsProvider(): MapsProvider {
  return {
    async geocode(address) {
      if (/not\s?found/i.test(address)) return null;
      const hash = createHash("sha256").update(address.trim().toLowerCase()).digest();
      return {
        lat: -26.3 + (hash.readUInt16BE(0) / 65535) * 0.2,
        lng: 28.1 + (hash.readUInt16BE(2) / 65535) * 0.2,
      };
    },
    async matrix(origins, destinations, mode) {
      const cells: MatrixCell[] = [];
      origins.forEach((origin, from) => {
        destinations.forEach((destination, to) => {
          const straight = haversineMeters(origin, destination);
          const meters = Math.round(straight * (mode === "DRIVE" ? 1.3 : 1.2));
          const metersPerSecond = mode === "DRIVE" ? 40_000 / 3600 : 5000 / 3600;
          cells.push({ from, to, meters, seconds: Math.round(meters / metersPerSecond) });
        });
      });
      return cells;
    },
  };
}

// --- Google ---------------------------------------------------------------------------------------

const GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json";
const MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix";
const TIMEOUT_MS = 15_000;

type GeocodeBody = {
  status?: string;
  results?: {
    partial_match?: boolean;
    geometry?: { location?: { lat?: number; lng?: number }; location_type?: string };
  }[];
};

type MatrixElement = {
  originIndex?: number;
  destinationIndex?: number;
  duration?: string;
  distanceMeters?: number;
  condition?: string;
};

export function googleMapsProvider(apiKey: string, fetchImpl: typeof fetch = fetch): MapsProvider {
  const failed = () => new MapsError("FAILED", MAPS_MESSAGES.failed);

  /** One call. Whatever goes wrong becomes the same plain error: nothing from the request or answer leaks. */
  async function call(url: string, init?: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw failed();
    }
    if (!response.ok) throw failed();
    try {
      return await response.json();
    } catch {
      throw failed();
    }
  }

  return {
    async geocode(address) {
      const query = new URLSearchParams({
        address,
        components: "country:ZA",
        region: "za",
        key: apiKey,
      });
      const body = (await call(`${GEOCODE_URL}?${query.toString()}`)) as GeocodeBody;
      if (body.status === "ZERO_RESULTS") return null;
      const first = body.results?.[0];
      if (body.status !== "OK" || !first) throw failed();
      // A partial or approximate match is a street or suburb guess, not the property: staff place it by hand.
      if (first.partial_match === true || first.geometry?.location_type === "APPROXIMATE") {
        return null;
      }
      const lat = first.geometry?.location?.lat;
      const lng = first.geometry?.location?.lng;
      if (typeof lat !== "number" || typeof lng !== "number") throw failed();
      return { lat, lng };
    },

    async matrix(origins, destinations, mode) {
      if (origins.length === 0 || destinations.length === 0) return [];
      if (origins.length > MAX_MATRIX_SIDE || destinations.length > MAX_MATRIX_SIDE) {
        throw new Error(`A map request takes at most ${MAX_MATRIX_SIDE} places on each side.`);
      }
      const waypoint = (c: Coord) => ({
        waypoint: { location: { latLng: { latitude: c.lat, longitude: c.lng } } },
      });
      const body = await call(MATRIX_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "originIndex,destinationIndex,duration,distanceMeters,condition",
        },
        body: JSON.stringify({
          origins: origins.map(waypoint),
          destinations: destinations.map(waypoint),
          travelMode: mode,
          ...(mode === "DRIVE" ? { routingPreference: "TRAFFIC_UNAWARE" } : {}),
        }),
      });
      if (!Array.isArray(body)) throw failed();
      const cells: MatrixCell[] = [];
      for (const element of body as MatrixElement[]) {
        if (element.condition !== "ROUTE_EXISTS") continue;
        const seconds = /^(\d+(?:\.\d+)?)s$/.exec(element.duration ?? "");
        if (!seconds) continue;
        // Google leaves out numbers that are zero, so a missing index means 0.
        cells.push({
          from: element.originIndex ?? 0,
          to: element.destinationIndex ?? 0,
          seconds: Math.round(Number(seconds[1])),
          meters: Math.round(element.distanceMeters ?? 0),
        });
      }
      return cells;
    },
  };
}

/**
 * The service to use. `MAPS_PROVIDER=fake` picks the fake outside production only. Otherwise the Google key
 * must be set; a missing key gives a plain "not set up" error that names no value.
 */
export function getMapsProvider(env: NodeJS.ProcessEnv = process.env): MapsProvider {
  if (env.MAPS_PROVIDER === "fake" && env.NODE_ENV !== "production") return fakeMapsProvider();
  const key = env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new MapsError("NOT_CONFIGURED", MAPS_MESSAGES.notConfigured);
  return googleMapsProvider(key);
}
```

- [ ] **Step 4: Settings example.** In `.env.example`, after the `REPORT_MEDIA_SECRET=` block (keep its comment style), add:

```
# Route planning (Module 7). Server only, never in the browser. The key needs the Geocoding API and the Routes API.
GOOGLE_MAPS_API_KEY=
# Development and tests only: "fake" uses made-up positions and never calls Google. Ignored in production.
MAPS_PROVIDER=
```

- [ ] **Step 5: Run to verify it passes.** `npm.cmd run test -w @ace/core -- routes/maps.test.ts` Expected: PASS. Then `npm.cmd run typecheck -w @ace/core` Expected: PASS.

- [ ] **Step 6: Format and commit.**

```bash
npx prettier --write --end-of-line auto packages/core/src/routes/maps.ts packages/core/src/routes/maps.test.ts
git add packages/core/src/routes/maps.ts packages/core/src/routes/maps.test.ts .env.example
git commit -m "Route places: the map service (interface, fake and Google)

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Monthly lookup cap and the route settings

**Files:**
- Create: `packages/core/src/routes/usage.ts`, `usage.test.ts`, `usage.db.test.ts`
- Create: `packages/core/src/routes/schemas.ts`, `schemas.test.ts`
- Create: `packages/core/src/routes/settings.ts`, `settings.db.test.ts`
- Create: `packages/core/src/routes/index.ts`; Modify: `packages/core/src/index.ts`

**Interfaces:**
- Consumes: `MAPS_MESSAGES`, `MapsError`, `MapsProvider` (Task 4); `ROUTE_DEFAULTS`, `timeToMinutes` (Task 2); `parseCoordinates` (Task 2); `assertRole`, `DomainError`, `MANAGEMENT`, `OWNER_ONLY`, `Actor` from `../customers/access`; `logJobEvent`, `checked` from `../jobs/store`; `todaySA` from `../quotes/reference`.
- Produces:
  - `usage.ts`: `type UsageKind = "GEOCODE" | "ROUTE_PAIRS"`, `monthKey(now: Date): string`, `reserveLookups(store: Pick<Db, "$queryRaw">, kind: UsageKind, amount: number, cap: number, now?: Date): Promise<boolean>`, `getUsage(store: Pick<Db, "mapsUsage">, now?: Date): Promise<{ geocode: number; routePairs: number }>`.
  - `schemas.ts`: `type RouteSettingsInput`, `routeSettingsInputSchema`, `parseRouteSettingsForm(values: Record<string, string>): { ok: true; data: RouteSettingsInput } | { ok: false; fieldErrors: Record<string, string> }`.
  - `settings.ts`: `ROUTE_SETTINGS_ID`, `type RouteSettingsValues`, `readRouteSettings(store)` (no role check, not in the barrel), `getRouteSettings(store, actor)` (MANAGEMENT), `saveRouteSettings(store, actor, input)` (OWNER_ONLY), `findBase(store, actor, deps: { provider; now? }): Promise<"found" | "not-found">` (OWNER_ONLY), `setBaseByHand(store, actor, text, now?)` (OWNER_ONLY).

- [ ] **Step 1: Write the failing tests.**

`usage.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { monthKey } from "./usage";

describe("monthKey", () => {
  it("is the South African calendar month", () => {
    expect(monthKey(new Date("2099-06-15T10:00:00Z"))).toBe("2099-06");
    // 22:30 UTC on the 30th is 00:30 on the 1st in South Africa.
    expect(monthKey(new Date("2099-06-30T22:30:00Z"))).toBe("2099-07");
  });
});
```

`usage.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { getUsage, reserveLookups } from "./usage";

const JUNE = new Date("2099-06-15T10:00:00Z");
const JULY = new Date("2099-07-15T10:00:00Z");

describe.skipIf(!dbTestsEnabled)("monthly lookup cap", () => {
  it("counts lookups up to the cap and refuses the one that would pass it", async () => {
    await withRollback(async (tx) => {
      await tx.mapsUsage.deleteMany({});
      expect(await reserveLookups(tx, "GEOCODE", 3, 5, JUNE)).toBe(true);
      expect(await reserveLookups(tx, "GEOCODE", 2, 5, JUNE)).toBe(true);
      expect(await reserveLookups(tx, "GEOCODE", 1, 5, JUNE)).toBe(false);
      expect((await getUsage(tx, JUNE)).geocode).toBe(5);
    });
  });

  it("refuses a first request that is already over the cap, and writes nothing", async () => {
    await withRollback(async (tx) => {
      await tx.mapsUsage.deleteMany({});
      expect(await reserveLookups(tx, "ROUTE_PAIRS", 10, 5, JUNE)).toBe(false);
      expect(await reserveLookups(tx, "GEOCODE", 1, 0, JUNE)).toBe(false);
      expect(await tx.mapsUsage.count()).toBe(0);
    });
  });

  it("counts each month and each kind separately", async () => {
    await withRollback(async (tx) => {
      await tx.mapsUsage.deleteMany({});
      expect(await reserveLookups(tx, "GEOCODE", 5, 5, JUNE)).toBe(true);
      expect(await reserveLookups(tx, "GEOCODE", 5, 5, JULY)).toBe(true);
      expect(await reserveLookups(tx, "ROUTE_PAIRS", 5, 5, JUNE)).toBe(true);
      expect(await getUsage(tx, JUNE)).toEqual({ geocode: 5, routePairs: 5 });
      expect(await getUsage(tx, JULY)).toEqual({ geocode: 5, routePairs: 0 });
    });
  });

  it("refuses an amount that is not a whole number of at least one", async () => {
    await withRollback(async (tx) => {
      expect(await reserveLookups(tx, "GEOCODE", 0, 5, JUNE)).toBe(false);
      expect(await reserveLookups(tx, "GEOCODE", 1.5, 5, JUNE)).toBe(false);
    });
  });
});
```

`schemas.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { parseRouteSettingsForm } from "./schemas";

const good = {
  baseAddress: "1 Made Up Yard, Testville",
  dayStart: "07:30",
  dayLengthHours: "8",
  defaultOnSiteMinutes: "60",
  walkLimitMeters: "1000",
  maxMoveSuggestions: "10",
  geocodeCapPerMonth: "500",
  pairCapPerMonth: "20000",
};

describe("parseRouteSettingsForm", () => {
  it("reads the settings form into whole numbers", () => {
    expect(parseRouteSettingsForm(good)).toEqual({
      ok: true,
      data: {
        baseAddress: "1 Made Up Yard, Testville",
        dayStartMinute: 450,
        dayLengthMinutes: 480,
        defaultOnSiteMinutes: 60,
        walkLimitMeters: 1000,
        maxMoveSuggestions: 10,
        geocodeCapPerMonth: 500,
        pairCapPerMonth: 20000,
      },
    });
  });

  it("reads half hours and an empty base address", () => {
    const result = parseRouteSettingsForm({ ...good, dayLengthHours: "7.5", baseAddress: "  " });
    expect(result).toMatchObject({ ok: true, data: { dayLengthMinutes: 450, baseAddress: null } });
  });

  it("names every field that is wrong", () => {
    const result = parseRouteSettingsForm({
      ...good,
      dayStart: "25:00",
      dayLengthHours: "0.5",
      defaultOnSiteMinutes: "5",
      walkLimitMeters: "9000",
      maxMoveSuggestions: "0",
      geocodeCapPerMonth: "-1",
      pairCapPerMonth: "abc",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.fieldErrors).sort()).toEqual([
        "dayLengthHours",
        "dayStart",
        "defaultOnSiteMinutes",
        "geocodeCapPerMonth",
        "maxMoveSuggestions",
        "pairCapPerMonth",
        "walkLimitMeters",
      ]);
    }
  });

  it("refuses an address that is too long", () => {
    expect(parseRouteSettingsForm({ ...good, baseAddress: "x".repeat(301) }).ok).toBe(false);
  });
});
```

`settings.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { crew, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { fakeMapsProvider, MAPS_MESSAGES, MapsError } from "./maps";
import type { RouteSettingsInput } from "./schemas";
import { findBase, getRouteSettings, saveRouteSettings, setBaseByHand } from "./settings";

const input = (over: Partial<RouteSettingsInput> = {}): RouteSettingsInput => ({
  baseAddress: "1 Made Up Yard, Testville",
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  defaultOnSiteMinutes: 60,
  walkLimitMeters: 1000,
  maxMoveSuggestions: 10,
  geocodeCapPerMonth: 500,
  pairCapPerMonth: 20000,
  ...over,
});

const clean = async (tx: Parameters<Parameters<typeof withRollback>[0]>[0]) => {
  await tx.routeSettings.deleteMany({});
  await tx.mapsUsage.deleteMany({});
};

describe.skipIf(!dbTestsEnabled)("route settings", () => {
  it("shows the defaults when nothing is saved, to the owner and a manager, not to crew", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      const seen = await getRouteSettings(tx, manager);
      expect(seen).toMatchObject({
        baseAddress: null,
        baseLatitude: null,
        dayStartMinute: 450,
        dayLengthMinutes: 480,
        defaultOnSiteMinutes: 60,
        walkLimitMeters: 1000,
      });
      expect(await getRouteSettings(tx, owner)).toEqual(seen);
      await expect(getRouteSettings(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("saves for the owner only, and writes an audit line with the changed names", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await expect(saveRouteSettings(tx, manager, input())).rejects.toBeInstanceOf(ForbiddenError);
      await saveRouteSettings(tx, owner, input({ walkLimitMeters: 800, defaultOnSiteMinutes: 45 }));
      const saved = await getRouteSettings(tx, owner);
      expect(saved).toMatchObject({
        baseAddress: "1 Made Up Yard, Testville",
        walkLimitMeters: 800,
        defaultOnSiteMinutes: 45,
      });
      const lines = await tx.auditLog.findMany({ where: { action: "route_settings.updated" } });
      expect(lines.length).toBeGreaterThan(0);
      const after = lines[lines.length - 1]!.after as { changed: string[] };
      expect(after.changed).toEqual(expect.arrayContaining(["walkLimitMeters", "defaultOnSiteMinutes"]));
    });
  });

  it("writes nothing when a save changes nothing", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      const before = await tx.auditLog.count({ where: { action: "route_settings.updated" } });
      await saveRouteSettings(tx, owner, input());
      expect(await tx.auditLog.count({ where: { action: "route_settings.updated" } })).toBe(before);
    });
  });

  it("refuses values outside the allowed ranges", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await expect(saveRouteSettings(tx, owner, input({ dayLengthMinutes: 10 }))).rejects.toBeInstanceOf(
        DomainError,
      );
      await expect(saveRouteSettings(tx, owner, input({ walkLimitMeters: 9000 }))).rejects.toBeInstanceOf(
        DomainError,
      );
    });
  });

  it("forgets the base position when the base address changes", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      await setBaseByHand(tx, owner, "-26.2041, 28.0473");
      expect((await getRouteSettings(tx, owner)).baseLatitude).toBe(-26.2041);
      await saveRouteSettings(tx, owner, input({ baseAddress: "2 Made Up Yard, Testville" }));
      const after = await getRouteSettings(tx, owner);
      expect([after.baseLatitude, after.baseLongitude, after.baseLocatedAt]).toEqual([null, null, null]);
    });
  });

  it("finds the base with the map service and counts the lookup", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      const provider = fakeMapsProvider();
      expect(await findBase(tx, owner, { provider })).toBe("found");
      const base = await getRouteSettings(tx, owner);
      expect(base.baseLatitude).not.toBeNull();
      expect(base.baseLocatedAt).not.toBeNull();
      expect(await tx.mapsUsage.findFirst({ where: { kind: "GEOCODE" } })).toMatchObject({ count: 1 });
      await expect(findBase(tx, manager, { provider })).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("says not found for an address the service cannot find, and keeps no position", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input({ baseAddress: "1 ZZ E2E Not Found Road" }));
      expect(await findBase(tx, owner, { provider: fakeMapsProvider() })).toBe("not-found");
      expect((await getRouteSettings(tx, owner)).baseLatitude).toBeNull();
    });
  });

  it("refuses to look up with no address, and stops at the monthly cap", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input({ baseAddress: null }));
      await expect(findBase(tx, owner, { provider: fakeMapsProvider() })).rejects.toThrow(
        "Enter the base address first.",
      );
      await saveRouteSettings(tx, owner, input({ geocodeCapPerMonth: 0 }));
      const error = await findBase(tx, owner, { provider: fakeMapsProvider() }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MapsError);
      expect((error as MapsError).code).toBe("CAP");
      expect((error as MapsError).message).toBe(MAPS_MESSAGES.cap);
    });
  });

  it("places the base by hand from coordinates or a full link, and refuses anything else", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input());
      await setBaseByHand(tx, owner, "https://www.google.com/maps/@-26.2041,28.0473,15z");
      expect(await getRouteSettings(tx, owner)).toMatchObject({ baseLatitude: -26.2041, baseLongitude: 28.0473 });
      await expect(setBaseByHand(tx, owner, "https://maps.app.goo.gl/AbCd")).rejects.toThrow(
        MAPS_MESSAGES.coordinates,
      );
      await expect(setBaseByHand(tx, manager, "-26.2, 28.0")).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
```

- [ ] **Step 2: Run the unit tests to verify they fail.** `npm.cmd run test -w @ace/core -- routes/usage.test.ts routes/schemas.test.ts` Expected: FAIL (modules missing).

- [ ] **Step 3: Write `usage.ts`.**

```ts
// How many Google lookups were asked for this month, and the cap that stops a runaway bill.

import type { Db } from "../db";
import { todaySA } from "../quotes/reference";

export type UsageKind = "GEOCODE" | "ROUTE_PAIRS";

/** The South African calendar month, like "2099-06". */
export const monthKey = (now: Date): string => todaySA(now).slice(0, 7);

/**
 * Adds `amount` to this month's count for `kind` only if the total stays within `cap`, in one statement, so
 * two requests at once cannot both pass. True when it was reserved. A request is counted when it is asked
 * for, even if the service then fails, so a failing loop cannot run past the cap. No role check: callers have
 * checked the role.
 */
export async function reserveLookups(
  store: Pick<Db, "$queryRaw">,
  kind: UsageKind,
  amount: number,
  cap: number,
  now: Date = new Date(),
): Promise<boolean> {
  if (!Number.isInteger(amount) || amount < 1 || amount > cap) return false;
  const rows = await store.$queryRaw<{ count: number }[]>`
    INSERT INTO "maps_usage" ("month", "kind", "count")
    VALUES (${monthKey(now)}, ${kind}::"MapsUsageKind", ${amount}::int)
    ON CONFLICT ("month", "kind")
    DO UPDATE SET "count" = "maps_usage"."count" + ${amount}::int
    WHERE "maps_usage"."count" + ${amount}::int <= ${cap}::int
    RETURNING "count"`;
  return rows.length === 1;
}

/** This month's counts, for the settings page. No role check: callers have checked the role. */
export async function getUsage(
  store: Pick<Db, "mapsUsage">,
  now: Date = new Date(),
): Promise<{ geocode: number; routePairs: number }> {
  const rows = await store.mapsUsage.findMany({
    where: { month: monthKey(now) },
    select: { kind: true, count: true },
  });
  const count = (kind: UsageKind) => rows.find((r) => r.kind === kind)?.count ?? 0;
  return { geocode: count("GEOCODE"), routePairs: count("ROUTE_PAIRS") };
}
```

If `todaySA` lives elsewhere or takes a different argument, grep for it (`rg "export function todaySA" packages/core/src`) and adjust the import; it must return the South African date as `YYYY-MM-DD`.

- [ ] **Step 4: Write `schemas.ts`.**

```ts
// The route settings form: what is typed, checked, and turned into whole numbers.

import { z } from "zod";
import { timeToMinutes } from "./labels";

export type RouteSettingsInput = {
  baseAddress: string | null;
  dayStartMinute: number;
  dayLengthMinutes: number;
  defaultOnSiteMinutes: number;
  walkLimitMeters: number;
  maxMoveSuggestions: number;
  geocodeCapPerMonth: number;
  pairCapPerMonth: number;
};

export const routeSettingsInputSchema = z.object({
  baseAddress: z.string().max(300).nullable(),
  dayStartMinute: z.number().int().min(0).max(1439),
  dayLengthMinutes: z.number().int().min(60).max(960),
  defaultOnSiteMinutes: z.number().int().min(10).max(480),
  walkLimitMeters: z.number().int().min(0).max(5000),
  maxMoveSuggestions: z.number().int().min(1).max(50),
  geocodeCapPerMonth: z.number().int().min(0).max(1_000_000),
  pairCapPerMonth: z.number().int().min(0).max(1_000_000),
});

const whole = (text: string | undefined, min: number, max: number): number | null => {
  const value = (text ?? "").trim();
  if (!/^\d+$/.test(value)) return null;
  const n = Number(value);
  return n >= min && n <= max ? n : null;
};

/** The form's boxes: `baseAddress`, `dayStart` (HH:MM), `dayLengthHours` (can be 7.5) and the whole-number boxes. */
export function parseRouteSettingsForm(
  values: Record<string, string>,
): { ok: true; data: RouteSettingsInput } | { ok: false; fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};

  const address = (values.baseAddress ?? "").trim();
  if (address.length > 300) fieldErrors.baseAddress = "Keep this under 300 characters.";

  const start = timeToMinutes(values.dayStart ?? "");
  if (start === null) fieldErrors.dayStart = "Enter a time like 07:30.";

  const hoursText = (values.dayLengthHours ?? "").trim().replace(",", ".");
  const hours = /^\d+(\.\d+)?$/.test(hoursText) ? Number(hoursText) : null;
  const dayLength = hours === null ? null : Math.round(hours * 60);
  if (dayLength === null || dayLength < 60 || dayLength > 960) {
    fieldErrors.dayLengthHours = "Enter the working day in hours, from 1 to 16.";
  }

  const onSite = whole(values.defaultOnSiteMinutes, 10, 480);
  if (onSite === null) fieldErrors.defaultOnSiteMinutes = "Enter whole minutes, from 10 to 480.";
  const walk = whole(values.walkLimitMeters, 0, 5000);
  if (walk === null) fieldErrors.walkLimitMeters = "Enter whole metres, from 0 to 5000.";
  const moves = whole(values.maxMoveSuggestions, 1, 50);
  if (moves === null) fieldErrors.maxMoveSuggestions = "Enter a whole number, from 1 to 50.";
  const geocodeCap = whole(values.geocodeCapPerMonth, 0, 1_000_000);
  if (geocodeCap === null) fieldErrors.geocodeCapPerMonth = "Enter a whole number, up to 1000000.";
  const pairCap = whole(values.pairCapPerMonth, 0, 1_000_000);
  if (pairCap === null) fieldErrors.pairCapPerMonth = "Enter a whole number, up to 1000000.";

  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors };
  return {
    ok: true,
    data: {
      baseAddress: address === "" ? null : address,
      dayStartMinute: start!,
      dayLengthMinutes: dayLength!,
      defaultOnSiteMinutes: onSite!,
      walkLimitMeters: walk!,
      maxMoveSuggestions: moves!,
      geocodeCapPerMonth: geocodeCap!,
      pairCapPerMonth: pairCap!,
    },
  };
}
```

- [ ] **Step 5: Write `settings.ts`.**

```ts
// The route settings (owner): the base, the day, the default time on site, the walking limit and the
// monthly lookup caps. One row (id "singleton"); no row yet means the defaults.

import { assertRole, DomainError, MANAGEMENT, OWNER_ONLY, type Actor } from "../customers/access";
import type { Db } from "../db";
import { checked, logJobEvent } from "../jobs/store";
import { parseCoordinates } from "./geo";
import { ROUTE_DEFAULTS } from "./labels";
import { MAPS_MESSAGES, MapsError, type MapsProvider } from "./maps";
import { routeSettingsInputSchema, type RouteSettingsInput } from "./schemas";
import { reserveLookups } from "./usage";

export const ROUTE_SETTINGS_ID = "singleton";

export type RouteSettingsValues = RouteSettingsInput & {
  baseLatitude: number | null;
  baseLongitude: number | null;
  baseLocatedAt: Date | null;
};

const SELECT = {
  baseAddress: true,
  baseLatitude: true,
  baseLongitude: true,
  baseLocatedAt: true,
  dayStartMinute: true,
  dayLengthMinutes: true,
  defaultOnSiteMinutes: true,
  walkLimitMeters: true,
  maxMoveSuggestions: true,
  geocodeCapPerMonth: true,
  pairCapPerMonth: true,
} as const;

/** The settings, or the defaults when there is no row. No role check: not in the barrel. */
export async function readRouteSettings(
  store: Pick<Db, "routeSettings">,
): Promise<RouteSettingsValues> {
  const row = await store.routeSettings.findUnique({
    where: { id: ROUTE_SETTINGS_ID },
    select: SELECT,
  });
  return (
    row ?? {
      baseAddress: null,
      baseLatitude: null,
      baseLongitude: null,
      baseLocatedAt: null,
      ...ROUTE_DEFAULTS,
    }
  );
}

/** Owner or manager: the settings page and the Routes page read it. */
export async function getRouteSettings(
  store: Pick<Db, "routeSettings">,
  actor: Actor,
): Promise<RouteSettingsValues> {
  assertRole(actor, MANAGEMENT);
  return readRouteSettings(store);
}

const FIELDS = [
  "baseAddress",
  "dayStartMinute",
  "dayLengthMinutes",
  "defaultOnSiteMinutes",
  "walkLimitMeters",
  "maxMoveSuggestions",
  "geocodeCapPerMonth",
  "pairCapPerMonth",
] as const;

/**
 * Owner only. A save that changes nothing writes nothing. A different base address forgets the base position
 * (the owner looks it up again). The audit line lists the names of what changed, never the address.
 */
export async function saveRouteSettings(
  store: Pick<Db, "routeSettings" | "auditLog">,
  actor: Actor,
  input: RouteSettingsInput,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const data = checked(routeSettingsInputSchema, input);
  const before = await readRouteSettings(store);
  const changed = FIELDS.filter((field) => before[field] !== data[field]);
  if (changed.length === 0) return;
  await store.routeSettings.createMany({ data: [{ id: ROUTE_SETTINGS_ID }], skipDuplicates: true });
  await store.routeSettings.update({
    where: { id: ROUTE_SETTINGS_ID },
    data: {
      ...data,
      ...(changed.includes("baseAddress")
        ? { baseLatitude: null, baseLongitude: null, baseLocatedAt: null }
        : {}),
      updatedById: actor.id,
    },
    select: { id: true },
  });
  await logJobEvent(store, actor, "route_settings.updated", "route_settings", ROUTE_SETTINGS_ID, {
    changed,
  });
}

/**
 * Owner only: looks the base address up with the map service (one counted lookup). "not-found" when the
 * service cannot find it with confidence: the owner then places it by hand.
 */
export async function findBase(
  store: Pick<Db, "routeSettings" | "auditLog" | "$queryRaw">,
  actor: Actor,
  deps: { provider: MapsProvider; now?: Date },
): Promise<"found" | "not-found"> {
  assertRole(actor, OWNER_ONLY);
  const now = deps.now ?? new Date();
  const settings = await readRouteSettings(store);
  if (!settings.baseAddress) throw new DomainError("Enter the base address first.");
  if (!(await reserveLookups(store, "GEOCODE", 1, settings.geocodeCapPerMonth, now))) {
    throw new MapsError("CAP", MAPS_MESSAGES.cap);
  }
  const position = await deps.provider.geocode(`${settings.baseAddress}, South Africa`);
  if (!position) return "not-found";
  // Only if the address was not changed while the service was answering.
  const { count } = await store.routeSettings.updateMany({
    where: { id: ROUTE_SETTINGS_ID, baseAddress: settings.baseAddress },
    data: { baseLatitude: position.lat, baseLongitude: position.lng, baseLocatedAt: now },
  });
  if (count === 0) return "not-found";
  await logJobEvent(store, actor, "route_settings.base_located", "route_settings", ROUTE_SETTINGS_ID, {
    how: "map service",
  });
  return "found";
}

/** Owner only: the base position typed as "latitude, longitude" or taken from a full Google Maps link. */
export async function setBaseByHand(
  store: Pick<Db, "routeSettings" | "auditLog">,
  actor: Actor,
  text: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const position = parseCoordinates(text);
  if (!position) throw new DomainError(MAPS_MESSAGES.coordinates);
  const settings = await readRouteSettings(store);
  if (!settings.baseAddress) throw new DomainError("Enter the base address first.");
  await store.routeSettings.update({
    where: { id: ROUTE_SETTINGS_ID },
    data: { baseLatitude: position.lat, baseLongitude: position.lng, baseLocatedAt: now },
    select: { id: true },
  });
  await logJobEvent(store, actor, "route_settings.base_located", "route_settings", ROUTE_SETTINGS_ID, {
    how: "by hand",
  });
}
```

`setBaseByHand` needs the row to exist; it does whenever `baseAddress` is set (the row was created by `saveRouteSettings`). With no row, `readRouteSettings` has no address, so it throws "Enter the base address first." before the update: intended. If `logJobEvent` or `checked` have different names or signatures in `../jobs/store`, read that file and adapt the calls; keep the audit actions and the rule that audit payloads hold names of changed fields, never addresses.

- [ ] **Step 6: The barrel.** Create `packages/core/src/routes/index.ts`:

```ts
// Functions without an access check that touch data are deliberately NOT exported here: core code imports
// them directly (readRouteSettings, reserveLookups, getUsage).
export * from "./labels";
export {
  haversineMeters,
  isWalkable,
  needsWalkLookup,
  parseCoordinates,
  walkSecondsEstimate,
  WALK_PREFILTER_FACTOR,
  type Coord,
} from "./geo";
export {
  fakeMapsProvider,
  getMapsProvider,
  googleMapsProvider,
  MAPS_MESSAGES,
  MapsError,
  MAX_MATRIX_SIDE,
  type MapsErrorCode,
  type MapsMode,
  type MapsProvider,
  type MatrixCell,
} from "./maps";
export {
  parseRouteSettingsForm,
  routeSettingsInputSchema,
  type RouteSettingsInput,
} from "./schemas";
export {
  findBase,
  getRouteSettings,
  ROUTE_SETTINGS_ID,
  saveRouteSettings,
  setBaseByHand,
  type RouteSettingsValues,
} from "./settings";
export { monthKey, type UsageKind } from "./usage";
```

In `packages/core/src/index.ts`, replace the line `export * from "./routes/labels";` (added in Task 3) with `export * from "./routes";` (next to `export * from "./jobs";`).

- [ ] **Step 7: Run the unit tests and typecheck.** `npm.cmd run test -w @ace/core -- routes/` Expected: PASS (db tests skipped). `npm.cmd run typecheck -w @ace/core` Expected: PASS. If a barrel name clashes with another export in `packages/core/src/index.ts` (for example `Coord`), rename the clashing export in the routes barrel with `as` and say so in your report.

- [ ] **Step 8: Format and commit.**

```bash
npx prettier --write --end-of-line auto packages/core/src/routes packages/core/src/index.ts
git add packages/core/src/routes/usage.ts packages/core/src/routes/usage.test.ts packages/core/src/routes/usage.db.test.ts packages/core/src/routes/schemas.ts packages/core/src/routes/schemas.test.ts packages/core/src/routes/settings.ts packages/core/src/routes/settings.db.test.ts packages/core/src/routes/index.ts packages/core/src/index.ts
git commit -m "Route places: monthly lookup cap and the route settings

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

(If `prettier --write` reformatted files from earlier tasks, include them in this commit by explicit path.)

**Controller note:** after the migration is applied, run `npm.cmd run test:db -w @ace/core -- routes/usage.db.test.ts routes/settings.db.test.ts`. Expected PASS.

---

### Task 6: Places list, Find locations, and placing by hand

**Files:**
- Modify: `packages/core/src/routes/labels.ts` (add `ROUTE_MESSAGES`), `packages/core/src/routes/settings.ts` (use it), `packages/core/src/routes/index.ts`
- Create: `packages/core/src/routes/test-helpers.ts`
- Create: `packages/core/src/routes/locations.ts`, `locations.test.ts`, `locations.db.test.ts`

**Interfaces:**
- Consumes: `readRouteSettings` (Task 5), `reserveLookups` (Task 5), `MapsProvider`, `MAPS_MESSAGES`, `MapsError` (Task 4), `parseCoordinates` (Task 2), `describeRestrictions`, `LocationStatusValue` (Tasks 2 and 3), `JOB_MESSAGES.propertyNotFound`, `logJobEvent` from `../jobs/store`.
- Produces:
  - `labels.ts`: `ROUTE_MESSAGES = { noBaseAddress: "Enter the base address first.", noBase: "Find the base address on the map first, in Route settings.", samePlace: "Choose two different properties." }`.
  - `locations.ts`: `ACTIVE_PLACE` (a Prisma `where` for properties that take part in routes), `addressForLookup(parts): string`, `displayAddress(parts): string`, `LOCATIONS_PER_PRESS` (25), `type PlaceRow`, `type PlacesOverview`, `listPlaces(store, actor): Promise<PlacesOverview>`, `type FindLocationsResult = { found: number; notFound: number; remaining: number; capReached: boolean }`, `findLocations(store, actor, deps: { provider: MapsProvider; now?: Date }, opts?: { propertyId?: string; retryNotFound?: boolean; limit?: number }): Promise<FindLocationsResult>`, `setManualLocation(store, actor, propertyId: string, text: string, now?: Date): Promise<void>`.
  - `test-helpers.ts`: `routeSettingsInput(over?)`, `isolateProperties(tx, keepIds)`, `cleanRouteTables(tx)`, `placeAt(tx, propertyId, lat, lng, locatedAt?)`.

- [ ] **Step 1: Messages.** In `labels.ts` append:

```ts
/** Sentences the app compares against (to choose a fixed notice) as well as shows. */
export const ROUTE_MESSAGES = {
  noBaseAddress: "Enter the base address first.",
  noBase: "Find the base address on the map first, in Route settings.",
  samePlace: "Choose two different properties.",
} as const;
```

In `settings.ts` replace both literals `"Enter the base address first."` with `ROUTE_MESSAGES.noBaseAddress` (import it from `./labels`; the text is identical so the Task 5 tests still pass).

- [ ] **Step 2: Test helpers** `routes/test-helpers.ts`:

```ts
// Made-up rows for the route tests, written inside the test's rolled-back transaction.

import type { Prisma } from "../generated/prisma/client";
import type { RouteSettingsInput } from "./schemas";

type Tx = Prisma.TransactionClient;

export const routeSettingsInput = (over: Partial<RouteSettingsInput> = {}): RouteSettingsInput => ({
  baseAddress: "1 Made Up Yard, Testville",
  dayStartMinute: 450,
  dayLengthMinutes: 480,
  defaultOnSiteMinutes: 60,
  walkLimitMeters: 1000,
  maxMoveSuggestions: 10,
  geocodeCapPerMonth: 500,
  pairCapPerMonth: 20000,
  ...over,
});

/** Leaves only these properties active, so other rows in the development database cannot change a result. */
export async function isolateProperties(tx: Tx, keep: readonly string[]): Promise<void> {
  await tx.property.updateMany({
    where: { id: { notIn: [...keep] }, archivedAt: null },
    data: { archivedAt: new Date() },
  });
}

/** Empties the route tables (inside the test's transaction only). */
export async function cleanRouteTables(tx: Tx): Promise<void> {
  await tx.walkOverride.deleteMany({});
  await tx.travelTime.deleteMany({});
  await tx.mapsUsage.deleteMany({});
  await tx.routeSettings.deleteMany({});
}

/** Gives a property a found position. */
export async function placeAt(
  tx: Tx,
  propertyId: string,
  lat: number,
  lng: number,
  locatedAt: Date = new Date("2099-06-01T08:00:00Z"),
): Promise<void> {
  await tx.property.update({
    where: { id: propertyId },
    data: { latitude: lat, longitude: lng, locationStatus: "FOUND", locatedAt },
    select: { id: true },
  });
}
```

- [ ] **Step 3: Write the failing tests.**

`locations.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { addressForLookup, displayAddress } from "./locations";

const parts = {
  addressLine1: "12 Made Up Street",
  addressLine2: null,
  suburb: "Testville",
  city: "Boksburg",
  postalCode: "1459",
};

describe("addresses for the map service", () => {
  it("joins the parts that are filled in", () => {
    expect(displayAddress(parts)).toBe("12 Made Up Street, Testville, Boksburg, 1459");
    expect(displayAddress({ ...parts, addressLine2: "Unit 4", suburb: " ", postalCode: null })).toBe(
      "12 Made Up Street, Unit 4, Boksburg",
    );
  });

  it("adds the country so the lookup stays in South Africa", () => {
    expect(addressForLookup(parts)).toBe("12 Made Up Street, Testville, Boksburg, 1459, South Africa");
  });
});
```

`locations.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { JOB_MESSAGES } from "../jobs/store";
import { crew, makeJobProperty, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { findLocations, listPlaces, setManualLocation } from "./locations";
import { fakeMapsProvider, MAPS_MESSAGES, MapsError, type MapsProvider } from "./maps";
import { saveRouteSettings } from "./settings";
import { cleanRouteTables, isolateProperties, routeSettingsInput } from "./test-helpers";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];
const NOT_FOUND_ADDRESS = "1 ZZ E2E Not Found Road";

async function many(tx: Tx, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) ids.push((await makeJobProperty(tx)).propertyId);
  await isolateProperties(tx, ids);
  await cleanRouteTables(tx);
  return ids;
}

describe.skipIf(!dbTestsEnabled)("places and finding locations", () => {
  it("lists active properties only, with counts, to owner and manager but not crew", async () => {
    await withRollback(async (tx) => {
      const live = await makeJobProperty(tx);
      const archived = await makeJobProperty(tx);
      const archivedCustomer = await makeJobProperty(tx, { status: "ARCHIVED" });
      const anonymised = await makeJobProperty(tx);
      await tx.property.update({ where: { id: archived.propertyId }, data: { archivedAt: new Date() } });
      await tx.customer.update({ where: { id: anonymised.customerId }, data: { anonymisedAt: new Date() } });
      await isolateProperties(tx, [
        live.propertyId,
        archived.propertyId,
        archivedCustomer.propertyId,
        anonymised.propertyId,
      ]);
      const { places, counts } = await listPlaces(tx, manager);
      expect(places.map((p) => p.id)).toEqual([live.propertyId]);
      expect(counts).toEqual({ NONE: 1, FOUND: 0, NOT_FOUND: 0, MANUAL: 0 });
      expect(places[0]).toMatchObject({ locationStatus: "NONE", restrictions: null });
      await expect(listPlaces(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
      expect((await listPlaces(tx, owner)).places).toHaveLength(1);
    });
  });

  it("finds positions, counts each lookup, and writes an audit line without addresses", async () => {
    await withRollback(async (tx) => {
      const ids = await many(tx, 3);
      const result = await findLocations(tx, manager, { provider: fakeMapsProvider() });
      expect(result).toEqual({ found: 3, notFound: 0, remaining: 0, capReached: false });
      const rows = await tx.property.findMany({ where: { id: { in: ids } } });
      for (const row of rows) {
        expect(row.locationStatus).toBe("FOUND");
        expect(row.latitude).not.toBeNull();
        expect(row.locatedAt).not.toBeNull();
      }
      expect(await tx.mapsUsage.findFirst({ where: { kind: "GEOCODE" } })).toMatchObject({ count: 3 });
      const line = await tx.auditLog.findFirst({ where: { action: "route.locations_found" } });
      expect(line?.after).toEqual({ found: 3, notFound: 0, capReached: false });
    });
  });

  it("marks an address the service cannot find, and only looks again when asked to retry", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      await tx.property.update({ where: { id: id! }, data: { addressLine1: NOT_FOUND_ADDRESS } });
      const first = await findLocations(tx, manager, { provider: fakeMapsProvider() });
      expect(first).toMatchObject({ found: 0, notFound: 1 });
      expect((await tx.property.findUniqueOrThrow({ where: { id: id! } })).locationStatus).toBe("NOT_FOUND");
      const second = await findLocations(tx, manager, { provider: fakeMapsProvider() });
      expect(second).toMatchObject({ found: 0, notFound: 0 });
      const retry = await findLocations(tx, manager, { provider: fakeMapsProvider() }, { retryNotFound: true });
      expect(retry).toMatchObject({ found: 0, notFound: 1 });
    });
  });

  it("does at most one batch per press and says how many are left", async () => {
    await withRollback(async (tx) => {
      await many(tx, 3);
      const first = await findLocations(tx, manager, { provider: fakeMapsProvider() }, { limit: 2 });
      expect(first).toEqual({ found: 2, notFound: 0, remaining: 1, capReached: false });
      const second = await findLocations(tx, manager, { provider: fakeMapsProvider() }, { limit: 2 });
      expect(second).toEqual({ found: 1, notFound: 0, remaining: 0, capReached: false });
    });
  });

  it("stops at the monthly cap and says so", async () => {
    await withRollback(async (tx) => {
      await many(tx, 3);
      await saveRouteSettings(tx, owner, routeSettingsInput({ geocodeCapPerMonth: 2 }));
      const result = await findLocations(tx, manager, { provider: fakeMapsProvider() });
      expect(result).toEqual({ found: 2, notFound: 0, remaining: 1, capReached: true });
    });
  });

  it("keeps what was found before the map service failed, and rethrows the failure", async () => {
    await withRollback(async (tx) => {
      const ids = await many(tx, 3);
      let calls = 0;
      const flaky: MapsProvider = {
        ...fakeMapsProvider(),
        async geocode(address) {
          calls += 1;
          if (calls === 2) throw new MapsError("FAILED", MAPS_MESSAGES.failed);
          return fakeMapsProvider().geocode(address);
        },
      };
      await expect(findLocations(tx, manager, { provider: flaky })).rejects.toBeInstanceOf(MapsError);
      const rows = await tx.property.findMany({ where: { id: { in: ids } } });
      expect(rows.filter((r) => r.locationStatus === "FOUND")).toHaveLength(1);
    });
  });

  it("does not save a position for an address that was changed while it was being looked up", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      const racing: MapsProvider = {
        ...fakeMapsProvider(),
        async geocode(address) {
          await tx.property.update({ where: { id: id! }, data: { addressLine1: "99 Changed Street" } });
          return fakeMapsProvider().geocode(address);
        },
      };
      const result = await findLocations(tx, manager, { provider: racing });
      expect(result).toMatchObject({ found: 0, notFound: 0 });
      expect((await tx.property.findUniqueOrThrow({ where: { id: id! } })).locationStatus).toBe("NONE");
    });
  });

  it("finds one property again on request, but a failed search never wipes a hand-placed position", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      await setManualLocation(tx, manager, id!, "-26.2041, 28.0473");
      await tx.property.update({ where: { id: id! }, data: { addressLine1: NOT_FOUND_ADDRESS } });
      // The address changed in the database directly (no reset), so the position is still there.
      const result = await findLocations(tx, manager, { provider: fakeMapsProvider() }, { propertyId: id! });
      expect(result).toMatchObject({ found: 0, notFound: 1 });
      const row = await tx.property.findUniqueOrThrow({ where: { id: id! } });
      expect(row).toMatchObject({ locationStatus: "MANUAL", latitude: -26.2041 });
      await tx.property.update({ where: { id: id! }, data: { addressLine1: "12 Made Up Street" } });
      const again = await findLocations(tx, manager, { provider: fakeMapsProvider() }, { propertyId: id! });
      expect(again.found).toBe(1);
      expect((await tx.property.findUniqueOrThrow({ where: { id: id! } })).locationStatus).toBe("FOUND");
    });
  });

  it("refuses crew, and a property that is archived", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      await expect(findLocations(tx, crew, { provider: fakeMapsProvider() })).rejects.toBeInstanceOf(ForbiddenError);
      await tx.property.update({ where: { id: id! }, data: { archivedAt: new Date() } });
      await expect(
        findLocations(tx, manager, { provider: fakeMapsProvider() }, { propertyId: id! }),
      ).rejects.toThrow(JOB_MESSAGES.propertyNotFound);
    });
  });

  it("places a property by hand from coordinates or a full link, and refuses anything else", async () => {
    await withRollback(async (tx) => {
      const [id] = await many(tx, 1);
      await setManualLocation(tx, manager, id!, "https://www.google.com/maps/@-26.2041,28.0473,15z");
      expect(await tx.property.findUniqueOrThrow({ where: { id: id! } })).toMatchObject({
        locationStatus: "MANUAL",
        latitude: -26.2041,
        longitude: 28.0473,
      });
      await expect(setManualLocation(tx, manager, id!, "not a place")).rejects.toThrow(MAPS_MESSAGES.coordinates);
      await expect(setManualLocation(tx, crew, id!, "-26.2, 28.0")).rejects.toBeInstanceOf(ForbiddenError);
      await tx.property.update({ where: { id: id! }, data: { archivedAt: new Date() } });
      await expect(setManualLocation(tx, manager, id!, "-26.2, 28.0")).rejects.toBeInstanceOf(DomainError);
    });
  });
});
```

- [ ] **Step 4: Run to verify they fail.** `npm.cmd run test -w @ace/core -- routes/locations.test.ts` Expected: FAIL (module not found).

- [ ] **Step 5: Write `locations.ts`.**

```ts
// Which properties have a map position, finding positions with the map service, and placing by hand.

import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { JOB_MESSAGES, logJobEvent } from "../jobs/store";
import { parseCoordinates } from "./geo";
import { describeRestrictions, type LocationStatusValue } from "./labels";
import { MAPS_MESSAGES, type MapsProvider } from "./maps";
import { readRouteSettings } from "./settings";
import { reserveLookups } from "./usage";

/** Properties that take part in routes: not archived, and the customer is neither archived nor anonymised. */
export const ACTIVE_PLACE = {
  archivedAt: null,
  customer: { anonymisedAt: null, status: { not: "ARCHIVED" } },
} as const;

const ADDRESS_SELECT = {
  addressLine1: true,
  addressLine2: true,
  suburb: true,
  city: true,
  postalCode: true,
} as const;

type AddressParts = {
  addressLine1: string;
  addressLine2: string | null;
  suburb: string | null;
  city: string | null;
  postalCode: string | null;
};

/** The address on one line, leaving out the parts that are empty. */
export function displayAddress(p: AddressParts): string {
  return [p.addressLine1, p.addressLine2, p.suburb, p.city, p.postalCode]
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(", ");
}

/** What is sent to the map service: the address with the country added. */
export function addressForLookup(p: AddressParts): string {
  return `${displayAddress(p)}, South Africa`;
}

export type PlaceRow = {
  id: string;
  label: string;
  customerName: string;
  address: string;
  locationStatus: LocationStatusValue;
  latitude: number | null;
  longitude: number | null;
  locatedAt: Date | null;
  restrictions: string | null;
};

export type PlacesOverview = { places: PlaceRow[]; counts: Record<LocationStatusValue, number> };

/** Owner or manager: every active property with where it stands, and a count for each status. */
export async function listPlaces(
  store: Pick<Db, "property">,
  actor: Actor,
): Promise<PlacesOverview> {
  assertRole(actor, MANAGEMENT);
  const rows = await store.property.findMany({
    where: ACTIVE_PLACE,
    orderBy: [{ customer: { displayName: "asc" } }, { label: "asc" }],
    select: {
      id: true,
      label: true,
      ...ADDRESS_SELECT,
      locationStatus: true,
      latitude: true,
      longitude: true,
      locatedAt: true,
      allowedWeekdays: true,
      windowStartMinute: true,
      windowEndMinute: true,
      customer: { select: { displayName: true } },
    },
  });
  const counts: Record<LocationStatusValue, number> = { NONE: 0, FOUND: 0, NOT_FOUND: 0, MANUAL: 0 };
  const places = rows.map((row) => {
    counts[row.locationStatus] += 1;
    return {
      id: row.id,
      label: row.label,
      customerName: row.customer.displayName,
      address: displayAddress(row),
      locationStatus: row.locationStatus,
      latitude: row.latitude,
      longitude: row.longitude,
      locatedAt: row.locatedAt,
      restrictions: describeRestrictions(
        row.allowedWeekdays,
        row.windowStartMinute,
        row.windowEndMinute,
      ),
    };
  });
  return { places, counts };
}

/** At most this many addresses are looked up in one press, so a press stays short. */
export const LOCATIONS_PER_PRESS = 25;

export type FindLocationsResult = {
  found: number;
  notFound: number;
  remaining: number;
  capReached: boolean;
};

const ANY_STATUS: LocationStatusValue[] = ["NONE", "FOUND", "NOT_FOUND", "MANUAL"];
const LOOKUP_STATUSES: LocationStatusValue[] = ["NONE", "NOT_FOUND"];

/**
 * Owner or manager: looks up the position of properties that have none yet (or, with `retryNotFound`, the ones
 * not found before), up to `limit` (never more than 25) per call, or of just `propertyId`. Each lookup is counted
 * against the monthly cap first. A result is saved only if the address did not change meanwhile, and a search
 * that finds nothing never wipes a position that is already there.
 *
 * Call it with the plain database client, NOT inside one rolling-back transaction, so every lookup that was
 * paid for is kept even if a later one fails. The failure of the map service is thrown after the audit line.
 */
export async function findLocations(
  store: Pick<Db, "property" | "routeSettings" | "auditLog" | "$queryRaw">,
  actor: Actor,
  deps: { provider: MapsProvider; now?: Date },
  opts: { propertyId?: string; retryNotFound?: boolean; limit?: number } = {},
): Promise<FindLocationsResult> {
  assertRole(actor, MANAGEMENT);
  const now = deps.now ?? new Date();
  const settings = await readRouteSettings(store);
  const limit = Math.min(Math.max(Math.trunc(opts.limit ?? LOCATIONS_PER_PRESS), 1), LOCATIONS_PER_PRESS);
  const wanted: LocationStatusValue[] = opts.retryNotFound ? LOOKUP_STATUSES : ["NONE"];
  const writable = opts.propertyId ? ANY_STATUS : wanted;

  const batch = await store.property.findMany({
    where: opts.propertyId
      ? { ...ACTIVE_PLACE, id: opts.propertyId }
      : { ...ACTIVE_PLACE, locationStatus: { in: wanted } },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true, ...ADDRESS_SELECT },
  });
  if (opts.propertyId && batch.length === 0) throw new DomainError(JOB_MESSAGES.propertyNotFound);

  let found = 0;
  let notFound = 0;
  let capReached = false;
  let failure: unknown = null;
  for (const property of batch) {
    if (!(await reserveLookups(store, "GEOCODE", 1, settings.geocodeCapPerMonth, now))) {
      capReached = true;
      break;
    }
    let position;
    try {
      position = await deps.provider.geocode(addressForLookup(property));
    } catch (error) {
      failure = error;
      break;
    }
    const unchanged = {
      id: property.id,
      addressLine1: property.addressLine1,
      addressLine2: property.addressLine2,
      suburb: property.suburb,
      city: property.city,
      postalCode: property.postalCode,
    };
    const { count } = position
      ? await store.property.updateMany({
          where: { ...unchanged, locationStatus: { in: writable } },
          data: {
            latitude: position.lat,
            longitude: position.lng,
            locationStatus: "FOUND",
            locatedAt: now,
          },
        })
      : await store.property.updateMany({
          where: { ...unchanged, locationStatus: { in: LOOKUP_STATUSES } },
          data: { latitude: null, longitude: null, locationStatus: "NOT_FOUND", locatedAt: now },
        });
    if (position) found += count;
    else notFound += 1;
  }

  const remaining = await store.property.count({
    where: { ...ACTIVE_PLACE, locationStatus: "NONE" },
  });
  if (found + notFound > 0) {
    await logJobEvent(store, actor, "route.locations_found", "property", opts.propertyId ?? "all", {
      found,
      notFound,
      capReached,
    });
  }
  if (failure) throw failure;
  return { found, notFound, remaining, capReached };
}

/** Owner or manager: a position typed as "latitude, longitude" or taken from a full Google Maps link. */
export async function setManualLocation(
  store: Pick<Db, "property" | "auditLog">,
  actor: Actor,
  propertyId: string,
  text: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const position = parseCoordinates(text);
  if (!position) throw new DomainError(MAPS_MESSAGES.coordinates);
  const { count } = await store.property.updateMany({
    where: { ...ACTIVE_PLACE, id: propertyId },
    data: {
      latitude: position.lat,
      longitude: position.lng,
      locationStatus: "MANUAL",
      locatedAt: now,
    },
  });
  if (count === 0) throw new DomainError(JOB_MESSAGES.propertyNotFound);
  await logJobEvent(store, actor, "route.location_set", "property", propertyId, { how: "by hand" });
}
```

Note for the "not found" branch: a lookup that finds nothing counts as `notFound` even when the update was skipped because a position was already there (the person asked, and the service could not confirm it). If a `where ... in:` typing complaint appears for `locationStatus`, the arrays are already typed `LocationStatusValue[]`; if Prisma wants its own enum type, import `LocationStatus` from `../generated/prisma/client` and use that type for the three constants instead.

- [ ] **Step 6: Barrel.** In `routes/index.ts` add:

```ts
export {
  addressForLookup,
  displayAddress,
  findLocations,
  listPlaces,
  LOCATIONS_PER_PRESS,
  setManualLocation,
  type FindLocationsResult,
  type PlaceRow,
  type PlacesOverview,
} from "./locations";
```

(`ACTIVE_PLACE` stays out of the barrel: other core files import it directly.)

- [ ] **Step 7: Run and commit.** `npm.cmd run test -w @ace/core -- routes/` Expected: PASS (db tests skipped). `npm.cmd run typecheck -w @ace/core` Expected: PASS.

```bash
npx prettier --write --end-of-line auto packages/core/src/routes
git add packages/core/src/routes/labels.ts packages/core/src/routes/settings.ts packages/core/src/routes/index.ts packages/core/src/routes/test-helpers.ts packages/core/src/routes/locations.ts packages/core/src/routes/locations.test.ts packages/core/src/routes/locations.db.test.ts
git commit -m "Route places: the places list, Find locations and placing by hand

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

**Controller note:** after the migration is applied, run `npm.cmd run test:db -w @ace/core -- routes/locations.db.test.ts routes/settings.db.test.ts`. Expected PASS.

---

### Task 7: Time on site, walk overrides and travel times

**Files:**
- Create: `packages/core/src/routes/on-site.ts`, `on-site.test.ts`, `on-site.db.test.ts`
- Create: `packages/core/src/routes/walk.ts`, `walk.test.ts`, `walk.db.test.ts`
- Create: `packages/core/src/routes/travel.ts`, `travel.test.ts`, `travel.db.test.ts`
- Modify: `packages/core/src/routes/index.ts`

**Interfaces:**
- Consumes: `ACTIVE_PLACE` (Task 6), `readRouteSettings`, `RouteSettingsValues` (Task 5), `reserveLookups`, `getUsage` (Task 5), `MapsProvider`, `MapsMode`, `MAX_MATRIX_SIDE` (Task 4), `haversineMeters`, `needsWalkLookup`, `Coord` (Task 2), `BASE_NODE`, `ROUTE_MESSAGES` (Tasks 2 and 6), test helpers (Task 6).
- Produces:
  - `on-site.ts`: `onSiteMinutes(samples: readonly number[], fallback: number): number`, `learnedOnSiteMinutes(store: Pick<Db, "$queryRaw">, actor): Promise<Map<string, number>>` (property id to learned minutes; only properties with at least 2 finished visits appear).
  - `walk.ts`: `orderIds(a, b): [string, string]`, `walkKey(a, b): string` (`"low:high"`), `readWalkOverrides(store: Pick<Db, "walkOverride">): Promise<Map<string, boolean>>` (no role check, not in the barrel), `setWalkOverride(store: Pick<Db, "walkOverride" | "property" | "auditLog">, actor, a: string, b: string, walkable: boolean | null): Promise<void>` (null removes the override), `type WalkOverrideRow`, `listWalkOverrides(store: Pick<Db, "walkOverride">, actor): Promise<WalkOverrideRow[]>`.
  - `travel.ts`: `UNREACHABLE_SECONDS` (86400), `UNREACHABLE_METERS` (1000000), `MAX_ELEMENTS_PER_RUN` (2500), `type TravelNode`, `type TravelRequest`, `planRequests(nodes, pending, mode)`, `countWalkablePairs(rows, overrides, limitMeters)`, `type RefreshResult = { fetched: number; remaining: number; capReached: boolean }`, `refreshTravelTimes(store, actor, deps: { provider: MapsProvider; now?: Date }, opts?: { maxElements?: number }): Promise<RefreshResult>`, `type TravelStatus`, `getTravelStatus(store, actor, now?)`. A saved row with `seconds >= UNREACHABLE_SECONDS` means "no route found": later stages must treat it as unusable.

#### Part A: time on site

- [ ] **Step 1: Write the failing tests.** `on-site.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { onSiteMinutes } from "./on-site";

describe("onSiteMinutes", () => {
  it("uses the default until there are two finished visits", () => {
    expect(onSiteMinutes([], 60)).toBe(60);
    expect(onSiteMinutes([45], 60)).toBe(60);
  });

  it("takes the middle of the last five, so one odd visit does not move it", () => {
    expect(onSiteMinutes([40, 50, 60], 60)).toBe(50);
    expect(onSiteMinutes([40, 50], 60)).toBe(45);
    expect(onSiteMinutes([40, 41, 42, 43, 400], 60)).toBe(42);
  });

  it("looks at the newest five only (newest first)", () => {
    // The newest five are 10, 10, 10, 200, 200 (middle 10). All six would give 105.
    expect(onSiteMinutes([10, 10, 10, 200, 200, 200], 60)).toBe(10);
  });

  it("keeps the answer between 10 minutes and 8 hours, and ignores nonsense", () => {
    expect(onSiteMinutes([2, 3], 60)).toBe(10);
    expect(onSiteMinutes([700, 900], 60)).toBe(480);
    expect(onSiteMinutes([0, -5, Number.NaN, 30], 60)).toBe(60);
  });
});
```

`on-site.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, makeJobProperty, makeTeam, makeVisit, manager } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { learnedOnSiteMinutes } from "./on-site";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

/** A finished visit that took `minutes` on site, on its own day (the nth day of June 2099). */
async function finished(tx: Tx, propertyId: string, teamId: string, day: number, minutes: number) {
  const date = `2099-06-${String(day).padStart(2, "0")}`;
  const visitId = await makeVisit(tx, { propertyId, teamId, date, status: "COMPLETED" });
  const arrivedAt = new Date(`${date}T08:00:00Z`);
  await tx.visit.update({
    where: { id: visitId },
    data: { arrivedAt, completedAt: new Date(arrivedAt.getTime() + minutes * 60_000) },
    select: { id: true },
  });
}

describe.skipIf(!dbTestsEnabled)("learned time on site", () => {
  it("learns from finished visits, newest five, and leaves out properties with fewer than two", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const many = await makeJobProperty(tx);
      const one = await makeJobProperty(tx);
      // Oldest first on the calendar: the first visit (200 min) falls outside the newest five.
      await finished(tx, many.propertyId, teamId, 1, 200);
      for (const [i, minutes] of [40, 50, 60, 50, 45].entries()) {
        await finished(tx, many.propertyId, teamId, i + 2, minutes);
      }
      await finished(tx, one.propertyId, teamId, 1, 45);
      const learned = await learnedOnSiteMinutes(tx, manager);
      expect(learned.get(many.propertyId)).toBe(50);
      expect(learned.has(one.propertyId)).toBe(false);
    });
  });

  it("ignores visits that never finished, and refuses crew", async () => {
    await withRollback(async (tx) => {
      const teamId = await makeTeam(tx);
      const { propertyId } = await makeJobProperty(tx);
      await finished(tx, propertyId, teamId, 1, 40);
      await makeVisit(tx, { propertyId, teamId, date: "2099-06-02", status: "PLANNED" });
      await makeVisit(tx, { propertyId, teamId, date: "2099-06-03", status: "MISSED" });
      expect((await learnedOnSiteMinutes(tx, manager)).has(propertyId)).toBe(false);
      await expect(learnedOnSiteMinutes(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
```

If the `visits` table has a CHECK constraint that refuses the direct `arrivedAt`/`completedAt` update for a COMPLETED visit (read the `20261205120000_jobs` migration), set the fields it asks for in the same update.

- [ ] **Step 2: Run to verify they fail.** `npm.cmd run test -w @ace/core -- routes/on-site.test.ts` Expected: FAIL (module not found).

- [ ] **Step 3: Write `on-site.ts`.**

```ts
// How long a team usually spends at a property: the middle of the last five finished visits.

import { assertRole, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";

export const ON_SITE_SAMPLES = 5;
export const ON_SITE_MIN_SAMPLES = 2;
export const ON_SITE_MIN = 10;
export const ON_SITE_MAX = 480;

/**
 * Minutes on site from the durations of finished visits, newest first. Fewer than two usable durations gives
 * `fallback`. Otherwise the middle of the newest five, kept between 10 minutes and 8 hours.
 */
export function onSiteMinutes(samples: readonly number[], fallback: number): number {
  const usable = samples
    .slice(0, ON_SITE_SAMPLES)
    .filter((minutes) => Number.isFinite(minutes) && minutes > 0);
  if (usable.length < ON_SITE_MIN_SAMPLES) return fallback;
  const sorted = [...usable].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Math.min(ON_SITE_MAX, Math.max(ON_SITE_MIN, Math.round(median)));
}

/**
 * Owner or manager: for every property with at least two finished visits (arrived and completed), the learned
 * minutes on site. A property that is not in the map uses the default from the route settings.
 */
export async function learnedOnSiteMinutes(
  store: Pick<Db, "$queryRaw">,
  actor: Actor,
): Promise<Map<string, number>> {
  assertRole(actor, MANAGEMENT);
  const rows = await store.$queryRaw<{ propertyId: string; minutes: number }[]>`
    SELECT "propertyId", "minutes"::float8 AS "minutes"
    FROM (
      SELECT "propertyId",
             EXTRACT(EPOCH FROM ("completedAt" - "arrivedAt")) / 60.0 AS "minutes",
             ROW_NUMBER() OVER (PARTITION BY "propertyId" ORDER BY "completedAt" DESC) AS "rn"
      FROM "visits"
      WHERE "status" = 'COMPLETED'
        AND "arrivedAt" IS NOT NULL
        AND "completedAt" IS NOT NULL
        AND "completedAt" > "arrivedAt"
    ) AS "finished"
    WHERE "rn" <= ${ON_SITE_SAMPLES}
    ORDER BY "propertyId", "rn"`;
  const byProperty = new Map<string, number[]>();
  for (const row of rows) {
    const list = byProperty.get(row.propertyId) ?? [];
    list.push(Number(row.minutes));
    byProperty.set(row.propertyId, list);
  }
  const learned = new Map<string, number>();
  for (const [propertyId, samples] of byProperty) {
    if (samples.length >= ON_SITE_MIN_SAMPLES) learned.set(propertyId, onSiteMinutes(samples, 0));
  }
  return learned;
}
```

- [ ] **Step 4: Run and commit.** `npm.cmd run test -w @ace/core -- routes/on-site.test.ts` Expected: PASS; `npm.cmd run typecheck -w @ace/core` Expected: PASS.

```bash
npx prettier --write --end-of-line auto packages/core/src/routes/on-site.ts packages/core/src/routes/on-site.test.ts packages/core/src/routes/on-site.db.test.ts
git add packages/core/src/routes/on-site.ts packages/core/src/routes/on-site.test.ts packages/core/src/routes/on-site.db.test.ts
git commit -m "Route places: time on site learned from finished visits

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

#### Part B: walk overrides

- [ ] **Step 5: Write the failing tests.** `walk.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { orderIds, walkKey } from "./walk";

describe("walk keys", () => {
  it("puts the smaller id first whichever way round, and ignores letter case", () => {
    const a = "0a000000-0000-4000-8000-000000000001";
    const b = "0b000000-0000-4000-8000-000000000002";
    expect(orderIds(a, b)).toEqual([a, b]);
    expect(orderIds(b, a)).toEqual([a, b]);
    expect(walkKey(b, a)).toBe(`${a}:${b}`);
    expect(walkKey(a.toUpperCase(), b)).toBe(`${a}:${b}`);
  });
});
```

`walk.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { DomainError, ForbiddenError } from "../customers/access";
import { JOB_MESSAGES } from "../jobs/store";
import { crew, makeJobProperty, manager } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { ROUTE_MESSAGES } from "./labels";
import { listWalkOverrides, readWalkOverrides, setWalkOverride, walkKey } from "./walk";

describe.skipIf(!dbTestsEnabled)("walk overrides", () => {
  it("keeps one row per pair whichever way round the two are given", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      await setWalkOverride(tx, manager, b.propertyId, a.propertyId, false);
      const rows = await tx.walkOverride.findMany({
        where: { propertyAId: { in: [a.propertyId, b.propertyId] } },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ walkable: false });
      expect(rows[0]!.propertyAId < rows[0]!.propertyBId).toBe(true);
      const map = await readWalkOverrides(tx);
      expect(map.get(walkKey(a.propertyId, b.propertyId))).toBe(false);
    });
  });

  it("removes the override when set back to automatic", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, null);
      expect((await readWalkOverrides(tx)).has(walkKey(a.propertyId, b.propertyId))).toBe(false);
    });
  });

  it("writes nothing when nothing changes", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, null);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      const before = await tx.auditLog.count({ where: { action: "route.walk_override_set" } });
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      expect(await tx.auditLog.count({ where: { action: "route.walk_override_set" } })).toBe(before);
    });
  });

  it("refuses one property twice, an archived property, and crew", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await expect(setWalkOverride(tx, manager, a.propertyId, a.propertyId, true)).rejects.toThrow(
        ROUTE_MESSAGES.samePlace,
      );
      await expect(setWalkOverride(tx, crew, a.propertyId, b.propertyId, true)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      await tx.property.update({ where: { id: b.propertyId }, data: { archivedAt: new Date() } });
      await expect(setWalkOverride(tx, manager, a.propertyId, b.propertyId, true)).rejects.toThrow(
        JOB_MESSAGES.propertyNotFound,
      );
      await expect(
        setWalkOverride(tx, manager, a.propertyId, "not-an-id", true),
      ).rejects.toBeInstanceOf(DomainError);
    });
  });

  it("lists the overrides with names for both properties", async () => {
    await withRollback(async (tx) => {
      const a = await makeJobProperty(tx);
      const b = await makeJobProperty(tx);
      await setWalkOverride(tx, manager, a.propertyId, b.propertyId, true);
      const rows = (await listWalkOverrides(tx, manager)).filter(
        (r) => r.propertyAId === a.propertyId || r.propertyBId === a.propertyId,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.walkable).toBe(true);
      expect(rows[0]!.aName).toContain("ZZ E2E");
      expect(rows[0]!.bName).toContain("ZZ E2E");
      await expect(listWalkOverrides(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
```

- [ ] **Step 6: Write `walk.ts`.**

```ts
// Staff can say two properties are walkable from one to the other (even when far) or never walkable (even
// when close). No override means the distance rule decides. One row per pair; the smaller id is A.

import { z } from "zod";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { JOB_MESSAGES, logJobEvent } from "../jobs/store";
import { ROUTE_MESSAGES } from "./labels";
import { ACTIVE_PLACE } from "./locations";

/** The two ids with the smaller first (ids are compared as lower case text, which matches the database). */
export function orderIds(a: string, b: string): [string, string] {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? [x, y] : [y, x];
}

/** "smaller:larger", the same whichever way round the two are given. */
export function walkKey(a: string, b: string): string {
  const [low, high] = orderIds(a, b);
  return `${low}:${high}`;
}

/** Every override as pair key to walkable. No role check: not in the barrel. */
export async function readWalkOverrides(
  store: Pick<Db, "walkOverride">,
): Promise<Map<string, boolean>> {
  const rows = await store.walkOverride.findMany({
    select: { propertyAId: true, propertyBId: true, walkable: true },
  });
  return new Map(rows.map((r) => [walkKey(r.propertyAId, r.propertyBId), r.walkable]));
}

const idSchema = z.uuid();

/**
 * Owner or manager: `true` = walkable, `false` = never walkable, `null` = back to automatic (removes the row).
 * A save that changes nothing writes nothing.
 */
export async function setWalkOverride(
  store: Pick<Db, "walkOverride" | "property" | "auditLog">,
  actor: Actor,
  a: string,
  b: string,
  walkable: boolean | null,
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  if (!idSchema.safeParse(a).success || !idSchema.safeParse(b).success) {
    throw new DomainError(JOB_MESSAGES.propertyNotFound);
  }
  if (a.toLowerCase() === b.toLowerCase()) throw new DomainError(ROUTE_MESSAGES.samePlace);
  const [low, high] = orderIds(a, b);
  const active = await store.property.count({
    where: { ...ACTIVE_PLACE, id: { in: [low, high] } },
  });
  if (active !== 2) throw new DomainError(JOB_MESSAGES.propertyNotFound);

  const existing = await store.walkOverride.findUnique({
    where: { propertyAId_propertyBId: { propertyAId: low, propertyBId: high } },
    select: { walkable: true },
  });
  if ((existing?.walkable ?? null) === walkable) return;
  if (walkable === null) {
    await store.walkOverride.deleteMany({ where: { propertyAId: low, propertyBId: high } });
  } else {
    await store.walkOverride.upsert({
      where: { propertyAId_propertyBId: { propertyAId: low, propertyBId: high } },
      create: { propertyAId: low, propertyBId: high, walkable, updatedById: actor.id },
      update: { walkable, updatedById: actor.id },
      select: { propertyAId: true },
    });
  }
  await logJobEvent(store, actor, "route.walk_override_set", "walk_override", `${low}:${high}`, {
    walkable: walkable === null ? "automatic" : walkable ? "walkable" : "never",
  });
}

export type WalkOverrideRow = {
  propertyAId: string;
  propertyBId: string;
  aName: string;
  bName: string;
  walkable: boolean;
};

/** Owner or manager: the overrides with a name for each property ("Customer, property label"). */
export async function listWalkOverrides(
  store: Pick<Db, "walkOverride">,
  actor: Actor,
): Promise<WalkOverrideRow[]> {
  assertRole(actor, MANAGEMENT);
  const select = { label: true, customer: { select: { displayName: true } } } as const;
  const rows = await store.walkOverride.findMany({
    orderBy: { updatedAt: "desc" },
    select: {
      propertyAId: true,
      propertyBId: true,
      walkable: true,
      propertyA: { select },
      propertyB: { select },
    },
  });
  const name = (p: { label: string; customer: { displayName: string } }) =>
    `${p.customer.displayName}, ${p.label}`;
  return rows.map((r) => ({
    propertyAId: r.propertyAId,
    propertyBId: r.propertyBId,
    aName: name(r.propertyA),
    bName: name(r.propertyB),
    walkable: r.walkable,
  }));
}
```

(`updatedById` must match how Task 1 declared `WalkOverride.updatedById` as `String?`: `actor.id` is a string. If `Actor` has no `id` field, read `customers/access.ts` and use what `logJobEvent` uses for the acting person.)

- [ ] **Step 7: Run and commit.** `npm.cmd run test -w @ace/core -- routes/walk.test.ts` Expected: PASS; typecheck PASS.

```bash
npx prettier --write --end-of-line auto packages/core/src/routes/walk.ts packages/core/src/routes/walk.test.ts packages/core/src/routes/walk.db.test.ts
git add packages/core/src/routes/walk.ts packages/core/src/routes/walk.test.ts packages/core/src/routes/walk.db.test.ts
git commit -m "Route places: walk overrides

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

#### Part C: travel times

- [ ] **Step 8: Write the failing tests.** `travel.test.ts` (pure):

```ts
import { describe, expect, it } from "vitest";
import { countWalkablePairs, planRequests, UNREACHABLE_METERS, type TravelNode } from "./travel";

const node = (key: string, i = 0): TravelNode => ({
  key,
  coord: { lat: -26.2 - i * 0.001, lng: 28.0 },
  locatedAt: new Date(0),
});
const pairs = (keys: string[]) => {
  const set = new Set<string>();
  for (const a of keys) for (const b of keys) if (a !== b) set.add(`${a}|${b}`);
  return set;
};

describe("planRequests", () => {
  it("asks for one whole rectangle when most pairs are needed", () => {
    const nodes = ["a", "b", "c", "d"].map(node);
    const requests = planRequests(nodes, pairs(["a", "b", "c", "d"]), "DRIVE");
    expect(requests).toHaveLength(1);
    expect(requests[0]!.origins).toHaveLength(4);
    expect(requests[0]!.destinations).toHaveLength(4);
    expect(requests[0]!.wanted).toHaveLength(12);
  });

  it("asks one origin at a time when only a few pairs are needed", () => {
    const nodes = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"].map(node);
    const requests = planRequests(nodes, new Set(["a|b", "c|d"]), "WALK");
    expect(requests.map((r) => [r.origins.length, r.destinations.length])).toEqual([
      [1, 1],
      [1, 1],
    ]);
    expect(requests.flatMap((r) => r.wanted)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("never sends more than 25 places a side and covers every pair exactly once", () => {
    const keys = Array.from({ length: 30 }, (_, i) => `n${i}`);
    const requests = planRequests(keys.map((k, i) => node(k, i)), pairs(keys), "DRIVE");
    for (const r of requests) {
      expect(r.origins.length).toBeLessThanOrEqual(25);
      expect(r.destinations.length).toBeLessThanOrEqual(25);
    }
    const wanted = requests.flatMap((r) => r.wanted.map(([a, b]) => `${a}|${b}`));
    expect(wanted).toHaveLength(30 * 29);
    expect(new Set(wanted).size).toBe(30 * 29);
  });

  it("asks for nothing when nothing is pending", () => {
    expect(planRequests(["a", "b"].map(node), new Set(), "DRIVE")).toEqual([]);
  });
});

describe("countWalkablePairs", () => {
  const rows = [
    { fromNode: "a", toNode: "b", meters: 300 },
    { fromNode: "b", toNode: "a", meters: 320 },
    { fromNode: "a", toNode: "c", meters: 4000 },
    { fromNode: "c", toNode: "d", meters: UNREACHABLE_METERS },
  ];

  it("counts a pair once when it is within the limit either way", () => {
    expect(countWalkablePairs(rows, new Map(), 1000)).toBe(1);
  });

  it("lets staff add a pair that is too far and remove one that is close", () => {
    expect(countWalkablePairs(rows, new Map([["a:c", true]]), 1000)).toBe(2);
    expect(countWalkablePairs(rows, new Map([["a:b", false]]), 1000)).toBe(0);
  });

  it("counts nothing automatically when the limit is zero", () => {
    expect(countWalkablePairs(rows, new Map(), 0)).toBe(0);
  });
});
```

`travel.db.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import { crew, makeJobProperty, manager, owner } from "../jobs/test-helpers";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { ROUTE_MESSAGES } from "./labels";
import { fakeMapsProvider, MAPS_MESSAGES, MapsError, type MapsProvider } from "./maps";
import { saveRouteSettings } from "./settings";
import { cleanRouteTables, isolateProperties, placeAt, routeSettingsInput } from "./test-helpers";
import { getTravelStatus, refreshTravelTimes, UNREACHABLE_SECONDS } from "./travel";
import { setWalkOverride } from "./walk";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];
const T0 = new Date("2099-06-01T08:00:00Z");
const T1 = new Date("2099-06-01T08:10:00Z");
const T2 = new Date("2099-06-01T08:20:00Z");
const T3 = new Date("2099-06-01T08:30:00Z");

/** The base, two properties 25 metres apart (A and B) and one 15 km away (C). */
async function world(tx: Tx, settings: Parameters<typeof routeSettingsInput>[0] = {}) {
  const a = (await makeJobProperty(tx)).propertyId;
  const b = (await makeJobProperty(tx)).propertyId;
  const c = (await makeJobProperty(tx)).propertyId;
  await isolateProperties(tx, [a, b, c]);
  await cleanRouteTables(tx);
  await saveRouteSettings(tx, owner, routeSettingsInput(settings));
  await tx.routeSettings.update({
    where: { id: "singleton" },
    data: { baseLatitude: -26.2, baseLongitude: 28.0, baseLocatedAt: T0 },
  });
  await placeAt(tx, a, -26.2001, 28.0001, T0);
  await placeAt(tx, b, -26.2002, 28.0003, T0);
  await placeAt(tx, c, -26.3, 28.1, T0);
  return { a, b, c };
}

const rowCount = (tx: Tx, mode: "DRIVE" | "WALK") => tx.travelTime.count({ where: { mode } });

describe.skipIf(!dbTestsEnabled)("travel times", () => {
  it("fetches every drive pair and only the walks that could be walkable, and counts the elements", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const result = await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      expect(result).toEqual({ fetched: 14, remaining: 0, capReached: false });
      expect(await rowCount(tx, "DRIVE")).toBe(12);
      expect(await rowCount(tx, "WALK")).toBe(2);
      // One 4 by 4 rectangle for the drives (16) and two single walks (2).
      expect(await tx.mapsUsage.findFirst({ where: { kind: "ROUTE_PAIRS" } })).toMatchObject({ count: 18 });
      const line = await tx.auditLog.findFirst({ where: { action: "route.travel_times_updated" } });
      expect(line?.after).toEqual({ pairs: 14, capReached: false });
    });
  });

  it("fetches nothing the second time", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      const again = await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T2 });
      expect(again).toEqual({ fetched: 0, remaining: 0, capReached: false });
      expect(await tx.mapsUsage.findFirst({ where: { kind: "ROUTE_PAIRS" } })).toMatchObject({ count: 18 });
    });
  });

  it("fetches again only the pairs of a property whose position changed", async () => {
    await withRollback(async (tx) => {
      const { a } = await world(tx);
      await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      await placeAt(tx, a, -26.2005, 28.0005, T2);
      const result = await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T3 });
      // A to and from base, B and C (6 drives) and A to and from B (2 walks).
      expect(result.fetched).toBe(8);
      const untouched = await tx.travelTime.findFirstOrThrow({
        where: { mode: "DRIVE", fromNode: { not: a }, toNode: { not: a } },
      });
      expect(untouched.fetchedAt.getTime()).toBe(T1.getTime());
      const touched = await tx.travelTime.findFirstOrThrow({ where: { mode: "DRIVE", fromNode: a } });
      expect(touched.fetchedAt.getTime()).toBe(T3.getTime());
    });
  });

  it("stops at a limit per press and finishes on the next press", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const first = await refreshTravelTimes(
        tx,
        manager,
        { provider: fakeMapsProvider(), now: T1 },
        { maxElements: 16 },
      );
      expect(first).toEqual({ fetched: 12, remaining: 2, capReached: false });
      const second = await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T2 });
      expect(second).toEqual({ fetched: 2, remaining: 0, capReached: false });
    });
  });

  it("does not fetch past the monthly cap", async () => {
    await withRollback(async (tx) => {
      await world(tx, { pairCapPerMonth: 5 });
      const result = await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      expect(result).toEqual({ fetched: 0, remaining: 14, capReached: true });
      expect(await tx.travelTime.count()).toBe(0);
    });
  });

  it("saves 'no route' for a pair the service has no answer for, so it is not asked again", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const empty: MapsProvider = { ...fakeMapsProvider(), matrix: async () => [] };
      await refreshTravelTimes(tx, manager, { provider: empty, now: T1 });
      const row = await tx.travelTime.findFirstOrThrow({ where: { mode: "DRIVE" } });
      expect(row.seconds).toBe(UNREACHABLE_SECONDS);
      const again = await refreshTravelTimes(tx, manager, { provider: empty, now: T2 });
      expect(again.fetched).toBe(0);
    });
  });

  it("keeps what was fetched before a failure, and rethrows it", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      const flaky: MapsProvider = {
        ...fakeMapsProvider(),
        async matrix(origins, destinations, mode) {
          if (mode === "WALK") throw new MapsError("FAILED", MAPS_MESSAGES.failed);
          return fakeMapsProvider().matrix(origins, destinations, mode);
        },
      };
      await expect(
        refreshTravelTimes(tx, manager, { provider: flaky, now: T1 }),
      ).rejects.toBeInstanceOf(MapsError);
      expect(await rowCount(tx, "DRIVE")).toBe(12);
      expect(await rowCount(tx, "WALK")).toBe(0);
    });
  });

  it("needs the base to be found first, and refuses crew", async () => {
    await withRollback(async (tx) => {
      await world(tx);
      await tx.routeSettings.update({
        where: { id: "singleton" },
        data: { baseLatitude: null, baseLongitude: null, baseLocatedAt: null },
      });
      await expect(
        refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 }),
      ).rejects.toThrow(ROUTE_MESSAGES.noBase);
      await expect(
        refreshTravelTimes(tx, crew, { provider: fakeMapsProvider(), now: T1 }),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
  });

  it("reports what is waiting, what is walkable, and this month's use", async () => {
    await withRollback(async (tx) => {
      const { a, c } = await world(tx);
      const before = await getTravelStatus(tx, manager, T1);
      expect(before).toMatchObject({
        baseReady: true,
        locatedCount: 3,
        drivePending: 12,
        walkPending: 2,
        walkablePairs: 0,
        lastFetchedAt: null,
      });
      await refreshTravelTimes(tx, manager, { provider: fakeMapsProvider(), now: T1 });
      const after = await getTravelStatus(tx, manager, T1);
      expect(after).toMatchObject({ drivePending: 0, walkPending: 0, walkablePairs: 1 });
      expect(after.lastFetchedAt?.getTime()).toBe(T1.getTime());
      expect(after.usage.routePairs).toBe(18);
      expect(after.caps).toEqual({ geocode: 500, routePairs: 20000 });
      await setWalkOverride(tx, manager, a, c, true);
      expect((await getTravelStatus(tx, manager, T1)).walkablePairs).toBe(2);
      await expect(getTravelStatus(tx, crew, T1)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
```

- [ ] **Step 9: Run to verify the unit tests fail.** `npm.cmd run test -w @ace/core -- routes/travel.test.ts` Expected: FAIL (module not found).

- [ ] **Step 10: Write `travel.ts`.**

```ts
// Saved drive and walking times between the base and the properties, fetched from the map service on a
// button press (never on a page view). A saved row is "stale" when either end's position was set after it.

import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Db } from "../db";
import { logJobEvent } from "../jobs/store";
import { haversineMeters, needsWalkLookup, type Coord } from "./geo";
import { BASE_NODE, ROUTE_MESSAGES } from "./labels";
import { ACTIVE_PLACE } from "./locations";
import { MAX_MATRIX_SIDE, type MapsMode, type MapsProvider } from "./maps";
import { readRouteSettings, type RouteSettingsValues } from "./settings";
import { getUsage, reserveLookups } from "./usage";
import { readWalkOverrides } from "./walk";

/** Saved in place of a time when the service found no route: later stages must treat it as unusable. */
export const UNREACHABLE_SECONDS = 86_400;
export const UNREACHABLE_METERS = 1_000_000;
/** The most map elements one press may use, so a press stays short. Press again for the rest. */
export const MAX_ELEMENTS_PER_RUN = 2500;
/** A rectangle is fetched whole when at least one cell in this many is needed. */
const DENSE_ENOUGH = 4;

export type TravelNode = { key: string; coord: Coord; locatedAt: Date };
export type TravelRequest = {
  mode: MapsMode;
  origins: TravelNode[];
  destinations: TravelNode[];
  wanted: [string, string][];
};

const pairKey = (from: string, to: string) => `${from}|${to}`;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Turns the pairs still needed (`"from|to"` keys) into map requests of at most 25 by 25. A rectangle that needs
 * at least a quarter of its cells is one request; a sparser one is one request per origin, asking only for the
 * destinations needed. Pure.
 */
export function planRequests(
  nodes: readonly TravelNode[],
  pending: ReadonlySet<string>,
  mode: MapsMode,
): TravelRequest[] {
  const requests: TravelRequest[] = [];
  const blocks = chunk(nodes, MAX_MATRIX_SIDE);
  for (const origins of blocks) {
    for (const destinations of blocks) {
      const needed: [TravelNode, TravelNode][] = [];
      for (const from of origins) {
        for (const to of destinations) {
          if (from.key !== to.key && pending.has(pairKey(from.key, to.key))) needed.push([from, to]);
        }
      }
      if (needed.length === 0) continue;
      if (needed.length * DENSE_ENOUGH >= origins.length * destinations.length) {
        requests.push({
          mode,
          origins,
          destinations,
          wanted: needed.map(([from, to]) => [from.key, to.key]),
        });
        continue;
      }
      for (const from of origins) {
        const to = needed.filter(([f]) => f.key === from.key).map(([, t]) => t);
        if (to.length === 0) continue;
        requests.push({
          mode,
          origins: [from],
          destinations: to,
          wanted: to.map((t) => [from.key, t.key]),
        });
      }
    }
  }
  return requests;
}

/**
 * How many property pairs count as walkable: within the limit on a saved walk in either direction, then staff
 * overrides (key "smaller:larger") add or remove pairs. A "no route" row never counts. Pure.
 */
export function countWalkablePairs(
  rows: readonly { fromNode: string; toNode: string; meters: number }[],
  overrides: ReadonlyMap<string, boolean>,
  limitMeters: number,
): number {
  const walkable = new Set<string>();
  const key = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  if (limitMeters > 0) {
    for (const row of rows) {
      if (row.meters < UNREACHABLE_METERS && row.meters <= limitMeters) {
        walkable.add(key(row.fromNode, row.toNode));
      }
    }
  }
  for (const [pair, value] of overrides) {
    if (value) walkable.add(pair);
    else walkable.delete(pair);
  }
  return walkable.size;
}

type TravelState = {
  settings: RouteSettingsValues;
  nodes: TravelNode[];
  propertyNodes: TravelNode[];
  pendingDrive: Set<string>;
  pendingWalk: Set<string>;
  walkRows: { fromNode: string; toNode: string; meters: number }[];
  lastFetchedAt: Date | null;
};

/** What exists and what is missing or stale. No role check: callers have checked it. */
async function loadState(
  store: Pick<Db, "property" | "routeSettings" | "travelTime">,
): Promise<TravelState> {
  const settings = await readRouteSettings(store);
  const properties = await store.property.findMany({
    where: { ...ACTIVE_PLACE, locationStatus: { in: ["FOUND", "MANUAL"] } },
    orderBy: { id: "asc" },
    select: { id: true, latitude: true, longitude: true, locatedAt: true },
  });
  const propertyNodes: TravelNode[] = [];
  for (const p of properties) {
    if (p.latitude !== null && p.longitude !== null && p.locatedAt !== null) {
      propertyNodes.push({ key: p.id, coord: { lat: p.latitude, lng: p.longitude }, locatedAt: p.locatedAt });
    }
  }
  const nodes: TravelNode[] = [...propertyNodes];
  if (
    settings.baseLatitude !== null &&
    settings.baseLongitude !== null &&
    settings.baseLocatedAt !== null
  ) {
    nodes.unshift({
      key: BASE_NODE,
      coord: { lat: settings.baseLatitude, lng: settings.baseLongitude },
      locatedAt: settings.baseLocatedAt,
    });
  }

  const saved = await store.travelTime.findMany({
    select: { fromNode: true, toNode: true, mode: true, meters: true, fetchedAt: true },
  });
  const have = new Map(saved.map((r) => [`${r.mode}|${pairKey(r.fromNode, r.toNode)}`, r.fetchedAt.getTime()]));
  const fresh = (mode: MapsMode, from: TravelNode, to: TravelNode) =>
    (have.get(`${mode}|${pairKey(from.key, to.key)}`) ?? -1) >=
    Math.max(from.locatedAt.getTime(), to.locatedAt.getTime());

  const pendingDrive = new Set<string>();
  for (const from of nodes) {
    for (const to of nodes) {
      if (from.key !== to.key && !fresh("DRIVE", from, to)) pendingDrive.add(pairKey(from.key, to.key));
    }
  }
  const pendingWalk = new Set<string>();
  for (const from of propertyNodes) {
    for (const to of propertyNodes) {
      if (from.key === to.key) continue;
      if (!needsWalkLookup(haversineMeters(from.coord, to.coord), settings.walkLimitMeters)) continue;
      if (!fresh("WALK", from, to)) pendingWalk.add(pairKey(from.key, to.key));
    }
  }
  const propertyKeys = new Set(propertyNodes.map((n) => n.key));
  return {
    settings,
    nodes,
    propertyNodes,
    pendingDrive,
    pendingWalk,
    walkRows: saved.filter(
      (r) => r.mode === "WALK" && propertyKeys.has(r.fromNode) && propertyKeys.has(r.toNode),
    ),
    lastFetchedAt: saved.reduce<Date | null>(
      (latest, r) => (latest === null || r.fetchedAt > latest ? r.fetchedAt : latest),
      null,
    ),
  };
}

export type RefreshResult = { fetched: number; remaining: number; capReached: boolean };

/** Writes the answers of one request: a "no route" row for every wanted pair the service left out. */
async function saveAnswers(
  store: Pick<Db, "$executeRaw">,
  request: TravelRequest,
  cells: readonly { from: number; to: number; seconds: number; meters: number }[],
  at: Date,
): Promise<void> {
  const answers = new Map(cells.map((c) => [`${c.from}|${c.to}`, c]));
  const originIndex = new Map(request.origins.map((n, i) => [n.key, i]));
  const destinationIndex = new Map(request.destinations.map((n, i) => [n.key, i]));
  const froms: string[] = [];
  const tos: string[] = [];
  const seconds: number[] = [];
  const meters: number[] = [];
  for (const [from, to] of request.wanted) {
    const cell = answers.get(`${originIndex.get(from)}|${destinationIndex.get(to)}`);
    froms.push(from);
    tos.push(to);
    seconds.push(cell?.seconds ?? UNREACHABLE_SECONDS);
    meters.push(cell?.meters ?? UNREACHABLE_METERS);
  }
  const stamp = at.toISOString();
  await store.$executeRaw`
    INSERT INTO "travel_times" ("fromNode", "toNode", "mode", "seconds", "meters", "fetchedAt")
    SELECT u."f", u."t", ${request.mode}::"TravelMode", u."s", u."m",
           (${stamp}::timestamptz AT TIME ZONE 'UTC')
    FROM unnest(${froms}::text[], ${tos}::text[], ${seconds}::int[], ${meters}::int[]) AS u("f", "t", "s", "m")
    ON CONFLICT ("fromNode", "toNode", "mode")
    DO UPDATE SET "seconds" = EXCLUDED."seconds", "meters" = EXCLUDED."meters", "fetchedAt" = EXCLUDED."fetchedAt"`;
}

/**
 * Owner or manager: fetches the drive times between the base and every located property, and the walking
 * times between properties close enough to be walkable, for the pairs that are missing or stale. Each request
 * is counted against the monthly cap first. At most `maxElements` (default 2500) per call; press again for
 * the rest. The base must have been found.
 *
 * Call it with the plain database client, NOT inside one rolling-back transaction, so the answers that were
 * paid for are kept even if a later request fails. A failure of the map service is thrown after the audit line.
 */
export async function refreshTravelTimes(
  store: Pick<
    Db,
    "property" | "routeSettings" | "travelTime" | "auditLog" | "$queryRaw" | "$executeRaw"
  >,
  actor: Actor,
  deps: { provider: MapsProvider; now?: Date },
  opts: { maxElements?: number } = {},
): Promise<RefreshResult> {
  assertRole(actor, MANAGEMENT);
  const startedAt = deps.now ?? new Date();
  const state = await loadState(store);
  if (!state.nodes.some((n) => n.key === BASE_NODE)) throw new DomainError(ROUTE_MESSAGES.noBase);

  const requests = [
    ...planRequests(state.nodes, state.pendingDrive, "DRIVE"),
    ...planRequests(state.propertyNodes, state.pendingWalk, "WALK"),
  ];
  const total = requests.reduce((sum, r) => sum + r.wanted.length, 0);
  const budget = Math.max(Math.trunc(opts.maxElements ?? MAX_ELEMENTS_PER_RUN), 1);

  let spent = 0;
  let fetched = 0;
  let capReached = false;
  let failure: unknown = null;
  for (const request of requests) {
    const cost = request.origins.length * request.destinations.length;
    if (spent > 0 && spent + cost > budget) break;
    if (!(await reserveLookups(store, "ROUTE_PAIRS", cost, state.settings.pairCapPerMonth, startedAt))) {
      capReached = true;
      break;
    }
    spent += cost;
    let cells;
    try {
      cells = await deps.provider.matrix(
        request.origins.map((n) => n.coord),
        request.destinations.map((n) => n.coord),
        request.mode,
      );
    } catch (error) {
      failure = error;
      break;
    }
    await saveAnswers(store, request, cells, startedAt);
    fetched += request.wanted.length;
  }

  if (fetched > 0) {
    await logJobEvent(store, actor, "route.travel_times_updated", "route_travel_times", "all", {
      pairs: fetched,
      capReached,
    });
  }
  if (failure) throw failure;
  return { fetched, remaining: total - fetched, capReached };
}

export type TravelStatus = {
  baseReady: boolean;
  locatedCount: number;
  drivePending: number;
  walkPending: number;
  walkablePairs: number;
  lastFetchedAt: Date | null;
  usage: { geocode: number; routePairs: number };
  caps: { geocode: number; routePairs: number };
};

/** Owner or manager: what is saved, what is waiting for a fetch, and this month's use against the caps. */
export async function getTravelStatus(
  store: Pick<Db, "property" | "routeSettings" | "travelTime" | "walkOverride" | "mapsUsage">,
  actor: Actor,
  now: Date = new Date(),
): Promise<TravelStatus> {
  assertRole(actor, MANAGEMENT);
  const state = await loadState(store);
  const known = new Set(state.propertyNodes.map((n) => n.key));
  const overrides = new Map(
    [...(await readWalkOverrides(store))].filter(([pair]) =>
      pair.split(":").every((id) => known.has(id)),
    ),
  );
  return {
    baseReady: state.nodes.some((n) => n.key === BASE_NODE),
    locatedCount: state.propertyNodes.length,
    drivePending: state.pendingDrive.size,
    walkPending: state.pendingWalk.size,
    walkablePairs: countWalkablePairs(state.walkRows, overrides, state.settings.walkLimitMeters),
    lastFetchedAt: state.lastFetchedAt,
    usage: await getUsage(store, now),
    caps: { geocode: state.settings.geocodeCapPerMonth, routePairs: state.settings.pairCapPerMonth },
  };
}
```

If Prisma refuses the array parameters of the raw insert (`unnest(${froms}::text[], ...)`), replace the statement with a multi-row `VALUES` built with `Prisma.sql` and `Prisma.join` (chunks of 500 rows) and keep the same columns, the same cast of `${request.mode}` and the same `ON CONFLICT` clause; the tests do not change.

The saved `seconds` and `meters` of a drive that has the same place at both ends are never fetched (`from.key !== to.key`). Two properties at exactly the same position are distinct keys and are fetched normally.

- [ ] **Step 11: Barrel.** In `routes/index.ts` add:

```ts
export { learnedOnSiteMinutes, onSiteMinutes } from "./on-site";
export { listWalkOverrides, setWalkOverride, walkKey, type WalkOverrideRow } from "./walk";
export {
  getTravelStatus,
  MAX_ELEMENTS_PER_RUN,
  refreshTravelTimes,
  UNREACHABLE_METERS,
  UNREACHABLE_SECONDS,
  type RefreshResult,
  type TravelStatus,
} from "./travel";
```

(`readWalkOverrides` and `planRequests` stay out of the barrel.)

- [ ] **Step 12: Run and commit.** `npm.cmd run test -w @ace/core -- routes/` Expected: PASS (db tests skipped). `npm.cmd run typecheck -w @ace/core` Expected: PASS. `npm.cmd run lint -w @ace/core` Expected: PASS.

```bash
npx prettier --write --end-of-line auto packages/core/src/routes
git add packages/core/src/routes/travel.ts packages/core/src/routes/travel.test.ts packages/core/src/routes/travel.db.test.ts packages/core/src/routes/index.ts
git commit -m "Route places: travel times between the base and the properties

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

**Controller note:** after the migration is applied, run `npm.cmd run test:db -w @ace/core -- routes/` and expect every route database test to PASS.

---

### Task 8: The owner's Route settings page

**Files:**
- Modify: `packages/core/src/routes/settings.ts`, `packages/core/src/routes/settings.db.test.ts`, `packages/core/src/routes/index.ts` (add `getRouteUsage`)
- Create: `apps/admin/src/lib/route-notice.ts`
- Create: `apps/admin/src/app/(staff)/settings/routes/page.tsx`, `actions.ts`, `settings-form.tsx`
- Modify: `apps/admin/src/app/(staff)/layout.tsx` (owner nav link); the env pass-through list if the repo has one (Step 6)

**Interfaces:**
- Consumes: everything from Task 5 (`getRouteSettings`, `saveRouteSettings`, `findBase`, `setBaseByHand`, `parseRouteSettingsForm`), `getMapsProvider`, `MapsError`, `MAPS_MESSAGES`, `ROUTE_MESSAGES`, `minutesToTime`, `formatDateTimeSA`.
- Produces: `getRouteUsage(store: Pick<Db, "routeSettings" | "mapsUsage">, actor, now?): Promise<{ geocode: number; routePairs: number; caps: { geocode: number; routePairs: number } }>` (owner or manager); `routeNoticeCode(error: unknown): string` and `ROUTE_ERROR_NOTICES: Record<string, NoticeText>` in `apps/admin/src/lib/route-notice.ts` (used again by Task 9); the page `/settings/routes`.

- [ ] **Step 1: `getRouteUsage` with its test.** In `settings.ts` add (imports `getUsage` from `./usage`; `readRouteSettings` is in the same file):

```ts
/** Owner or manager: this month's Google lookups with the caps they count against. */
export async function getRouteUsage(
  store: Pick<Db, "routeSettings" | "mapsUsage">,
  actor: Actor,
  now: Date = new Date(),
): Promise<{
  geocode: number;
  routePairs: number;
  caps: { geocode: number; routePairs: number };
}> {
  assertRole(actor, MANAGEMENT);
  const settings = await readRouteSettings(store);
  const used = await getUsage(store, now);
  return {
    ...used,
    caps: { geocode: settings.geocodeCapPerMonth, routePairs: settings.pairCapPerMonth },
  };
}
```

Change the existing import `import { reserveLookups } from "./usage";` to `import { getUsage, reserveLookups } from "./usage";`. Export `getRouteUsage` in the `./settings` block of `routes/index.ts`. Add this test inside the `describe` of `settings.db.test.ts` (and import `getRouteUsage`):

```ts
  it("shows this month's lookups with the caps, to owner and manager, not to crew", async () => {
    await withRollback(async (tx) => {
      await clean(tx);
      await saveRouteSettings(tx, owner, input({ geocodeCapPerMonth: 40, pairCapPerMonth: 900 }));
      await findBase(tx, owner, { provider: fakeMapsProvider(), now: new Date("2099-06-15T10:00:00Z") });
      const usage = await getRouteUsage(tx, manager, new Date("2099-06-15T10:00:00Z"));
      expect(usage).toEqual({ geocode: 1, routePairs: 0, caps: { geocode: 40, routePairs: 900 } });
      await expect(getRouteUsage(tx, crew)).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
```

Run: `npm.cmd run typecheck -w @ace/core` Expected: PASS.

- [ ] **Step 2: Notices shared by both route pages** `apps/admin/src/lib/route-notice.ts`:

```ts
import "server-only";
import {
  DomainError,
  ForbiddenError,
  JOB_MESSAGES,
  MAPS_MESSAGES,
  MapsError,
  ROUTE_MESSAGES,
} from "@ace/core";
import { redirect } from "next/navigation";
import type { NoticeText } from "@/components/notice";

/** Fixed words for the refusals both route pages can show. Only the code travels in the address bar. */
export const ROUTE_ERROR_NOTICES: Record<string, NoticeText> = {
  cap: { text: MAPS_MESSAGES.cap, ok: false },
  "not-set-up": { text: MAPS_MESSAGES.notConfigured, ok: false },
  "maps-failed": { text: MAPS_MESSAGES.failed, ok: false },
  "bad-coordinates": { text: MAPS_MESSAGES.coordinates, ok: false },
  "no-base-address": { text: ROUTE_MESSAGES.noBaseAddress, ok: false },
  "no-base": { text: ROUTE_MESSAGES.noBase, ok: false },
  "same-place": { text: ROUTE_MESSAGES.samePlace, ok: false },
  "property-not-found": { text: JOB_MESSAGES.propertyNotFound, ok: false },
  cannot: { text: "That could not be done. Refresh the page and try again.", ok: false },
};

/**
 * For buttons that cannot show an error themselves: a refused role goes to /forbidden, a refusal the user can
 * fix becomes a fixed code, anything unexpected is thrown again. Call it from a catch block.
 */
export function routeNoticeCode(error: unknown): string {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (error instanceof MapsError) {
    return error.code === "CAP" ? "cap" : error.code === "NOT_CONFIGURED" ? "not-set-up" : "maps-failed";
  }
  if (!(error instanceof DomainError)) throw error;
  switch (error.message) {
    case MAPS_MESSAGES.coordinates:
      return "bad-coordinates";
    case ROUTE_MESSAGES.noBaseAddress:
      return "no-base-address";
    case ROUTE_MESSAGES.noBase:
      return "no-base";
    case ROUTE_MESSAGES.samePlace:
      return "same-place";
    case JOB_MESSAGES.propertyNotFound:
      return "property-not-found";
    default:
      return "cannot";
  }
}
```

- [ ] **Step 3: Actions** `apps/admin/src/app/(staff)/settings/routes/actions.ts`:

```ts
"use server";

import {
  findBase,
  getDb,
  getMapsProvider,
  inTx,
  OWNER_ONLY,
  parseRouteSettingsForm,
  saveRouteSettings,
  setBaseByHand,
} from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { failure, formValues, type FormState } from "@/lib/form";
import { routeNoticeCode } from "@/lib/route-notice";

const PAGE = "/settings/routes";

/** Owner only: save the route settings. */
export async function saveRouteSettingsAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const staff = await requireStaff(OWNER_ONLY);
  const actor = await toActor(staff);
  const values = formValues(formData);
  const parsed = parseRouteSettingsForm(values);
  if (!parsed.ok) {
    return {
      error: "Check the boxes marked below.",
      fieldErrors: parsed.fieldErrors,
      values,
      nonce: Date.now(),
    };
  }
  try {
    await inTx((tx) => saveRouteSettings(tx, actor, parsed.data));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`${PAGE}?notice=saved`);
}

/**
 * Owner only: look the base address up on the map. Runs on the plain database client (not one rolling-back
 * transaction) so the counted lookup is kept whatever happens next.
 */
export async function findBaseAction(): Promise<void> {
  const staff = await requireStaff(OWNER_ONLY);
  const actor = await toActor(staff);
  let code: string;
  try {
    const result = await findBase(getDb(), actor, { provider: getMapsProvider() });
    code = result === "found" ? "base-found" : "base-not-found";
  } catch (error) {
    code = routeNoticeCode(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}

/** Owner only: place the base from typed coordinates or a full Google Maps link. */
export async function placeBaseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const staff = await requireStaff(OWNER_ONLY);
  const actor = await toActor(staff);
  const values = formValues(formData);
  try {
    await inTx((tx) => setBaseByHand(tx, actor, values.coordinates ?? ""));
  } catch (error) {
    return failure(error, values);
  }
  redirect(`${PAGE}?notice=base-placed`);
}
```

If `failure(error, values)` rethrows non-domain errors itself (read `apps/admin/src/lib/form.ts`), nothing more is needed; if it does not handle `MapsError`/`ForbiddenError` the way the other owner actions rely on, follow `settings/jobs/actions.ts`, which uses it the same way.

- [ ] **Step 4: The form** `apps/admin/src/app/(staff)/settings/routes/settings-form.tsx`:

```tsx
"use client";

import { useFocusOnFeedback } from "@ace/ui/use-focus-on-feedback";
import { useActionState, useRef } from "react";
import { buttonClass } from "@/components/auth-card";
import { FormMessage, TextField } from "@/components/form";
import { placeBaseAction, saveRouteSettingsAction } from "./actions";

export type RouteSettingsFormValues = {
  baseAddress: string;
  dayStart: string;
  dayLengthHours: string;
  defaultOnSiteMinutes: string;
  walkLimitMeters: string;
  maxMoveSuggestions: string;
  geocodeCapPerMonth: string;
  pairCapPerMonth: string;
};

/** The base, the working day, time on site, walking and the monthly lookup limits (owner only). */
export function RouteSettingsForm({ initial }: { initial: RouteSettingsFormValues }) {
  const [state, action, pending] = useActionState(saveRouteSettingsAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  const v = state?.values ?? initial;
  const e = state?.fieldErrors ?? {};
  return (
    <form ref={formRef} action={action} className="space-y-6">
      <div key={state?.nonce ?? "initial"} className="space-y-6">
        <TextField
          label="Base address"
          name="baseAddress"
          defaultValue={v.baseAddress}
          error={e.baseAddress}
          hint="Where every team starts and ends the day. Changing it clears the base position, so find it again after saving."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Day starts at"
            name="dayStart"
            type="time"
            required
            defaultValue={v.dayStart}
            error={e.dayStart}
          />
          <TextField
            label="Working day, in hours"
            name="dayLengthHours"
            required
            inputMode="decimal"
            defaultValue={v.dayLengthHours}
            error={e.dayLengthHours}
            hint="Driving and working together, like 8 or 7.5"
          />
          <TextField
            label="Usual time at a property, in minutes"
            name="defaultOnSiteMinutes"
            required
            inputMode="numeric"
            defaultValue={v.defaultOnSiteMinutes}
            error={e.defaultOnSiteMinutes}
            hint="Used until a property has two finished visits to learn from"
          />
          <TextField
            label="Walking limit, in metres"
            name="walkLimitMeters"
            required
            inputMode="numeric"
            defaultValue={v.walkLimitMeters}
            error={e.walkLimitMeters}
            hint="Two properties this close on foot count as walkable. 0 turns walking off."
          />
          <TextField
            label="Address lookups allowed a month"
            name="geocodeCapPerMonth"
            required
            inputMode="numeric"
            defaultValue={v.geocodeCapPerMonth}
            error={e.geocodeCapPerMonth}
            hint="Each address looked up on the map counts as one"
          />
          <TextField
            label="Travel time lookups allowed a month"
            name="pairCapPerMonth"
            required
            inputMode="numeric"
            defaultValue={v.pairCapPerMonth}
            error={e.pairCapPerMonth}
            hint="Each pair of places counts as one"
          />
        </div>
        <input type="hidden" name="maxMoveSuggestions" value={v.maxMoveSuggestions} />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={`${buttonClass} sm:w-auto`}>
        {pending ? "Saving..." : "Save"}
      </button>
    </form>
  );
}

/** Place the base by hand when the map service cannot find the address. */
export function PlaceBaseForm() {
  const [state, action, pending] = useActionState(placeBaseAction, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusOnFeedback(formRef, state?.nonce);
  return (
    <form ref={formRef} action={action} className="space-y-3">
      <div key={state?.nonce ?? "initial"}>
        <TextField
          label="Latitude and longitude, or a full Google Maps link"
          name="coordinates"
          required
          defaultValue={state?.values?.coordinates}
          error={state?.fieldErrors?.coordinates}
          hint="In Google Maps, right-click the spot and click the numbers to copy them, like -26.2041, 28.0473"
        />
      </div>
      <FormMessage error={state?.error} />
      <button type="submit" disabled={pending} className={`${buttonClass} sm:w-auto`}>
        {pending ? "Saving..." : "Place the base here"}
      </button>
    </form>
  );
}
```

(`maxMoveSuggestions` is kept as a hidden value: it is used from the move suggestions stage on, so it has no visible box yet.)

- [ ] **Step 5: The page** `apps/admin/src/app/(staff)/settings/routes/page.tsx`:

```tsx
import {
  formatDateTimeSA,
  getDb,
  getRouteSettings,
  getRouteUsage,
  minutesToTime,
  OWNER_ONLY,
} from "@ace/core";
import { secondaryButtonClass } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { ROUTE_ERROR_NOTICES } from "@/lib/route-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { findBaseAction } from "./actions";
import { PlaceBaseForm, RouteSettingsForm } from "./settings-form";

const NOTICES: Record<string, NoticeText> = {
  saved: { text: "Saved.", ok: true },
  "base-found": { text: "The base was found on the map.", ok: true },
  "base-not-found": {
    text: "The map could not find that address with confidence. Check the address, or place the base by hand below.",
    ok: false,
  },
  "base-placed": { text: "The base is placed.", ok: true },
  ...ROUTE_ERROR_NOTICES,
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10">
      <h2 className="font-display text-lg font-semibold text-forest">{title}</h2>
      {children}
    </section>
  );
}

export default async function RouteSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  const staff = await requireStaff(OWNER_ONLY); // owner only
  const actor = await toActor(staff);
  const sp = await searchParams;
  const db = getDb();
  const s = await getRouteSettings(db, actor);
  const usage = await getRouteUsage(db, actor);
  const based = s.baseLatitude !== null && s.baseLongitude !== null;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-forest">Route settings</h1>
        <p className="mt-2 text-sm text-charcoal/70">
          Where the teams start the day and how the day is planned. Map lookups use Google Maps and
          are only done when someone presses a button on the Routes page.
        </p>
      </div>
      <Notice notice={noticeFor(first(sp.notice), NOTICES)} />

      <Section title="Settings">
        <RouteSettingsForm
          initial={{
            baseAddress: s.baseAddress ?? "",
            dayStart: minutesToTime(s.dayStartMinute),
            dayLengthHours: String(s.dayLengthMinutes / 60),
            defaultOnSiteMinutes: String(s.defaultOnSiteMinutes),
            walkLimitMeters: String(s.walkLimitMeters),
            maxMoveSuggestions: String(s.maxMoveSuggestions),
            geocodeCapPerMonth: String(s.geocodeCapPerMonth),
            pairCapPerMonth: String(s.pairCapPerMonth),
          }}
        />
      </Section>

      <Section title="Base position">
        <p className="text-sm">
          {s.baseAddress ? s.baseAddress : "No base address yet. Enter it above and save."}
        </p>
        <p className="text-sm text-charcoal/70">
          {based && s.baseLocatedAt
            ? `On the map (${s.baseLatitude?.toFixed(4)}, ${s.baseLongitude?.toFixed(4)}), set ${formatDateTimeSA(s.baseLocatedAt)}.`
            : "Not on the map yet."}
        </p>
        {s.baseAddress ? (
          <form action={findBaseAction}>
            <PendingButton
              label="Find the base on the map"
              pendingLabel="Looking..."
              className={secondaryButtonClass}
            />
          </form>
        ) : null}
        {s.baseAddress ? <PlaceBaseForm /> : null}
      </Section>

      <Section title="Map lookups this month">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-charcoal/60">Address lookups</dt>
            <dd className="font-semibold">
              {usage.geocode} of {usage.caps.geocode}
            </dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Travel time lookups</dt>
            <dd className="font-semibold">
              {usage.routePairs} of {usage.caps.routePairs}
            </dd>
          </div>
        </dl>
        <p className="text-sm text-charcoal/70">
          The limits stop a mistake from running up the Google bill. Also set a budget alert in the
          Google Cloud billing page.
        </p>
      </Section>
    </div>
  );
}
```

If `formatDateTimeSA` or `first` or `PendingButton` live at different paths, copy the imports from `settings/jobs/page.tsx` (same relative depth).

- [ ] **Step 6: Nav link and environment list.** In `apps/admin/src/app/(staff)/layout.tsx`, directly after the owner-only "Job settings" link block add:

```tsx
            {staff.role === "OWNER" ? (
              <Link href="/settings/routes" className="text-charcoal/80 hover:text-forest">
                Route settings
              </Link>
            ) : null}
```

Run `rg -n "REPORT_MEDIA_SECRET" --glob "!node_modules" --glob "!.next" .` from the repo root. For every config file that lists server environment variable names (for example `turbo.json` `globalEnv`/`env`, an env validation module, a deploy note), add `GOOGLE_MAPS_API_KEY` and `MAPS_PROVIDER` next to it, in the same style. Do not add either key to any file that is shipped to the browser.

- [ ] **Step 7: Checks.** `npm.cmd run typecheck -w @ace/core`, `npm.cmd run typecheck -w @ace/admin`, `npm.cmd run lint -w @ace/admin`. Expected: PASS. Then:

```bash
npx prettier --write --end-of-line auto "apps/admin/src/app/(staff)/settings/routes" apps/admin/src/lib/route-notice.ts "apps/admin/src/app/(staff)/layout.tsx" packages/core/src/routes
git add packages/core/src/routes/settings.ts packages/core/src/routes/settings.db.test.ts packages/core/src/routes/index.ts apps/admin/src/lib/route-notice.ts "apps/admin/src/app/(staff)/settings/routes/page.tsx" "apps/admin/src/app/(staff)/settings/routes/actions.ts" "apps/admin/src/app/(staff)/settings/routes/settings-form.tsx" "apps/admin/src/app/(staff)/layout.tsx"
git commit -m "Route places: the owner's Route settings page

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

(Add any env list file changed in this step to the `git add`, by path.)

---

### Task 9: The Routes page (places, travel times, walking)

**Files:**
- Create: `apps/admin/src/app/(staff)/jobs/routes/page.tsx`, `apps/admin/src/app/(staff)/jobs/routes/actions.ts`
- Modify: `apps/admin/src/app/(staff)/jobs/page.tsx` (a "Routes" button)

**Interfaces:**
- Consumes: `listPlaces`, `findLocations`, `setManualLocation`, `getTravelStatus`, `refreshTravelTimes`, `listWalkOverrides`, `setWalkOverride`, `learnedOnSiteMinutes`, `getRouteSettings`, `getMapsProvider`, `LOCATION_STATUS_LABELS`, `formatDateTimeSA` from `@ace/core`; `routeNoticeCode`, `ROUTE_ERROR_NOTICES` (Task 8).
- Produces: the page `/jobs/routes` for owner and manager.

- [ ] **Step 1: Actions** `apps/admin/src/app/(staff)/jobs/routes/actions.ts`. Lookups run on the plain database client (`getDb()`), never inside `inTx`, so every paid lookup is kept:

```ts
"use server";

import {
  findLocations,
  getDb,
  getMapsProvider,
  inTx,
  MANAGEMENT,
  refreshTravelTimes,
  setManualLocation,
  setWalkOverride,
  type Actor,
} from "@ace/core";
import { redirect } from "next/navigation";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { routeNoticeCode } from "@/lib/route-notice";

const PAGE = "/jobs/routes";
const idSchema = z.uuid();
const choiceSchema = z.enum(["walkable", "never", "automatic"]);

/** The signed-in owner or manager, as core expects. Every action starts with this. */
async function managementActor(): Promise<Actor> {
  return toActor(await requireStaff(MANAGEMENT));
}

/** Find the position of properties that have none (or, with `retry`, those not found before). */
export async function findLocationsAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  let target: string;
  try {
    const result = await findLocations(
      getDb(),
      actor,
      { provider: getMapsProvider() },
      { retryNotFound: formData.get("retry") === "1" },
    );
    target = `${PAGE}?notice=${result.capReached ? "located-cap" : "located"}&found=${result.found}&notFound=${result.notFound}&remaining=${result.remaining}`;
  } catch (error) {
    target = `${PAGE}?notice=${routeNoticeCode(error)}`;
  }
  redirect(target);
}

/** Look one property up again. */
export async function findOneLocationAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const propertyId = idSchema.safeParse(formData.get("propertyId"));
  if (!propertyId.success) redirect(`${PAGE}?notice=cannot`);
  let target: string;
  try {
    const result = await findLocations(
      getDb(),
      actor,
      { provider: getMapsProvider() },
      { propertyId: propertyId.data },
    );
    target = `${PAGE}?notice=${result.capReached ? "located-cap" : "located"}&found=${result.found}&notFound=${result.notFound}&remaining=${result.remaining}`;
  } catch (error) {
    target = `${PAGE}?notice=${routeNoticeCode(error)}`;
  }
  redirect(target);
}

/** Place one property by hand from typed coordinates or a full Google Maps link. */
export async function manualLocationAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const propertyId = idSchema.safeParse(formData.get("propertyId"));
  const text = formData.get("coordinates");
  if (!propertyId.success || typeof text !== "string") redirect(`${PAGE}?notice=cannot`);
  let code = "placed";
  try {
    await inTx((tx) => setManualLocation(tx, actor, propertyId.data, text));
  } catch (error) {
    code = routeNoticeCode(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}

/** Fetch the drive and walking times that are missing or out of date. */
export async function refreshTravelTimesAction(): Promise<void> {
  const actor = await managementActor();
  let target: string;
  try {
    const result = await refreshTravelTimes(getDb(), actor, { provider: getMapsProvider() });
    const code = result.capReached
      ? "travel-cap"
      : result.fetched === 0
        ? "travel-current"
        : "travel-updated";
    target = `${PAGE}?notice=${code}&fetched=${result.fetched}&remaining=${result.remaining}`;
  } catch (error) {
    target = `${PAGE}?notice=${routeNoticeCode(error)}`;
  }
  redirect(target);
}

/** "Walkable", "never walkable", or back to "automatic" for a pair of properties. */
export async function walkOverrideAction(formData: FormData): Promise<void> {
  const actor = await managementActor();
  const a = idSchema.safeParse(formData.get("a"));
  const b = idSchema.safeParse(formData.get("b"));
  const choice = choiceSchema.safeParse(formData.get("choice"));
  if (!a.success || !b.success || !choice.success) redirect(`${PAGE}?notice=cannot`);
  const walkable = choice.data === "automatic" ? null : choice.data === "walkable";
  let code = "walk-saved";
  try {
    await inTx((tx) => setWalkOverride(tx, actor, a.data, b.data, walkable));
  } catch (error) {
    code = routeNoticeCode(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}
```

- [ ] **Step 2: The page** `apps/admin/src/app/(staff)/jobs/routes/page.tsx`:

```tsx
import {
  formatDateTimeSA,
  getDb,
  getRouteSettings,
  getTravelStatus,
  learnedOnSiteMinutes,
  listPlaces,
  listWalkOverrides,
  LOCATION_STATUS_LABELS,
  MANAGEMENT,
} from "@ace/core";
import Link from "next/link";
import { SelectField, secondaryButtonClass, TextField } from "@/components/form";
import { Notice, noticeFor, type NoticeText } from "@/components/notice";
import { toActor } from "@/lib/actor";
import { requireStaff } from "@/lib/auth";
import { ROUTE_ERROR_NOTICES } from "@/lib/route-notice";
import { first } from "@/lib/search-params";
import { PendingButton } from "../../invoices/pending-button";
import { backLinkClass, cardClass } from "../ui";
import {
  findLocationsAction,
  findOneLocationAction,
  manualLocationAction,
  refreshTravelTimesAction,
  walkOverrideAction,
} from "./actions";

/** A button press can ask the map service for many answers: allow more than the platform's short default. */
export const maxDuration = 120;

type Param = string | string[] | undefined;

/** A whole number from the address bar, or 0: nothing else is ever shown. */
function count(value: Param): number {
  const text = first(value);
  return text && /^\d{1,6}$/.test(text) ? Number(text) : 0;
}

const CAP_SENTENCE = "The monthly lookup limit was reached, so the rest waits until it is raised or next month.";

function locatedNotice(sp: Record<string, Param>, capped: boolean): NoticeText {
  const found = count(sp.found);
  const notFound = count(sp.notFound);
  const remaining = count(sp.remaining);
  const parts = [`Found ${found} ${found === 1 ? "position" : "positions"}.`];
  if (notFound > 0) {
    parts.push(
      `${notFound} could not be found with confidence. Place ${notFound === 1 ? "it" : "them"} by hand.`,
    );
  }
  if (remaining > 0) parts.push(`${remaining} still to do. Press the button again.`);
  if (capped) parts.push(CAP_SENTENCE);
  return { text: parts.join(" "), ok: notFound === 0 && !capped };
}

function travelNotice(sp: Record<string, Param>, code: string): NoticeText {
  if (code === "travel-current") return { text: "Travel times are already up to date.", ok: true };
  const fetched = count(sp.fetched);
  const remaining = count(sp.remaining);
  const parts = [`Saved ${fetched} travel ${fetched === 1 ? "time" : "times"}.`];
  if (remaining > 0 && code !== "travel-cap") {
    parts.push(`${remaining} still to do. Press the button again.`);
  }
  if (code === "travel-cap") parts.push(CAP_SENTENCE);
  return { text: parts.join(" "), ok: code !== "travel-cap" };
}

const STATIC_NOTICES: Record<string, NoticeText> = {
  placed: { text: "The position was saved.", ok: true },
  "walk-saved": { text: "Saved.", ok: true },
  ...ROUTE_ERROR_NOTICES,
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl bg-white/70 p-4 ring-1 ring-charcoal/10">
      <h2 className="font-display text-lg font-semibold text-forest">{title}</h2>
      {children}
    </section>
  );
}

const STATUS_CLASS: Record<string, string> = {
  FOUND: "bg-forest/10 text-forest",
  MANUAL: "bg-forest/10 text-forest",
  NOT_FOUND: "bg-red-50 text-red-800",
  NONE: "bg-charcoal/10 text-charcoal/70",
};

export default async function RoutesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, Param>>;
}) {
  const staff = await requireStaff(MANAGEMENT);
  const actor = await toActor(staff);
  const sp = await searchParams;
  const db = getDb();
  const [settings, overview, travel, overrides, learned] = await Promise.all([
    getRouteSettings(db, actor),
    listPlaces(db, actor),
    getTravelStatus(db, actor),
    listWalkOverrides(db, actor),
    learnedOnSiteMinutes(db, actor),
  ]);

  const code = first(sp.notice);
  const notice =
    code === "located" || code === "located-cap"
      ? locatedNotice(sp, code === "located-cap")
      : code === "travel-updated" || code === "travel-cap" || code === "travel-current"
        ? travelNotice(sp, code)
        : noticeFor(code, STATIC_NOTICES);

  const { places, counts } = overview;
  const located = places.filter((p) => p.locationStatus === "FOUND" || p.locationStatus === "MANUAL");
  const options = located.map((p) => ({ value: p.id, label: `${p.customerName}, ${p.label}` }));
  const baseText = settings.baseAddress
    ? settings.baseLatitude !== null
      ? `${settings.baseAddress} (on the map)`
      : `${settings.baseAddress} (not found on the map yet)`
    : "No base address yet.";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-semibold text-forest">Routes</h1>
        <Link href="/jobs" className={backLinkClass}>
          Back to jobs
        </Link>
      </div>
      <p className="text-sm text-charcoal/70">
        This is the groundwork for planning the day: where each property is, how long it takes to get
        between them, and which ones are close enough to walk. Nothing here changes a job or a round.
      </p>
      <Notice notice={notice} />

      <Section title="Base">
        <p className="text-sm">{baseText}</p>
        {staff.role === "OWNER" ? (
          <Link href="/settings/routes" className="text-sm font-semibold text-forest hover:underline">
            Route settings
          </Link>
        ) : (
          <p className="text-sm text-charcoal/70">The owner sets the base in Route settings.</p>
        )}
      </Section>

      <Section title="Places">
        <p className="text-sm text-charcoal/70">
          {places.length} {places.length === 1 ? "property" : "properties"}: {counts.FOUND} found,{" "}
          {counts.MANUAL} placed by hand, {counts.NOT_FOUND} not found, {counts.NONE} not looked up
          yet.
        </p>
        <div className="flex flex-wrap gap-2">
          {counts.NONE > 0 ? (
            <form action={findLocationsAction}>
              <PendingButton
                label="Find locations"
                pendingLabel="Looking..."
                className={secondaryButtonClass}
              />
            </form>
          ) : null}
          {counts.NOT_FOUND > 0 ? (
            <form action={findLocationsAction}>
              <input type="hidden" name="retry" value="1" />
              <PendingButton
                label="Try the not found ones again"
                pendingLabel="Looking..."
                className={secondaryButtonClass}
              />
            </form>
          ) : null}
        </div>
        <p className="text-xs text-charcoal/60">
          Up to 25 are looked up each time you press the button. Each one counts against the monthly
          lookup limit.
        </p>
        {places.length === 0 ? (
          <p className="text-sm text-charcoal/70">There are no properties yet.</p>
        ) : (
          <ul className="space-y-3">
            {places.map((p) => {
              const minutes = learned.get(p.id);
              return (
                <li key={p.id} className={cardClass}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-charcoal">
                        {p.customerName}, {p.label}
                      </p>
                      <p className="text-sm text-charcoal/70">{p.address}</p>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS_CLASS[p.locationStatus] ?? ""}`}
                    >
                      {LOCATION_STATUS_LABELS[p.locationStatus]}
                    </span>
                  </div>
                  <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-charcoal/60">Days and times</dt>
                      <dd>{p.restrictions ?? "Any day"}</dd>
                    </div>
                    <div>
                      <dt className="text-charcoal/60">Time on site</dt>
                      <dd>
                        {minutes !== undefined
                          ? `${minutes} min, from past visits`
                          : `${settings.defaultOnSiteMinutes} min, the usual`}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-charcoal/60">Position</dt>
                      <dd>
                        {p.latitude !== null && p.longitude !== null ? (
                          <a
                            href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold text-forest hover:underline"
                          >
                            Open on the map
                          </a>
                        ) : (
                          "None"
                        )}
                        {p.locatedAt ? (
                          <span className="block text-xs text-charcoal/60">
                            {formatDateTimeSA(p.locatedAt)}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap items-start gap-3">
                    <form action={findOneLocationAction}>
                      <input type="hidden" name="propertyId" value={p.id} />
                      <PendingButton
                        label="Find again"
                        pendingLabel="Looking..."
                        className={secondaryButtonClass}
                      />
                    </form>
                    <details className="min-w-60 flex-1">
                      <summary className="inline-flex min-h-10 cursor-pointer items-center text-sm font-semibold text-forest">
                        Place by hand
                      </summary>
                      <form action={manualLocationAction} className="mt-2 space-y-2">
                        <input type="hidden" name="propertyId" value={p.id} />
                        <TextField
                          label="Latitude and longitude, or a full Google Maps link"
                          name="coordinates"
                          required
                          hint="Like -26.2041, 28.0473. A short link will not work."
                        />
                        <PendingButton
                          label="Save position"
                          pendingLabel="Saving..."
                          className={secondaryButtonClass}
                        />
                      </form>
                    </details>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title="Travel times">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-charcoal/60">Properties with a position</dt>
            <dd className="font-semibold">{travel.locatedCount}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Last updated</dt>
            <dd className="font-semibold">
              {travel.lastFetchedAt ? formatDateTimeSA(travel.lastFetchedAt) : "Never"}
            </dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Driving times waiting</dt>
            <dd className="font-semibold">{travel.drivePending}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Walking times waiting</dt>
            <dd className="font-semibold">{travel.walkPending}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Pairs close enough to walk</dt>
            <dd className="font-semibold">{travel.walkablePairs}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60">Lookups this month</dt>
            <dd className="font-semibold">
              {travel.usage.geocode} of {travel.caps.geocode} addresses, {travel.usage.routePairs} of{" "}
              {travel.caps.routePairs} travel times
            </dd>
          </div>
        </dl>
        {!travel.baseReady ? (
          <p className="text-sm text-charcoal/70">
            The base must be found on the map before travel times can be saved.
          </p>
        ) : travel.drivePending + travel.walkPending > 0 ? (
          <form action={refreshTravelTimesAction}>
            <PendingButton
              label="Update travel times"
              pendingLabel="Updating..."
              className={secondaryButtonClass}
            />
          </form>
        ) : (
          <p className="text-sm text-charcoal/70">Travel times are up to date.</p>
        )}
      </Section>

      <Section title="Walking between properties">
        <p className="text-sm text-charcoal/70">
          Two properties count as walkable when the walk is {settings.walkLimitMeters} metres or less
          {staff.role === "OWNER" ? " (change the limit in Route settings)" : ""}. Use this to
          override that for one pair: for example a gate that is locked, or a short cut across a field.
        </p>
        {options.length < 2 ? (
          <p className="text-sm text-charcoal/70">
            Two properties need a position before they can be paired.
          </p>
        ) : (
          <form action={walkOverrideAction} className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label="First property"
              name="a"
              required
              options={[{ value: "", label: "Choose..." }, ...options]}
            />
            <SelectField
              label="Second property"
              name="b"
              required
              options={[{ value: "", label: "Choose..." }, ...options]}
            />
            <SelectField
              label="They are"
              name="choice"
              required
              options={[
                { value: "walkable", label: "Walkable" },
                { value: "never", label: "Never walkable" },
                { value: "automatic", label: "Decided by distance (remove my choice)" },
              ]}
            />
            <div className="flex items-end">
              <PendingButton
                label="Save"
                pendingLabel="Saving..."
                className={secondaryButtonClass}
              />
            </div>
          </form>
        )}
        {overrides.length > 0 ? (
          <ul className="space-y-2">
            {overrides.map((o) => (
              <li
                key={`${o.propertyAId}:${o.propertyBId}`}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span>
                  {o.aName} and {o.bName}:{" "}
                  <strong>{o.walkable ? "walkable" : "never walkable"}</strong>
                </span>
                <form action={walkOverrideAction}>
                  <input type="hidden" name="a" value={o.propertyAId} />
                  <input type="hidden" name="b" value={o.propertyBId} />
                  <input type="hidden" name="choice" value="automatic" />
                  <PendingButton
                    label="Remove"
                    pendingLabel="Removing..."
                    className={secondaryButtonClass}
                  />
                </form>
              </li>
            ))}
          </ul>
        ) : null}
      </Section>
    </div>
  );
}
```

Copy the exact import paths for `formatDateTimeSA`, `first` and `PendingButton` from `settings/jobs/page.tsx` (they are the same); `backLinkClass` and `cardClass` come from `jobs/ui.ts`. If `SelectField` does not accept `required` or a leading empty option as written, read `apps/admin/src/components/form.tsx` and follow how `team-forms.tsx` builds its options. The selects must start on an empty choice so a pair is never saved by accident (the action refuses a missing id with the "cannot" notice).

- [ ] **Step 3: The Routes button.** In `apps/admin/src/app/(staff)/jobs/page.tsx`, directly after the "Teams" `Link` in the header buttons add:

```tsx
          <Link href="/jobs/routes" className={secondaryButtonClass}>
            Routes
          </Link>
```

- [ ] **Step 4: Checks.** `npm.cmd run typecheck -w @ace/admin` and `npm.cmd run lint -w @ace/admin`. Expected: PASS. If a server action file complains that a non-async export exists, make sure only the async action functions are exported from `actions.ts` (they are).

- [ ] **Step 5: Format and commit.**

```bash
npx prettier --write --end-of-line auto "apps/admin/src/app/(staff)/jobs/routes" "apps/admin/src/app/(staff)/jobs/page.tsx"
git add "apps/admin/src/app/(staff)/jobs/routes/page.tsx" "apps/admin/src/app/(staff)/jobs/routes/actions.ts" "apps/admin/src/app/(staff)/jobs/page.tsx"
git commit -m "Route places: the Routes page for places, travel times and walking

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

**Controller note (browser check, after the migration is applied):** start the admin app with `MAPS_PROVIDER=fake` in the local environment (a non-secret line; never print `.env.local`), sign in as the owner with the owner's own sign-in (never handle the password), and walk through: Route settings (save, find base, place base by hand, usage numbers); Routes page (find locations, a "ZZ E2E Not Found Road" property shows not found and can be placed by hand, restrictions show, update travel times, set a walk override, remove it); the property edit form (tick weekdays, set a window, a window with one time shows the error, changing the address sets the status back to "Not looked up yet"). Use made-up "ZZ E2E" customers only and delete them afterwards; remove the `MAPS_PROVIDER` line again.

---

### Task 10: Documentation and final checks

**Files:**
- Modify: `docs/ARCHITECTURE.md`

- [ ] **Step 1: Document stage 7a.** Read `docs/ARCHITECTURE.md` first and follow its existing section style. Add:

1. A section "Module 7a: Route places" holding, in plain language:
   - What it records: property positions (`latitude`, `longitude`, `locationStatus` NONE / FOUND / NOT_FOUND / MANUAL, `locatedAt`), allowed weekdays and a time window per property, the route settings (one row, `id = "singleton"`), saved drive and walk times (`travel_times`, a place is a property id or `base`), walk overrides (`walk_overrides`, smaller id first), monthly Google lookup counts (`maps_usage`).
   - How lookups work: only on a button press, from the server, through `MapsProvider` (`getMapsProvider`: the fake with `MAPS_PROVIDER=fake` outside production, otherwise Google with `GOOGLE_MAPS_API_KEY`). Geocoding: Google Geocoding API restricted to South Africa; partial or approximate matches count as not found. Travel times: Google Routes API `computeRouteMatrix`, drive without live traffic, walk. 25 by 25 per request, at most 2500 elements per press. Every request is first counted against the monthly cap in `maps_usage` (one atomic statement), so a failing loop cannot pass the cap. A missing answer is saved as "no route" (`UNREACHABLE_SECONDS`) so it is not asked again.
   - Stale rule: a saved time is out of date when either end's position (`locatedAt`) is newer than its `fetchedAt`. Saving a changed address clears the position and sets `NONE`.
   - Walking: automatic by walking distance up to the limit, with per-pair overrides; walks are only looked up for pairs whose straight-line distance is at most 1.5 times the limit.
   - Time on site: the middle of the last five finished visits (at least two), kept between 10 minutes and 8 hours, otherwise the default from the settings.
   - Access: owner and manager use the Routes page; only the owner changes Route settings; the portal login has no rights on any of it (the frozen portal rights test still matches). `anonymiseCustomer` wipes positions and deletes the saved times and overrides of the customer's properties.
   - Files: `packages/core/src/routes/*`, `apps/admin/src/app/(staff)/jobs/routes`, `apps/admin/src/app/(staff)/settings/routes`.
2. In the roadmap table add a row "7 Route optimization" with 7a done, 7b (day plan) and 7c (moves) planned, and move "Extras" to 8 and later.
3. In the go-live list add: apply migration `20261211120000_route_places` before deploying this stage; the owner creates the Google Cloud project, turns billing on, enables the Geocoding API and the Routes API, makes one API key restricted to those two APIs and (once the site has a fixed address) to the server's address, sets a billing budget alert, and puts the key in the server's environment as `GOOGLE_MAPS_API_KEY` (never in git, never in the browser); add to the privacy notice that property addresses are sent to Google to find their position and plan routes; then open Routes and press Find locations.
4. Known limits: a very dense 25 by 25 rectangle is fetched whole even if only a quarter of it is needed; two people pressing "Update travel times" at once can pay for the same pairs twice (the cap still holds); a cap lower than one rectangle (625 elements for a full block) can stop the first request, so keep it well above that.

- [ ] **Step 2: Whole-repo checks.** From the repo root:

Run: `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run test`
Expected: all PASS (database tests are skipped without `ACE_DB_TESTS`).

Run: `npx prettier --check --end-of-line auto docs/ARCHITECTURE.md packages/core/src/routes packages/core/src/customers "apps/admin/src/app/(staff)/jobs" "apps/admin/src/app/(staff)/settings/routes" apps/admin/src/lib/route-notice.ts`
Expected: no files reported. Fix with `--write --end-of-line auto` and include those files in the commit.

- [ ] **Step 3: Commit.**

```bash
git add docs/ARCHITECTURE.md
git commit -m "Route places: architecture notes and go-live steps

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

**Controller note (after the migration is applied):** run the whole database suite `npm.cmd run test:db -w @ace/core` and expect every test PASS, including `quotes/portal-role.db.test.ts` (the frozen portal rights) and `customers/privacy-coverage.test.ts`.
