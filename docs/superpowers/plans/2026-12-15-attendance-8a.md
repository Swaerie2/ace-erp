# Attendance 8a Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The manager (or owner) checks workers in and out on a phone: PIN, selfie and location at check in, the day's team (so a rotating worker can move), "Sign out all", an early sign out with time, place and reason, corrections, and a daily clean-up that deletes selfies after 2 months. The owner sets PINs on a Workers page. No money yet (wages are stage 8b, commission 8c).

**Architecture:** Workers are the existing `TeamMember` rows (usual team = `teamId`), extended with a PIN and a job title. A new `Attendance` row per worker per South African day holds the check in (time, GPS, selfie state), the day's team and the check out. Core functions (`packages/core/src/attendance/`) take a `runTx` and a photo storage so each step is its own transaction: a wrong PIN is returned as a result (never thrown) so its failure count is saved. The selfie file goes to a new private bucket `attendance-photos` before the row is written. The admin app adds one JSON upload route, one photo route, server actions and two pages.

**Tech Stack:** TypeScript, Prisma 7 (Supabase Postgres), zod 4, vitest, Next.js 16 server actions and route handlers, Node `crypto` (scrypt). No new packages.

**Spec:** `docs/superpowers/specs/2026-12-15-attendance-wages-design.md` (section "8a: Attendance", "Who sees what", Decisions 1 to 10, Testing). Where the spec and this plan disagree, the spec wins.

## Global Constraints

- Roles: owner and manager (`MANAGEMENT`) use the Attendance page and every attendance function. Only the owner (`OWNER_ONLY`) sets PINs and job titles (Workers page). Crew accounts and handed-over phones reach nothing here. Every core function checks the role first (`assertRole`).
- Time is always the server clock. Dates are South African: `todaySA(now)` gives "YYYY-MM-DD"; never `new Date("YYYY-MM-DD")` (use `fromDateString`/`toDateString` from `../quotes/reference`).
- One `Attendance` row per worker per day (unique `memberId`, `date`). Two check ins on one day are one row.
- PIN: 4 to 6 digits (`^\d{4,6}$`), stored only as a salted `scrypt` hash, set and reset only by the owner. Five wrong tries lock that worker for 10 minutes. A PIN never appears in an audit line, a log, a URL or a notice.
- Audit lines (`attendance.*`) hold ids, fixed words and counts only. Never coordinates, never a place or reason text, never a name, never a PIN.
- Selfies: private bucket `attendance-photos`, JPEG only, cleaned with `cleanJpeg` (takes out camera and location data), key built only from a checked uuid (`attendance/<id>.jpg`), never public, never cached (`Cache-Control: no-store`). Deleted when older than the retention setting (default 2 months, by the row's `date`); the row stays with `photoState = DELETED`.
- Only the check in has a selfie. "Sign out all" and the early sign out have no PIN and no selfie.
- Location: recorded at check in and sign out only (never tracked between). Unreadable location does not block: the row is flagged `NO_LOCATION`. The spec's flags (shown, never blocking): `NO_CHECK_OUT`, `NO_LOCATION`, `ADDED_BY_STAFF`, `EARLY_SIGN_OUT`.
- No raw errors on pages or in JSON: a `DomainError` message is a fixed sentence from `ATTENDANCE_MESSAGES`; pages show fixed notice codes; anything else logs fixed words only.
- The portal login (`ace_portal`), `anon` and `authenticated` get no privilege on any new table. RLS is on for every new table. The frozen portal-rights test must still pass unchanged.
- Privacy coverage test: every new column is classed (staff data, never a customer's).
- No em dashes in any screen copy, PDF or docs. No new packages.
- Database tests: made-up data only ("ZZ E2E ...", @example.com, dates in 2099). Run from `packages/core` with `node scripts/test-db.mjs <files>`, never `ACE_DB_TESTS=1 vitest` directly. They run on the DEV database in rolled-back transactions. Never put a real PIN, selfie or location in a test.
- The implementer NEVER applies a migration and never creates a storage bucket. The controller shows the SQL to the owner and applies it to dev only with the owner's yes; the same for the bucket.
- Windows: use `npm.cmd`, not `npm`. Never run `next build` while a dev server runs. Never touch `.prettierrc.json` or `.gitattributes`. Stage files by explicit path. Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- `apps/admin/AGENTS.md` says to read `node_modules/next/dist/docs/` before writing Next code. Do that before Task 8.

## Rulings made in this plan

1. **`wages_settings` starts here.** 8a creates the singleton table `wages_settings` with only `photoRetentionMonths` (default 2), `lastCleanupAt`, `updatedAt`, `updatedById`, and the migration inserts the row `singleton`. Stage 8b adds the UIF, commission and other columns in its own migration. No page edits retention in 8a (the owner can in 8b).
2. **A wrong PIN is a result, not an exception.** The PIN check runs in its own transaction and returns `"wrong-pin" | "locked" | "no-pin"`, so the new failure count commits. A throw would roll it back (the same lesson as 7c).
3. **Already checked in is answered before the PIN is tried**, so a second tap never burns an attempt.
4. **Selfie file first, row second.** The id is made on the server (it is also the file key). If the row cannot be written, the file is removed again (best effort); an orphan file left by a crash is accepted and listed in the known limits.
5. **No selfie for check out**, as the spec's Decision 8 says (the earlier chat idea of PIN and selfie at check out was replaced by "Sign out all" and the early sign out).
6. **The early sign out is for today's open rows only.** An older open row is fixed with a correction. "Sign out all" signs out today's open rows only.
7. **A day added by staff has no check in time** (`checkInAt` null, `source = ADDED_BY_STAFF`, no selfie) and is flagged. Its date may not be in the future.
8. **Photo clean-up is by the `date` column**, in batches, deleting the file first and then setting `photoState = DELETED`. A storage failure leaves the rows `STORED` so the next run retries. It runs at most once a day, started from the staff layout like the job photo clean-up.
9. **No proxy change.** The new routes are staff-only, so the normal sign-in redirect is right; the browser code treats a non-JSON answer as "signed out".
10. **Nav:** owner and manager see "Attendance"; the owner also sees "Wages" (for now it opens the Workers page; 8b makes `/wages` the sheet list and adds the link there).

## File Structure

| File | Responsibility |
|---|---|
| `packages/core/prisma/schema.prisma` (modify) | enums, `Attendance`, `AttendanceCorrection`, `WagesSettings`; TeamMember PIN and job title fields; relations on `Team` and `TeamMember` |
| `packages/core/prisma/migrations/20261215120000_attendance/migration.sql` (create) | tables, enums, columns, RLS, revokes, CHECKs, append-only trigger, settings row |
| `packages/core/src/attendance/config.ts` (create) | constants |
| `packages/core/src/attendance/labels.ts` (create) | pure, browser-safe: PIN pattern, messages, flag type and words |
| `packages/core/src/attendance/client.ts` (create) | re-export of `labels.ts` for browser code (`@ace/core/attendance-client`) |
| `packages/core/src/attendance/rules.ts` (create) | pure: flags, map link, location checks |
| `packages/core/src/attendance/pin.ts` (create) | scrypt hash and verify, lock gate |
| `packages/core/src/attendance/schemas.ts` (create) | zod inputs |
| `packages/core/src/attendance/storage.ts` (create) | selfie storage (Supabase and, for tests, memory), `attendanceKey` |
| `packages/core/src/attendance/store.ts` (create) | `AttendanceStore` type, member lock, audit helper |
| `packages/core/src/attendance/workers.ts` (create) | list workers, set PIN, set job title (owner) |
| `packages/core/src/attendance/check-in.ts` (create) | `verifyPinAttempt`, `checkIn`, `readSelfie` |
| `packages/core/src/attendance/check-out.ts` (create) | `signOutAll`, `manualSignOut` |
| `packages/core/src/attendance/corrections.ts` (create) | `correctDay`, `addDay` |
| `packages/core/src/attendance/board.ts` (create) | `listBoard`, `listRecentDays` |
| `packages/core/src/attendance/cleanup.ts` (create) | `runAttendanceCleanup` |
| `packages/core/src/attendance/test-helpers.ts` (create) | made-up worker, JPEG bytes |
| `packages/core/src/attendance/index.ts` (create) and `packages/core/src/index.ts`, `packages/core/package.json` (modify) | exports |
| `packages/core/scripts/setup-storage.ts` (modify) | also creates the private `attendance-photos` bucket |
| `packages/core/src/customers/privacy-coverage.test.ts` (modify) | classes the new columns and tables |
| `apps/admin/src/lib/attendance-notice.ts` (create) | error to fixed notice code |
| `apps/admin/src/app/api/attendance/check-in/route.ts` (create) | JSON upload route |
| `apps/admin/src/app/api/attendance/photo/[id]/route.ts` (create) | selfie image route |
| `apps/admin/src/app/(staff)/attendance/` (create) | `page.tsx`, `actions.ts`, `check-in-form.tsx`, `location-fields.tsx`, `shrink.ts` |
| `apps/admin/src/app/(staff)/wages/workers/` (create) | `page.tsx`, `actions.ts` |
| `apps/admin/src/app/(staff)/layout.tsx` (modify) | nav links, attendance clean-up |
| `docs/ARCHITECTURE.md` (modify) | "Module 8a: Attendance" section |

---

### Task 1: Schema, migration and database protections

**Files:**
- Modify: `packages/core/prisma/schema.prisma`
- Create: `packages/core/prisma/migrations/20261215120000_attendance/migration.sql`
- Create: `packages/core/src/attendance/protection.db.test.ts`
- Modify: `packages/core/src/customers/privacy-coverage.test.ts`

**Interfaces:**
- Produces (Prisma models, used by every later task): `Attendance`, `AttendanceCorrection`, `WagesSettings` (client names `attendance`, `attendanceCorrection`, `wagesSettings`); new `TeamMember` fields `pinHash String?`, `pinSalt String?`, `pinSetAt DateTime?`, `pinFailures Int @default(0)`, `pinLockedUntil DateTime?`, `jobTitle String @default("Garden worker")`; enums `AttendanceDayPart` (`FULL`, `HALF`), `AttendanceSource` (`CHECKED_IN`, `ADDED_BY_STAFF`), `AttendanceCheckOutKind` (`ALL`, `MANUAL`), `AttendancePhotoState` (`STORED`, `DELETED`, `NONE`).

- [ ] **Step 1: Add the schema.** In `schema.prisma`, add to `model TeamMember` (after `archivedAt`) and its relations:

```prisma
  /// Module 8: the worker's PIN (salted scrypt hash, never the PIN itself), set only by the owner.
  pinHash        String?
  pinSalt        String?
  pinSetAt       DateTime?
  /// Wrong tries in a row; the fifth locks the worker (pinLockedUntil) and resets this to 0.
  pinFailures    Int       @default(0)
  pinLockedUntil DateTime?
  /// Printed on payslips (stage 8b).
  jobTitle       String    @default("Garden worker")
```

and in its relation block add `attendance Attendance[]`. In `model Team` add `attendance Attendance[]`. Then append at the end of the file:

```prisma
enum AttendanceDayPart {
  FULL
  HALF
}

enum AttendanceSource {
  CHECKED_IN
  ADDED_BY_STAFF
}

enum AttendanceCheckOutKind {
  ALL
  MANUAL
}

enum AttendancePhotoState {
  STORED
  DELETED
  NONE
}

/// Module 8: one worker's day. `id` is made by the app and is also the selfie's file key. `teamId` is the team
/// the worker worked in that day (the member's own `teamId` is only the usual team). Coordinates are staff
/// data about the worker, never audited, never customer data.
model Attendance {
  id              String                  @id @db.Uuid
  memberId        String                  @db.Uuid
  /// The South African day.
  date            DateTime                @db.Date
  teamId          String                  @db.Uuid
  source          AttendanceSource        @default(CHECKED_IN)
  dayPart         AttendanceDayPart       @default(FULL)
  checkInAt       DateTime?
  checkInLat      Float?
  checkInLng      Float?
  checkInAccuracy Int?
  /// True when a check in could not read the phone's location.
  locationMissing Boolean                 @default(false)
  photoState      AttendancePhotoState    @default(NONE)
  checkOutAt      DateTime?
  checkOutKind    AttendanceCheckOutKind?
  checkOutLat     Float?
  checkOutLng     Float?
  /// Typed by the manager for an early sign out.
  checkOutPlace   String?
  checkOutReason  String?
  createdById     String
  createdAt       DateTime                @default(now())
  updatedAt       DateTime                @updatedAt

  member      TeamMember             @relation(fields: [memberId], references: [id], onDelete: Restrict)
  team        Team                   @relation(fields: [teamId], references: [id], onDelete: Restrict)
  corrections AttendanceCorrection[]

  @@unique([memberId, date])
  @@index([date])
  @@index([teamId])
  @@map("attendance")
}

/// Module 8: append-only note for every change to a day. A database trigger refuses updates and deletes.
model AttendanceCorrection {
  id           String   @id @default(uuid()) @db.Uuid
  attendanceId String   @db.Uuid
  byId         String
  at           DateTime @default(now())
  note         String
  before       Json
  after        Json

  attendance Attendance @relation(fields: [attendanceId], references: [id], onDelete: Restrict)

  @@index([attendanceId])
  @@map("attendance_corrections")
}

/// Module 8: one row (id = "singleton"). Stage 8b adds the UIF and commission settings.
model WagesSettings {
  id                   String    @id @default("singleton")
  /// Selfies are removed this many months after the day.
  photoRetentionMonths Int       @default(2)
  lastCleanupAt        DateTime?
  updatedAt            DateTime  @updatedAt
  updatedById          String?

  @@map("wages_settings")
}
```

- [ ] **Step 2: Write the migration** `20261215120000_attendance/migration.sql`. Follow the pattern of `20261214120000_route_moves/migration.sql` (enums, tables, indexes, foreign keys, then a protections section). Create the four enums with the values above; `ALTER TABLE "team_members"` add the six columns (`"jobTitle" TEXT NOT NULL DEFAULT 'Garden worker'`, `"pinFailures" INTEGER NOT NULL DEFAULT 0`, the rest nullable); create `attendance`, `attendance_corrections`, `wages_settings` with the columns, defaults and keys exactly as in the Prisma models (`attendance`: unique index `attendance_memberId_date_key`, indexes on `date` and `teamId`, foreign keys to `team_members` and `teams` `ON DELETE RESTRICT`; `attendance_corrections`: foreign key to `attendance` `ON DELETE RESTRICT`, index on `attendanceId`). Then:

```sql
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
  OR (char_length(btrim("checkOutPlace")) >= 1 AND char_length(btrim("checkOutReason")) >= 1)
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
```

- [ ] **Step 3: Generate and validate.** Run from the repo root: `npm.cmd run db:generate -w @ace/core` then `npm.cmd run db:validate -w @ace/core`. Expected: both succeed. Then `npm.cmd run typecheck -w @ace/core`. Expected: no errors.

- [ ] **Step 4: Write the protection test** `packages/core/src/attendance/protection.db.test.ts`, modelled on `routes/moves-protection.db.test.ts` (same `refusedBy`, `withRollback`, `dbTestsEnabled` pattern). `TABLES = ["attendance", "attendance_corrections", "wages_settings"]`. Cases (each in its own `it`): RLS on for all three; `anon`, `authenticated` and `ace_portal` have no table or column privilege on any of them; a sound row is accepted (`makeTeam`, `makeMember` from `../jobs/test-helpers`, then `tx.attendance.create` with `id: randomUUID()`, `date: fromDateString("2099-03-02")`, `checkInAt: new Date("2099-03-02T05:00:00Z")`, `photoState: "STORED"`, `createdById: "ZZ E2E"`); refused by name: `attendance_memberId_date_key` (same member and date twice), `attendance_source_shape` (a `CHECKED_IN` row with `photoState: "NONE"`; an `ADDED_BY_STAFF` row with a `checkInAt`), `attendance_check_out_pair` (a `checkOutAt` without `checkOutKind`), `attendance_out_after_in`, `attendance_manual_needs_words` (`MANUAL` with a blank place), `attendance_in_location` (latitude 95; only latitude set), `attendance_location_flag` (`locationMissing: false` with no coordinates on a `CHECKED_IN` row), `team_members_pin_pair` (a hash without a salt), `team_members_job_title` (empty title), `wages_settings_retention` (0 months and 25 months), `attendance_corrections_note` (blank note); and the append-only trigger: create a correction, then `tx.$executeRaw` an `UPDATE` and a `DELETE` of it and expect `attendance_corrections is append-only`. Also: `wages_settings` has the row `singleton` with `photoRetentionMonths = 2` (this needs the migration applied, as for all DB tests).

- [ ] **Step 5: Classify the new columns in the privacy coverage test.** In `customers/privacy-coverage.test.ts` extend `TEAM_MEMBER` with:

```ts
  pinHash: "kept: staff data about a worker, never a customer's (salted hash)",
  pinSalt: "kept: staff data about a worker, never a customer's",
  pinSetAt: "kept: timestamp",
  pinFailures: "kept: whole number",
  pinLockedUntil: "kept: timestamp",
  jobTitle: "kept: ACE's own worker, not customer data",
```

add three new maps (`ATTENDANCE`, `ATTENDANCE_CORRECTION`, `WAGES_SETTINGS`, every field of the Prisma models classed `"kept: ..."` with a short reason such as `"kept: staff data about a worker (selfie state, time, place), never a customer's"`; `id`, `memberId`, `teamId`, `attendanceId` are `"kept: identifier"`, timestamps `"kept: timestamp"`, `byId`/`createdById`/`updatedById` `"kept: staff id, not about the customer"`, `before`/`after` `"kept: JSON of changed day fields, staff data only"`), and register them next to the others:

```ts
  check("attendance", Prisma.AttendanceScalarFieldEnum, ATTENDANCE);
  check("attendance corrections", Prisma.AttendanceCorrectionScalarFieldEnum, ATTENDANCE_CORRECTION);
  check("wages settings", Prisma.WagesSettingsScalarFieldEnum, WAGES_SETTINGS);
```

- [ ] **Step 6: Run the checks that need no database.** From `packages/core`: `npm.cmd test -- src/customers/privacy-coverage.test.ts`. Expected: PASS. The protection test is skipped without the database; the CONTROLLER applies the migration to dev (after showing the SQL to the owner) and then runs `node scripts/test-db.mjs src/attendance/protection.db.test.ts`. Expected after that: all pass.

- [ ] **Step 7: Commit.**

```bash
git add packages/core/prisma/schema.prisma packages/core/prisma/migrations/20261215120000_attendance/migration.sql packages/core/src/attendance/protection.db.test.ts packages/core/src/customers/privacy-coverage.test.ts
git commit -m "feat(core): attendance tables, worker PINs and database protections (8a)"
```

---

### Task 2: Pure rules, PIN hashing, labels and schemas

**Files:**
- Create: `packages/core/src/attendance/config.ts`, `labels.ts`, `client.ts`, `rules.ts`, `pin.ts`, `schemas.ts`
- Test: `packages/core/src/attendance/rules.test.ts`, `pin.test.ts`, `schemas.test.ts`, `client.test.ts`
- Modify: `packages/core/package.json` (exports)

**Interfaces:**
- Produces: `config.ts` constants; `labels.ts`: `PIN_PATTERN`, `PIN_RULE`, `ATTENDANCE_MESSAGES`, `AttendanceMessageKey`, `ATTENDANCE_FLAGS`, `AttendanceFlag`, `ATTENDANCE_FLAG_WORDS`, `DAY_PARTS`, `DayPartValue`; `rules.ts`: `attendanceFlags(row, today)`, `mapLink(lat, lng)`, `FlagInput`; `pin.ts`: `hashPin`, `verifyPin`, `pinGate`, `lockUntil`, `PinState`, `PinGate`; `schemas.ts`: `locationSchema`, `checkInSchema`, `manualSignOutSchema`, `correctDaySchema`, `addDaySchema`, `pinSchema`, `jobTitleSchema`, `normaliseLocation`, types `Location`, `CheckInInput`.

- [ ] **Step 1: Write `config.ts`.**

```ts
/** The private storage bucket that holds check-in selfies. */
export const ATTENDANCE_BUCKET = "attendance-photos";
/** A selfie, shrunk on the phone, is at most this big once cleaned. */
export const ATTENDANCE_PHOTO_MAX_BYTES = 600_000;
export const MAX_PIN_FAILURES = 5;
export const PIN_LOCK_MINUTES = 10;
export const DEFAULT_PHOTO_RETENTION_MONTHS = 2;
export const WAGES_SETTINGS_ID = "singleton";
export const PLACE_MAX = 200;
export const REASON_MAX = 500;
export const NOTE_MAX = 500;
/** An added day may not be older than this many days before today. */
export const ADD_DAY_MAX_DAYS_BACK = 400;
```

- [ ] **Step 2: Write `labels.ts`** (pure, no Node modules).

```ts
export const PIN_PATTERN = /^\d{4,6}$/;
export const PIN_RULE = "A PIN is 4 to 6 digits.";

export const DAY_PARTS = ["FULL", "HALF"] as const;
export type DayPartValue = (typeof DAY_PARTS)[number];

/** Sentences the app compares against (to choose a fixed notice code) as well as shows. */
export const ATTENDANCE_MESSAGES = {
  workerNotFound: "That worker could not be found.",
  teamNotFound: "That team could not be found.",
  wrongPin: "That PIN is not right.",
  pinLocked: "Too many wrong tries. Try again in a few minutes.",
  noPin: "This worker has no PIN yet. Ask the owner to set one.",
  alreadyIn: "That worker is already checked in today.",
  photoNotSaved: "The selfie could not be saved. Try again.",
  notCheckedIn: "That worker is not checked in.",
  alreadyOut: "That worker is already checked out.",
  dayNotFound: "That day could not be found.",
  notToday: "Only today can be signed out here. Use a correction for an earlier day.",
  badTime: "That time is not allowed. It must be after check in, today, and not in the future.",
  placeNeeded: "Say where the worker left.",
  reasonNeeded: "Give a reason.",
  noteNeeded: "Write a note saying why.",
  nothingToChange: "Change something first.",
  dayExists: "That worker already has a record for that day.",
  badDate: "That date is not allowed.",
  jobTitleRule: "A job title is 1 to 60 characters.",
  pinRule: PIN_RULE,
  badLocation: "That location is not valid.",
} as const;

export type AttendanceMessageKey = keyof typeof ATTENDANCE_MESSAGES;

export const ATTENDANCE_FLAGS = ["NO_CHECK_OUT", "NO_LOCATION", "ADDED_BY_STAFF", "EARLY_SIGN_OUT"] as const;
export type AttendanceFlag = (typeof ATTENDANCE_FLAGS)[number];

export const ATTENDANCE_FLAG_WORDS: Record<AttendanceFlag, string> = {
  NO_CHECK_OUT: "No check out",
  NO_LOCATION: "No location",
  ADDED_BY_STAFF: "Added by staff",
  EARLY_SIGN_OUT: "Early sign out",
};
```

- [ ] **Step 3: Write `client.ts`:** `export * from "./labels";` and add to `packages/core/package.json` exports: `"./attendance-client": "./src/attendance/client.ts"`. Write `client.test.ts` modelled on `jobs/client.test.ts` (read it first): it must assert that `client.ts` and `labels.ts` import no `node:` module and nothing from `../db`.

- [ ] **Step 4: Write the failing test** `rules.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { attendanceFlags, mapLink, type FlagInput } from "./rules";

const base: FlagInput = {
  date: "2099-03-02",
  source: "CHECKED_IN",
  locationMissing: false,
  checkOutAt: new Date("2099-03-02T13:00:00Z"),
  checkOutKind: "ALL",
  checkOutLat: -26.2,
};

describe("attendanceFlags", () => {
  it("has no flags for a clean day", () => {
    expect(attendanceFlags(base, "2099-03-02")).toEqual([]);
  });
  it("flags a missing check out only once the day has passed", () => {
    const open = { ...base, checkOutAt: null, checkOutKind: null, checkOutLat: null };
    expect(attendanceFlags(open, "2099-03-02")).toEqual([]);
    expect(attendanceFlags(open, "2099-03-03")).toEqual(["NO_CHECK_OUT"]);
  });
  it("flags a check in without location and a sign out without location", () => {
    expect(attendanceFlags({ ...base, locationMissing: true }, "2099-03-02")).toEqual(["NO_LOCATION"]);
    expect(attendanceFlags({ ...base, checkOutLat: null }, "2099-03-02")).toEqual(["NO_LOCATION"]);
  });
  it("flags a day added by staff and does not expect a location for it", () => {
    const added = { ...base, source: "ADDED_BY_STAFF" as const, checkOutLat: null };
    expect(attendanceFlags(added, "2099-03-02")).toEqual(["ADDED_BY_STAFF"]);
  });
  it("flags an early sign out", () => {
    expect(attendanceFlags({ ...base, checkOutKind: "MANUAL" }, "2099-03-02")).toEqual(["EARLY_SIGN_OUT"]);
  });
});

describe("mapLink", () => {
  it("builds a plain map address from numbers only", () => {
    expect(mapLink(-26.18, 28.25)).toBe("https://www.google.com/maps?q=-26.18,28.25");
  });
  it("refuses coordinates that are not finite or out of range", () => {
    expect(mapLink(Number.NaN, 1)).toBeNull();
    expect(mapLink(95, 1)).toBeNull();
    expect(mapLink(1, 181)).toBeNull();
  });
});
```

Run `npm.cmd test -- src/attendance/rules.test.ts` from `packages/core`. Expected: FAIL (module missing).

- [ ] **Step 5: Write `rules.ts`.**

```ts
import type { AttendanceFlag } from "./labels";

export type FlagInput = {
  /** "YYYY-MM-DD". */
  date: string;
  source: "CHECKED_IN" | "ADDED_BY_STAFF";
  locationMissing: boolean;
  checkOutAt: Date | null;
  checkOutKind: "ALL" | "MANUAL" | null;
  checkOutLat: number | null;
};

/** The flags shown on a day. They are information: none of them stops a day being paid. */
export function attendanceFlags(row: FlagInput, today: string): AttendanceFlag[] {
  const flags: AttendanceFlag[] = [];
  const added = row.source === "ADDED_BY_STAFF";
  if (added) flags.push("ADDED_BY_STAFF");
  if (row.checkOutAt === null && row.date < today) flags.push("NO_CHECK_OUT");
  const outWithoutLocation = !added && row.checkOutAt !== null && row.checkOutLat === null;
  if ((!added && row.locationMissing) || outWithoutLocation) flags.push("NO_LOCATION");
  if (row.checkOutKind === "MANUAL") flags.push("EARLY_SIGN_OUT");
  return flags;
}

/** A plain map address for a recorded position, or null when the numbers cannot be one. Numbers only. */
export function mapLink(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return `https://www.google.com/maps?q=${lat},${lng}`;
}
```

Run the test again. Expected: PASS.

- [ ] **Step 6: Write the failing test** `pin.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { MAX_PIN_FAILURES, PIN_LOCK_MINUTES } from "./config";
import { hashPin, lockUntil, pinGate, verifyPin } from "./pin";

const NOW = new Date("2099-03-02T05:00:00Z");
const open = { pinHash: "aa", pinSalt: "bb", pinFailures: 0, pinLockedUntil: null };

describe("hashPin and verifyPin", () => {
  it("accepts the right PIN and refuses another", () => {
    const { hash, salt } = hashPin("2468");
    expect(verifyPin("2468", hash, salt)).toBe(true);
    expect(verifyPin("2469", hash, salt)).toBe(false);
  });
  it("uses a new salt every time and never stores the PIN", () => {
    const a = hashPin("2468");
    const b = hashPin("2468");
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(a.hash).not.toContain("2468");
  });
  it("refuses a malformed stored hash instead of throwing", () => {
    expect(verifyPin("2468", "zz", "zz")).toBe(false);
  });
});

describe("pinGate", () => {
  it("says no-pin without a hash", () => {
    expect(pinGate({ ...open, pinHash: null, pinSalt: null }, NOW)).toBe("no-pin");
  });
  it("says locked while the lock lasts and open exactly when it ends", () => {
    const until = new Date(NOW.getTime() + 1000);
    expect(pinGate({ ...open, pinLockedUntil: until }, NOW)).toBe("locked");
    expect(pinGate({ ...open, pinLockedUntil: until }, until)).toBe("open");
  });
  it("is open for a worker with a PIN and no lock", () => {
    expect(pinGate(open, NOW)).toBe("open");
  });
});

describe("lockUntil", () => {
  it("locks for the set minutes", () => {
    expect(lockUntil(NOW).getTime() - NOW.getTime()).toBe(PIN_LOCK_MINUTES * 60_000);
    expect(MAX_PIN_FAILURES).toBe(5);
  });
});
```

Run it. Expected: FAIL.

- [ ] **Step 7: Write `pin.ts`.**

```ts
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { PIN_LOCK_MINUTES } from "./config";

const KEY_BYTES = 32;

export type PinState = {
  pinHash: string | null;
  pinSalt: string | null;
  pinFailures: number;
  pinLockedUntil: Date | null;
};

export type PinGate = "no-pin" | "locked" | "open";

/** A salted scrypt hash of the PIN, both as hex. The PIN itself is never kept. */
export function hashPin(pin: string): { hash: string; salt: string } {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, KEY_BYTES);
  return { hash: hash.toString("hex"), salt: salt.toString("hex") };
}

/** True when the PIN matches. A stored value that is not valid hex of the right length is simply false. */
export function verifyPin(pin: string, hashHex: string, saltHex: string): boolean {
  const hexOnly = /^[0-9a-f]+$/;
  if (!hexOnly.test(hashHex) || !hexOnly.test(saltHex) || hashHex.length !== KEY_BYTES * 2) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), KEY_BYTES);
  return timingSafeEqual(expected, actual);
}

/** Whether a PIN may be tried now: no PIN set, locked (until the lock time has passed), or open. */
export function pinGate(state: PinState, now: Date): PinGate {
  if (state.pinHash === null || state.pinSalt === null) return "no-pin";
  if (state.pinLockedUntil !== null && state.pinLockedUntil.getTime() > now.getTime()) return "locked";
  return "open";
}

export function lockUntil(now: Date): Date {
  return new Date(now.getTime() + PIN_LOCK_MINUTES * 60_000);
}
```

(Remove the `void MAX_PIN_FAILURES` line and the unused import if lint complains: `pin.ts` does not need `MAX_PIN_FAILURES`; the test imports it from config.) Run `pin.test.ts`. Expected: PASS.

- [ ] **Step 8: Write the failing test** `schemas.test.ts`: assert that `pinSchema` accepts "1234", "123456" and refuses "123", "1234567", "12a4", "" with the message `PIN_RULE`; `jobTitleSchema` trims and refuses "" and 61 characters; `checkInSchema` needs uuids for `memberId` and `teamId`, accepts `location: null`, refuses latitude 91 with `ATTENDANCE_MESSAGES.badLocation`; `normaliseLocation({lat: -26.123456789, lng: 28.987654321, accuracyMeters: 12.6})` gives `{lat: -26.12346, lng: 28.98765, accuracyMeters: 13}`; `manualSignOutSchema` refuses a blank place (`placeNeeded`) and a blank reason (`reasonNeeded`), trims both; `correctDaySchema` with `dayPart: null` and `checkOutAt: null` fails with `nothingToChange`, and a blank note fails with `noteNeeded`; `addDaySchema` refuses "2099-02-30" with `badDate`. Run: FAIL.

- [ ] **Step 9: Write `schemas.ts`.**

```ts
import { z } from "zod";
import { fromDateString, toDateString } from "../quotes/reference";
import { NOTE_MAX, PLACE_MAX, REASON_MAX } from "./config";
import { ATTENDANCE_MESSAGES as M, DAY_PARTS, PIN_PATTERN, PIN_RULE } from "./labels";

export const pinSchema = z.string().regex(PIN_PATTERN, PIN_RULE);
export const jobTitleSchema = z.string().trim().min(1, M.jobTitleRule).max(60, M.jobTitleRule);

export const locationSchema = z.object(
  {
    lat: z.number().min(-90, M.badLocation).max(90, M.badLocation),
    lng: z.number().min(-180, M.badLocation).max(180, M.badLocation),
    accuracyMeters: z.number().min(0, M.badLocation).max(100_000, M.badLocation).nullable(),
  },
  { error: M.badLocation },
);
export type Location = z.output<typeof locationSchema>;

/** About one metre of precision, and a whole number of metres of accuracy: all that is worth keeping. */
export function normaliseLocation(location: Location): Location {
  return {
    lat: Math.round(location.lat * 1e5) / 1e5,
    lng: Math.round(location.lng * 1e5) / 1e5,
    accuracyMeters: location.accuracyMeters === null ? null : Math.round(location.accuracyMeters),
  };
}

export const checkInSchema = z.object({
  memberId: z.uuid({ error: M.workerNotFound }),
  pin: pinSchema,
  teamId: z.uuid({ error: M.teamNotFound }),
  location: locationSchema.nullable(),
});
export type CheckInInput = z.input<typeof checkInSchema>;

export const manualSignOutSchema = z.object({
  attendanceId: z.uuid({ error: M.dayNotFound }),
  /** Null means now. */
  at: z.date().nullable(),
  place: z.string().trim().min(1, M.placeNeeded).max(PLACE_MAX, M.placeNeeded),
  reason: z.string().trim().min(1, M.reasonNeeded).max(REASON_MAX, M.reasonNeeded),
  location: locationSchema.nullable(),
});
export type ManualSignOutInput = z.input<typeof manualSignOutSchema>;

const note = z.string().trim().min(1, M.noteNeeded).max(NOTE_MAX, M.noteNeeded);
const dayPart = z.enum(DAY_PARTS);

export const correctDaySchema = z
  .object({
    attendanceId: z.uuid({ error: M.dayNotFound }),
    dayPart: dayPart.nullable(),
    checkOutAt: z.date().nullable(),
    note,
  })
  .refine((v) => v.dayPart !== null || v.checkOutAt !== null, { error: M.nothingToChange });
export type CorrectDayInput = z.input<typeof correctDaySchema>;

const realDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, M.badDate)
  .refine((v) => toDateString(fromDateString(v)) === v, M.badDate);

export const addDaySchema = z.object({
  memberId: z.uuid({ error: M.workerNotFound }),
  date: realDate,
  teamId: z.uuid({ error: M.teamNotFound }),
  dayPart,
  note,
});
export type AddDayInput = z.input<typeof addDaySchema>;
```

Run `schemas.test.ts` and then `npm.cmd test -- src/attendance` and `npm.cmd run typecheck -w @ace/core`. Expected: PASS and no errors.

- [ ] **Step 10: Commit.**

```bash
git add packages/core/src/attendance/config.ts packages/core/src/attendance/labels.ts packages/core/src/attendance/client.ts packages/core/src/attendance/client.test.ts packages/core/src/attendance/rules.ts packages/core/src/attendance/rules.test.ts packages/core/src/attendance/pin.ts packages/core/src/attendance/pin.test.ts packages/core/src/attendance/schemas.ts packages/core/src/attendance/schemas.test.ts packages/core/package.json
git commit -m "feat(core): attendance rules, PIN hashing, labels and input checks (8a)"
```

---

### Task 3: Selfie storage, store helpers, test helpers and workers

**Files:**
- Create: `packages/core/src/attendance/storage.ts`, `store.ts`, `workers.ts`, `test-helpers.ts`
- Test: `packages/core/src/attendance/storage.test.ts`, `workers.db.test.ts`
- Modify: `packages/core/scripts/setup-storage.ts`

**Interfaces:**
- Consumes: Task 2 (`hashPin`, `pinSchema`, `jobTitleSchema`, `ATTENDANCE_MESSAGES`, `ATTENDANCE_BUCKET`).
- Produces:
  - `storage.ts`: `attendanceKey(id: string): string`, `isAttendanceKey(key: string): boolean`, `supabaseAttendanceStorage(): PhotoStorage`. The `PhotoStorage` type and `memoryPhotoStorage` are reused from `../jobs/storage`.
  - `store.ts`: `type AttendanceStore`, `lockMember(store, memberId)`, `logAttendanceEvent(store, actor, action, entityId, after?)`.
  - `workers.ts`: `listWorkers(store, actor)`, `setWorkerPin(store, actor, memberId, pin)`, `setJobTitle(store, actor, memberId, title)`, type `WorkerRow`.
  - `test-helpers.ts`: `makeWorker(tx, opts?)`, `tinyJpeg()`, `FIXED_NOW`.

- [ ] **Step 1: Write the failing test** `storage.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { attendanceKey, isAttendanceKey } from "./storage";

const ID = "3f2a9b6e-1c4d-4e8f-9a7b-0d5c6e7f8a9b";

describe("attendanceKey", () => {
  it("builds the key from a uuid only, in lowercase", () => {
    expect(attendanceKey(ID.toUpperCase())).toBe(`attendance/${ID}.jpg`);
  });
  it("refuses anything that is not a uuid", () => {
    expect(() => attendanceKey("../secret")).toThrow();
    expect(() => attendanceKey("")).toThrow();
  });
  it("recognises only its own keys", () => {
    expect(isAttendanceKey(`attendance/${ID}.jpg`)).toBe(true);
    expect(isAttendanceKey(`visits/${ID}/${ID}.jpg`)).toBe(false);
    expect(isAttendanceKey(`attendance/${ID}.png`)).toBe(false);
    expect(isAttendanceKey(`attendance/../${ID}.jpg`)).toBe(false);
  });
});
```

Run `npm.cmd test -- src/attendance/storage.test.ts`. Expected: FAIL.

- [ ] **Step 2: Write `storage.ts`**, modelled on `jobs/storage.ts` (read it; keep its error words and its no-text-from-the-storage rule):

```ts
// Where check-in selfies live: a private Supabase Storage bucket, reached only from the staff app with the
// service role key. Nothing here checks who is asking: every caller does. Keys are built only from checked
// uuids; no error from the storage is passed on, only fixed words.

import { z } from "zod";
import { DomainError } from "../customers/access";
import { getSupabaseAdmin } from "../supabase-admin";
import type { PhotoStorage } from "../jobs/storage";
import { STORAGE_FAILED } from "../jobs/storage";
import { ATTENDANCE_BUCKET } from "./config";
import { ATTENDANCE_MESSAGES } from "./labels";

const UUID_PART = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_PATTERN = new RegExp(`^attendance/${UUID_PART}\\.jpg$`);

export const isAttendanceKey = (key: string): boolean => KEY_PATTERN.test(key);

/** The key of one selfie. Built only from a checked uuid, in lowercase as the database gives it. */
export function attendanceKey(attendanceId: string): string {
  if (!z.uuid().safeParse(attendanceId).success) throw new DomainError(ATTENDANCE_MESSAGES.dayNotFound);
  return `attendance/${attendanceId.toLowerCase()}.jpg`;
}

function checkKey(key: string): string {
  if (!isAttendanceKey(key)) throw new DomainError(ATTENDANCE_MESSAGES.dayNotFound);
  return key;
}

function isMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  return e.status === 404 || e.statusCode === "404" || e.code === "NoSuchKey";
}

/** The private selfie bucket, server only. Every failure becomes `STORAGE_FAILED`. */
export function supabaseAttendanceStorage(): PhotoStorage {
  if ("window" in globalThis) throw new Error("Selfie storage runs on the server only.");
  let client: ReturnType<typeof getSupabaseAdmin> | null = null;
  const bucket = () => {
    client ??= getSupabaseAdmin();
    return client.storage.from(ATTENDANCE_BUCKET);
  };
  const failed = () => new Error(STORAGE_FAILED);
  return {
    async put(key, bytes, contentType) {
      checkKey(key);
      let ok = false;
      try {
        const { error } = await bucket().upload(key, bytes, { contentType, upsert: true, cacheControl: "0" });
        ok = !error;
      } catch {
        ok = false;
      }
      if (!ok) throw failed();
    },
    async get(key) {
      checkKey(key);
      let result: Uint8Array | null | undefined;
      try {
        const { data, error } = await bucket().download(key);
        if (error) result = isMissing(error) ? null : undefined;
        else result = new Uint8Array(await data.arrayBuffer());
      } catch {
        result = undefined;
      }
      if (result === undefined) throw failed();
      return result;
    },
    async remove(keys) {
      keys.forEach(checkKey);
      if (keys.length === 0) return;
      let ok = false;
      try {
        const { error } = await bucket().remove(keys);
        ok = !error;
      } catch {
        ok = false;
      }
      if (!ok) throw failed();
    },
  };
}
```

Run the storage test. Expected: PASS.

- [ ] **Step 3: Write `store.ts`.**

```ts
import { recordAudit, staffParty } from "../audit";
import type { Actor } from "../customers/access";
import type { Db } from "../db";
import type { Prisma } from "../generated/prisma/client";

/** What the attendance functions need. Works with the normal connection or a transaction. */
export type AttendanceStore = Pick<
  Db,
  | "attendance"
  | "attendanceCorrection"
  | "teamMember"
  | "team"
  | "wagesSettings"
  | "auditLog"
  | "$executeRaw"
>;

/** One worker's attendance work takes turns (advisory lock, ends with the transaction; salt 9). */
export async function lockMember(store: Pick<Db, "$executeRaw">, memberId: string): Promise<void> {
  await store.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${memberId}, 9))`;
}

/**
 * An audit line for attendance. `after` holds ids, fixed words and counts only: never coordinates, places,
 * reasons, names or PINs.
 */
export async function logAttendanceEvent(
  store: Pick<Db, "auditLog">,
  actor: Actor,
  action: string,
  entityId: string,
  after?: Prisma.InputJsonObject,
): Promise<void> {
  const party = staffParty(actor);
  await recordAudit(store, {
    actorType: party.actorType,
    ...(party.actorId ? { actorId: party.actorId } : {}),
    action,
    entityType: "attendance",
    entityId,
    ...(after !== undefined ? { after } : {}),
    ...(party.ip ? { ip: party.ip } : {}),
    ...(party.userAgent ? { userAgent: party.userAgent } : {}),
  });
}
```

- [ ] **Step 4: Write `test-helpers.ts`.**

```ts
// Made-up rows for the attendance tests, written inside the test's rolled-back transaction.

import type { Prisma } from "../generated/prisma/client";
import { makeMember, makeTeam } from "../jobs/test-helpers";
import { hashPin } from "./pin";

type Tx = Prisma.TransactionClient;

/** 07:00 on Monday 2 March 2099 in South Africa (05:00 UTC). */
export const FIXED_NOW = new Date("2099-03-02T05:00:00.000Z");
export const FIXED_DAY = "2099-03-02";

/** A made-up worker with a PIN, in a made-up team. */
export async function makeWorker(
  tx: Tx,
  opts: { pin?: string | null; teamId?: string; archived?: boolean } = {},
): Promise<{ memberId: string; teamId: string }> {
  const teamId = opts.teamId ?? (await makeTeam(tx));
  const memberId = await makeMember(tx, teamId, opts.archived ? { archived: true } : {});
  const pin = opts.pin === undefined ? "1234" : opts.pin;
  if (pin !== null) {
    const { hash, salt } = hashPin(pin);
    await tx.teamMember.update({
      where: { id: memberId },
      data: { pinHash: hash, pinSalt: salt, pinSetAt: FIXED_NOW },
      select: { id: true },
    });
  }
  return { memberId, teamId };
}

const word = (n: number): number[] => [(n >> 8) & 0xff, n & 0xff];
const segment = (marker: number, payload: number[]): number[] => [0xff, marker, ...word(payload.length + 2), ...payload];

/** A tiny hand-built JPEG (real markers, made-up picture data) that `cleanJpeg` accepts. */
export function tinyJpeg(): Uint8Array {
  const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
  const jfif = segment(0xe0, [...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const dqt = segment(0xdb, [0, ...new Array<number>(64).fill(1)]);
  const frame = segment(0xc0, [8, ...word(480), ...word(640), 1, 1, 0x11, 0]);
  const dht = segment(0xc4, [0, 1, ...new Array<number>(15).fill(0), 0]);
  const dri = segment(0xdd, [0, 4]);
  const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
  const data = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78];
  return new Uint8Array([0xff, 0xd8, ...jfif, ...dqt, ...frame, ...dht, ...dri, ...sos, ...data, 0xff, 0xd9]);
}
```

(If `makeMember`'s opts type rejects `{}` under the strict optional rules, pass only the keys that are set.)

- [ ] **Step 5: Write the failing test** `workers.db.test.ts` (pattern: `describe.skipIf(!dbTestsEnabled)`, `withRollback`, actors `owner`, `manager`, `crew` from `../jobs/test-helpers`). Cases: `listWorkers` as owner returns the made-up worker with `hasPin: true`, `locked: false`, the usual team name, and NO key named `pinHash` or `pinSalt` on the row (check `Object.keys`); a manager gets `ForbiddenError` from `listWorkers`; `setWorkerPin` stores a hash that is not the PIN and `verifyPin("2468", row.pinHash, row.pinSalt)` is true, resets `pinFailures` to 0 and `pinLockedUntil` to null (set both first with a direct update), writes one `attendance.pin_set` audit line whose `after` JSON does not contain the PIN (`JSON.stringify` check) and is refused for a manager and for "123"; `setJobTitle` trims and saves, refuses "" and a manager; archived or unknown member gives `ATTENDANCE_MESSAGES.workerNotFound`. Run: FAIL (the controller applies the migration first; implementer writes the test and runs only the pure tests).

- [ ] **Step 6: Write `workers.ts`.**

```ts
import { assertRole, DomainError, OWNER_ONLY, type Actor } from "../customers/access";
import { hashPin } from "./pin";
import { ATTENDANCE_MESSAGES } from "./labels";
import { jobTitleSchema, pinSchema } from "./schemas";
import { logAttendanceEvent, lockMember, type AttendanceStore } from "./store";

export type WorkerRow = {
  memberId: string;
  name: string;
  jobTitle: string;
  teamId: string;
  teamName: string;
  hasPin: boolean;
  locked: boolean;
};

/** Every unarchived worker, by name. Owner only. Never returns a hash or a salt. */
export async function listWorkers(
  store: Pick<AttendanceStore, "teamMember">,
  actor: Actor,
  now: Date = new Date(),
): Promise<WorkerRow[]> {
  assertRole(actor, OWNER_ONLY);
  const rows = await store.teamMember.findMany({
    where: { archivedAt: null, team: { archivedAt: null } },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      jobTitle: true,
      teamId: true,
      pinHash: true,
      pinLockedUntil: true,
      team: { select: { name: true } },
    },
  });
  return rows.map((row) => ({
    memberId: row.id,
    name: row.name,
    jobTitle: row.jobTitle,
    teamId: row.teamId,
    teamName: row.team.name,
    hasPin: row.pinHash !== null,
    locked: row.pinLockedUntil !== null && row.pinLockedUntil.getTime() > now.getTime(),
  }));
}

async function requireWorker(store: Pick<AttendanceStore, "teamMember">, memberId: string): Promise<void> {
  const row = await store.teamMember.findUnique({ where: { id: memberId }, select: { archivedAt: true } });
  if (!row || row.archivedAt !== null) throw new DomainError(ATTENDANCE_MESSAGES.workerNotFound);
}

/** Sets or resets a worker's PIN and clears any lock. Owner only. The PIN is never written to the audit log. */
export async function setWorkerPin(
  store: AttendanceStore,
  actor: Actor,
  memberId: string,
  pin: string,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const checked = pinSchema.safeParse(pin);
  if (!checked.success) throw new DomainError(checked.error.issues[0]!.message);
  await lockMember(store, memberId);
  await requireWorker(store, memberId);
  const { hash, salt } = hashPin(checked.data);
  await store.teamMember.update({
    where: { id: memberId },
    data: { pinHash: hash, pinSalt: salt, pinSetAt: now, pinFailures: 0, pinLockedUntil: null },
    select: { id: true },
  });
  await logAttendanceEvent(store, actor, "attendance.pin_set", memberId);
}

/** Changes the job title printed on payslips. Owner only. */
export async function setJobTitle(
  store: AttendanceStore,
  actor: Actor,
  memberId: string,
  title: string,
): Promise<void> {
  assertRole(actor, OWNER_ONLY);
  const checked = jobTitleSchema.safeParse(title);
  if (!checked.success) throw new DomainError(checked.error.issues[0]!.message);
  await requireWorker(store, memberId);
  await store.teamMember.update({ where: { id: memberId }, data: { jobTitle: checked.data }, select: { id: true } });
  await logAttendanceEvent(store, actor, "attendance.job_title_set", memberId);
}
```

- [ ] **Step 7: Extend `scripts/setup-storage.ts`** so it creates BOTH private buckets. Turn the body of `main` into `ensureBucket(supabase, name, fileSizeLimit)` (the same checks as today: a public bucket stops everything and changes nothing; an existing private bucket is left alone; creation uses `public: false`, the given `fileSizeLimit` and `allowedMimeTypes: ["image/jpeg"]`) and call it for `[PHOTO_BUCKET, PHOTO_MAX_BYTES]` and `[ATTENDANCE_BUCKET, ATTENDANCE_PHOTO_MAX_BYTES]` (import both from `../src/attendance/config`). Messages stay fixed words that name the bucket constant only. Do NOT run the script.

- [ ] **Step 8: Run what needs no database.** From `packages/core`: `npm.cmd test -- src/attendance` (storage, rules, pin, schemas pass; `*.db.test.ts` are skipped) and from the root `npm.cmd run typecheck`. Expected: pass, no type errors. (The controller applies the migration and runs `node scripts/test-db.mjs src/attendance/workers.db.test.ts`.)

- [ ] **Step 9: Commit.**

```bash
git add packages/core/src/attendance/storage.ts packages/core/src/attendance/storage.test.ts packages/core/src/attendance/store.ts packages/core/src/attendance/workers.ts packages/core/src/attendance/workers.db.test.ts packages/core/src/attendance/test-helpers.ts packages/core/scripts/setup-storage.ts
git commit -m "feat(core): selfie storage, worker PINs and job titles (8a)"
```

---

### Task 4: Check in and the selfie reader

**Files:**
- Create: `packages/core/src/attendance/check-in.ts`
- Test: `packages/core/src/attendance/check-in.db.test.ts`

**Interfaces:**
- Consumes: Tasks 2 and 3. `cleanJpeg` from `../jobs/jpeg`; `lockTeam` from `../jobs/store`; `TxRunner` from `../portal/access`; `PhotoStorage`, `STORAGE_FAILED` from `../jobs/storage`.
- Produces:
  - `type AttendanceDeps = { runTx: TxRunner; storage: PhotoStorage; now?: () => Date }`
  - `type PinOutcome = "ok" | "wrong-pin" | "locked" | "no-pin"`
  - `verifyPinAttempt(store: AttendanceStore, memberId: string, pin: string, now: Date): Promise<PinOutcome>`
  - `type CheckInResult = { ok: true; attendanceId: string } | { ok: false; reason: "wrong-pin" | "locked" | "no-pin" | "already-in" }`
  - `checkIn(deps, actor, input: { memberId; pin; teamId; location: Location | null; photo: Uint8Array }): Promise<CheckInResult>`
  - `readSelfie(store: Pick<AttendanceStore, "attendance">, storage: PhotoStorage, actor: Actor, attendanceId: string): Promise<Uint8Array | null>`
  - `CHECK_IN_REFUSALS: Record<"wrong-pin" | "locked" | "no-pin" | "already-in", string>` (the fixed sentences the route shows).

- [ ] **Step 1: Write the failing database test** `check-in.db.test.ts`. Use `deps = { runTx: (fn) => fn(tx), storage: memoryPhotoStorage(), now: () => FIXED_NOW }` inside `withRollback`. Cases:
  1. **Success:** manager checks in a worker with PIN "1234", the day's team = a second team, location `{lat: -26.18, lng: 28.25, accuracyMeters: 9}`. Expect `ok: true`; the row has `date` = 2099-03-02, `teamId` = the second team, `source CHECKED_IN`, `dayPart FULL`, `checkInAt` = `FIXED_NOW`, `photoState STORED`, `locationMissing false`, `checkInLat -26.18`; the storage holds `attendanceKey(id)` with `contentTypes` `image/jpeg`; one audit line `attendance.checked_in` whose JSON has no `lat`, `lng` or `pin` text.
  2. **No location:** `location: null` gives `locationMissing true` and null coordinates, and `attendanceFlags` for it is `["NO_LOCATION"]` after the day (use `attendanceFlags(row, FIXED_DAY)`).
  3. **Wrong PIN:** returns `{ok:false, reason:"wrong-pin"}`, no row, no file, `pinFailures` is 1. Do it five times: the fifth returns `locked`, `pinFailures` is 0 and `pinLockedUntil` is `FIXED_NOW` + 10 minutes. Then the CORRECT PIN at `FIXED_NOW` + 5 minutes still returns `locked` and at + 10 minutes works (pass a different `now`).
  4. **No PIN set:** `makeWorker(tx, {pin: null})` gives `no-pin`.
  5. **Already in:** a second check in the same day gives `already-in` BEFORE the PIN is tried: use a wrong PIN the second time and expect `already-in` and `pinFailures` still 0.
  6. **Storage failure:** `storage.failing.put = true` throws `DomainError` with `ATTENDANCE_MESSAGES.photoNotSaved` and no row exists.
  7. **Row cannot be written:** archive the chosen day team (`archivedAt`), expect `DomainError` `ATTENDANCE_MESSAGES.teamNotFound`, no row, and the storage is EMPTY again (the file was removed).
  8. **Bad photo:** `new Uint8Array([1, 2, 3])` throws a `DomainError` and nothing is stored; a photo over `ATTENDANCE_PHOTO_MAX_BYTES` is refused.
  9. **Roles:** `crew` actor gets `ForbiddenError`; an archived worker or unknown uuid gives `workerNotFound`.
  10. **`readSelfie`:** returns the stored bytes for a manager; null for a row whose `photoState` is `DELETED` and for an unknown id; `ForbiddenError` for crew.
  Run via `node scripts/test-db.mjs src/attendance/check-in.db.test.ts` (controller). Expected before the code exists: FAIL.

- [ ] **Step 2: Write `check-in.ts`.**

```ts
import { randomUUID } from "node:crypto";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { cleanJpeg } from "../jobs/jpeg";
import type { PhotoStorage } from "../jobs/storage";
import { lockTeam } from "../jobs/store";
import type { TxRunner } from "../portal/access";
import { fromDateString, todaySA } from "../quotes/reference";
import { ATTENDANCE_PHOTO_MAX_BYTES, MAX_PIN_FAILURES } from "./config";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import { lockUntil, pinGate, verifyPin } from "./pin";
import { checkInSchema, normaliseLocation, type Location } from "./schemas";
import { attendanceKey } from "./storage";
import { lockMember, logAttendanceEvent, type AttendanceStore } from "./store";

export type AttendanceDeps = { runTx: TxRunner; storage: PhotoStorage; now?: () => Date };

export type PinOutcome = "ok" | "wrong-pin" | "locked" | "no-pin";

export type CheckInResult =
  | { ok: true; attendanceId: string }
  | { ok: false; reason: "wrong-pin" | "locked" | "no-pin" | "already-in" };

/** The fixed sentence for each refusal a check in can return. */
export const CHECK_IN_REFUSALS: Record<Exclude<CheckInResult, { ok: true }>["reason"], string> = {
  "wrong-pin": M.wrongPin,
  locked: M.pinLocked,
  "no-pin": M.noPin,
  "already-in": M.alreadyIn,
};

/**
 * Tries a PIN for a worker. Run it in a transaction that is NOT rolled back for a wrong PIN: it returns the
 * outcome (never throws for a wrong PIN) so the failure count is saved. The fifth wrong try in a row locks the
 * worker for 10 minutes and resets the count.
 */
export async function verifyPinAttempt(
  store: AttendanceStore,
  memberId: string,
  pin: string,
  now: Date,
): Promise<PinOutcome> {
  await lockMember(store, memberId);
  const row = await store.teamMember.findUnique({
    where: { id: memberId },
    select: { archivedAt: true, pinHash: true, pinSalt: true, pinFailures: true, pinLockedUntil: true },
  });
  if (!row || row.archivedAt !== null) throw new DomainError(M.workerNotFound);
  const gate = pinGate(row, now);
  if (gate !== "open" || row.pinHash === null || row.pinSalt === null) return gate === "open" ? "no-pin" : gate;
  if (verifyPin(pin, row.pinHash, row.pinSalt)) {
    if (row.pinFailures !== 0 || row.pinLockedUntil !== null) {
      await store.teamMember.update({
        where: { id: memberId },
        data: { pinFailures: 0, pinLockedUntil: null },
        select: { id: true },
      });
    }
    return "ok";
  }
  const failures = row.pinFailures + 1;
  if (failures >= MAX_PIN_FAILURES) {
    await store.teamMember.update({
      where: { id: memberId },
      data: { pinFailures: 0, pinLockedUntil: lockUntil(now) },
      select: { id: true },
    });
    return "locked";
  }
  await store.teamMember.update({ where: { id: memberId }, data: { pinFailures: failures }, select: { id: true } });
  return "wrong-pin";
}

const todayKey = (now: Date) => ({ date: fromDateString(todaySA(now)) });

/** Best effort: a file that cannot be removed now is an orphan, never a reason to fail the answer. */
async function removeQuietly(storage: PhotoStorage, key: string): Promise<void> {
  try {
    await storage.remove([key]);
  } catch {
    // The orphan is listed in the known limits.
  }
}

/**
 * Checks a worker in: the manager's request, the worker's PIN, a selfie and (when readable) the phone's
 * location. Steps: check the photo; one transaction for "already in" and the PIN; store the selfie; one
 * transaction that writes the day. If the day cannot be written the selfie is removed again.
 */
export async function checkIn(
  deps: AttendanceDeps,
  actor: Actor,
  input: {
    memberId: string;
    pin: string;
    teamId: string;
    location: Location | null;
    photo: Uint8Array;
  },
): Promise<CheckInResult> {
  assertRole(actor, MANAGEMENT);
  const parsed = checkInSchema.safeParse({
    memberId: input.memberId,
    pin: input.pin,
    teamId: input.teamId,
    location: input.location,
  });
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const { memberId, pin, teamId } = parsed.data;
  const location = parsed.data.location === null ? null : normaliseLocation(parsed.data.location);
  const photo = cleanJpeg(input.photo, ATTENDANCE_PHOTO_MAX_BYTES).bytes;
  const now = deps.now?.() ?? new Date();

  const gate = await deps.runTx(async (tx): Promise<PinOutcome | "already-in"> => {
    await lockMember(tx, memberId);
    const member = await tx.teamMember.findUnique({ where: { id: memberId }, select: { archivedAt: true } });
    if (!member || member.archivedAt !== null) throw new DomainError(M.workerNotFound);
    const existing = await tx.attendance.findUnique({
      where: { memberId_date: { memberId, ...todayKey(now) } },
      select: { id: true },
    });
    if (existing) return "already-in";
    return verifyPinAttempt(tx, memberId, pin, now);
  });
  if (gate !== "ok") return { ok: false, reason: gate };

  const attendanceId = randomUUID();
  const key = attendanceKey(attendanceId);
  try {
    await deps.storage.put(key, photo, "image/jpeg");
  } catch {
    throw new DomainError(M.photoNotSaved);
  }

  try {
    const outcome = await deps.runTx(async (tx): Promise<"written" | "already-in"> => {
      await lockMember(tx, memberId);
      const existing = await tx.attendance.findUnique({
        where: { memberId_date: { memberId, ...todayKey(now) } },
        select: { id: true },
      });
      if (existing) return "already-in";
      await lockTeam(tx, teamId).catch(() => {
        throw new DomainError(M.teamNotFound);
      });
      const team = await tx.team.findUnique({ where: { id: teamId }, select: { archivedAt: true } });
      if (!team || team.archivedAt !== null) throw new DomainError(M.teamNotFound);
      await tx.attendance.create({
        data: {
          id: attendanceId,
          memberId,
          ...todayKey(now),
          teamId,
          source: "CHECKED_IN",
          dayPart: "FULL",
          checkInAt: now,
          checkInLat: location?.lat ?? null,
          checkInLng: location?.lng ?? null,
          checkInAccuracy: location?.accuracyMeters ?? null,
          locationMissing: location === null,
          photoState: "STORED",
          createdById: actor.id,
        },
        select: { id: true },
      });
      await logAttendanceEvent(tx, actor, "attendance.checked_in", attendanceId, {
        memberId,
        teamId,
        locationMissing: location === null,
      });
      return "written";
    });
    if (outcome === "already-in") {
      await removeQuietly(deps.storage, key);
      return { ok: false, reason: "already-in" };
    }
    return { ok: true, attendanceId };
  } catch (error) {
    await removeQuietly(deps.storage, key);
    throw error;
  }
}

/** The selfie of a day, or null when there is none (never taken, or deleted after the retention time). */
export async function readSelfie(
  store: Pick<AttendanceStore, "attendance">,
  storage: PhotoStorage,
  actor: Actor,
  attendanceId: string,
): Promise<Uint8Array | null> {
  assertRole(actor, MANAGEMENT);
  const row = await store.attendance.findUnique({
    where: { id: attendanceId },
    select: { photoState: true },
  });
  if (!row || row.photoState !== "STORED") return null;
  return storage.get(attendanceKey(attendanceId));
}
```

Notes for the implementer: (a) `findUnique` with a non-uuid `attendanceId` in `readSelfie` must not throw a database error: check `z.uuid().safeParse` first and return null; (b) if `lockTeam`'s refusal message is `JOB_MESSAGES.teamNotFound`, the `.catch` above converts it, keep it; (c) the unused `verifyPinAttempt` branch `gate === "open" ? "no-pin"` only covers the type narrowing for a null hash and is unreachable at run time (keep it, it is what makes the types sound).

- [ ] **Step 3: Run.** `npm.cmd run typecheck` from the root, `npm.cmd test -- src/attendance` from `packages/core`. Expected: pass. The controller runs `node scripts/test-db.mjs src/attendance/check-in.db.test.ts`. Expected: all pass.

- [ ] **Step 4: Commit.**

```bash
git add packages/core/src/attendance/check-in.ts packages/core/src/attendance/check-in.db.test.ts
git commit -m "feat(core): check in with PIN, selfie and location (8a)"
```

---

### Task 5: Sign out all, early sign out, corrections and added days

**Files:**
- Create: `packages/core/src/attendance/check-out.ts`, `corrections.ts`
- Test: `packages/core/src/attendance/check-out.db.test.ts`, `corrections.db.test.ts`

**Interfaces:**
- Consumes: Tasks 2 to 4. `lockMember`, `logAttendanceEvent`, `AttendanceStore`, schemas.
- Produces:
  - `signOutAll(store: AttendanceStore, actor: Actor, location: Location | null, now?: Date): Promise<{ count: number }>`
  - `manualSignOut(store: AttendanceStore, actor: Actor, input: ManualSignOutInput, now?: Date): Promise<void>`
  - `correctDay(store: AttendanceStore, actor: Actor, input: CorrectDayInput, now?: Date): Promise<void>`
  - `addDay(store: AttendanceStore, actor: Actor, input: AddDayInput, now?: Date): Promise<{ id: string }>`

- [ ] **Step 1: Write the failing test** `check-out.db.test.ts` (rolled-back transaction, rows created directly with `tx.attendance.create` using a small local helper `makeDay(tx, memberId, teamId, over)` that sets `source CHECKED_IN`, `checkInAt` `FIXED_NOW`, `photoState STORED`, `locationMissing true`). Cases:
  - `signOutAll`: three checked-in workers today plus one already out, plus one open row dated yesterday: returns `{count: 3}`, today's open rows get `checkOutAt = now`, `checkOutKind ALL`, the phone's coordinates (or null), yesterday's row is untouched, the already-out row is unchanged, one audit line `attendance.signed_out_all` whose `after` is `{ count: 3 }` only; a second call returns `{count: 0}` and writes NO audit line; crew is `ForbiddenError`.
  - `manualSignOut`: with `at: null` uses `now`; with an explicit `at` of 11:00 SA (`new Date("2099-03-02T09:00:00Z")`) sets that time, `checkOutKind MANUAL`, the place and reason trimmed, location saved; refused with `badTime` when `at` is before `checkInAt`, in the future (after `now`), or on another SA day; refused with `placeNeeded`/`reasonNeeded` for blanks; `alreadyOut` when it already has a check out; `notToday` for yesterday's row; `dayNotFound` for an unknown id; one audit line `attendance.signed_out_early` with no place or reason text in the JSON; flags afterwards include `EARLY_SIGN_OUT`.
  Expected before code: FAIL.

- [ ] **Step 2: Write `check-out.ts`.**

```ts
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import { fromDateString, todaySA } from "../quotes/reference";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import { manualSignOutSchema, normaliseLocation, type Location, type ManualSignOutInput } from "./schemas";
import { lockMember, logAttendanceEvent, type AttendanceStore } from "./store";

const placeOf = (location: Location | null) => {
  const l = location === null ? null : normaliseLocation(location);
  return { checkOutLat: l?.lat ?? null, checkOutLng: l?.lng ?? null };
};

/**
 * Signs out everyone checked in today and not yet out, at this moment, with the manager's phone location
 * (when readable). No PINs and no selfies. Earlier days that were left open are fixed with a correction.
 */
export async function signOutAll(
  store: AttendanceStore,
  actor: Actor,
  location: Location | null,
  now: Date = new Date(),
): Promise<{ count: number }> {
  assertRole(actor, MANAGEMENT);
  const { count } = await store.attendance.updateMany({
    where: { date: fromDateString(todaySA(now)), checkOutAt: null, source: "CHECKED_IN" },
    data: { checkOutAt: now, checkOutKind: "ALL", ...placeOf(location) },
  });
  if (count > 0) {
    await logAttendanceEvent(store, actor, "attendance.signed_out_all", todaySA(now), { count });
  }
  return { count };
}

/**
 * Signs one worker out early (today's open day only): the time (now when empty), the place and the reason,
 * all required. The time must be after check in, on today's date, and not in the future.
 */
export async function manualSignOut(
  store: AttendanceStore,
  actor: Actor,
  input: ManualSignOutInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const parsed = manualSignOutSchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  const row = await store.attendance.findUnique({
    where: { id: data.attendanceId },
    select: { memberId: true },
  });
  if (!row) throw new DomainError(M.dayNotFound);
  await lockMember(store, row.memberId);
  const day = await store.attendance.findUnique({
    where: { id: data.attendanceId },
    select: { date: true, checkInAt: true, checkOutAt: true },
  });
  if (!day) throw new DomainError(M.dayNotFound);
  if (day.checkOutAt !== null) throw new DomainError(M.alreadyOut);
  const today = todaySA(now);
  if (day.date.toISOString().slice(0, 10) !== today) throw new DomainError(M.notToday);
  const at = data.at ?? now;
  if (at.getTime() > now.getTime() || todaySA(at) !== today) throw new DomainError(M.badTime);
  if (day.checkInAt !== null && at.getTime() < day.checkInAt.getTime()) throw new DomainError(M.badTime);
  const { count } = await store.attendance.updateMany({
    where: { id: data.attendanceId, checkOutAt: null },
    data: {
      checkOutAt: at,
      checkOutKind: "MANUAL",
      checkOutPlace: data.place,
      checkOutReason: data.reason,
      ...placeOf(data.location),
    },
  });
  if (count !== 1) throw new DomainError(M.alreadyOut);
  await logAttendanceEvent(store, actor, "attendance.signed_out_early", data.attendanceId);
}
```

(`day.date` is a `Date` at UTC midnight for a `@db.Date` column; if the repo's `toDateString` from `../quotes/reference` is the established way to read it, use that instead of `toISOString().slice(0, 10)`.) A worker "not checked in" (no row) is `dayNotFound`; `M.notCheckedIn` is used by the page for the missing-row wording only.

- [ ] **Step 3: Write the failing test** `corrections.db.test.ts`. Cases:
  - `correctDay` with `dayPart: "HALF"`: row becomes HALF; one `AttendanceCorrection` with `note`, `byId` = the actor id, `before` `{dayPart:"FULL"}`, `after` `{dayPart:"HALF"}`; one audit line `attendance.corrected` (no note text in it).
  - `correctDay` adding a missing check out (`checkOutAt` 15:00 SA) to an open past row: `checkOutKind MANUAL`, place `"Added in a correction"`, reason = the note; refused when the time is before check in or on another day (`badTime`); setting the same `dayPart` and no check out is `nothingToChange`; blank note `noteNeeded`; unknown id `dayNotFound`; changing the check out of a row that already has one is allowed only when `checkOutAt` differs and is valid (before/after record both times as ISO strings).
  - `addDay`: creates an `ADDED_BY_STAFF` row (`checkInAt` null, `photoState NONE`, `locationMissing false`), a correction with `before` `{}` and `after` `{source, dayPart, teamId}`, an audit line `attendance.day_added`; `dayExists` when the worker has that day; `badDate` for a date after today or older than `ADD_DAY_MAX_DAYS_BACK` days; `teamNotFound` for an archived team; `workerNotFound` for archived/unknown; crew `ForbiddenError`.
  Expected before code: FAIL.

- [ ] **Step 4: Write `corrections.ts`.**

```ts
import { randomUUID } from "node:crypto";
import { assertRole, DomainError, MANAGEMENT, type Actor } from "../customers/access";
import type { Prisma } from "../generated/prisma/client";
import { lockTeam } from "../jobs/store";
import { fromDateString, toDateString, todaySA } from "../quotes/reference";
import { ADD_DAY_MAX_DAYS_BACK } from "./config";
import { ATTENDANCE_MESSAGES as M } from "./labels";
import { addDaySchema, correctDaySchema, type AddDayInput, type CorrectDayInput } from "./schemas";
import { lockMember, logAttendanceEvent, type AttendanceStore } from "./store";

const DAY_MS = 86_400_000;

/**
 * Changes a day: full or half, or a check out time (adding a missing one or changing one). Every change is
 * kept as an append-only correction note with who made it; nothing is overwritten silently.
 */
export async function correctDay(
  store: AttendanceStore,
  actor: Actor,
  input: CorrectDayInput,
  now: Date = new Date(),
): Promise<void> {
  assertRole(actor, MANAGEMENT);
  const parsed = correctDaySchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  const found = await store.attendance.findUnique({ where: { id: data.attendanceId }, select: { memberId: true } });
  if (!found) throw new DomainError(M.dayNotFound);
  await lockMember(store, found.memberId);
  const day = await store.attendance.findUnique({
    where: { id: data.attendanceId },
    select: { date: true, dayPart: true, checkInAt: true, checkOutAt: true },
  });
  if (!day) throw new DomainError(M.dayNotFound);

  const before: Record<string, string> = {};
  const after: Record<string, string> = {};
  const update: Prisma.AttendanceUpdateInput = {};
  if (data.dayPart !== null && data.dayPart !== day.dayPart) {
    before.dayPart = day.dayPart;
    after.dayPart = data.dayPart;
    update.dayPart = data.dayPart;
  }
  if (data.checkOutAt !== null) {
    const at = data.checkOutAt;
    const dateText = toDateString(day.date);
    if (todaySA(at) !== dateText || at.getTime() > now.getTime()) throw new DomainError(M.badTime);
    if (day.checkInAt !== null && at.getTime() < day.checkInAt.getTime()) throw new DomainError(M.badTime);
    if (day.checkOutAt === null || day.checkOutAt.getTime() !== at.getTime()) {
      before.checkOutAt = day.checkOutAt === null ? "none" : day.checkOutAt.toISOString();
      after.checkOutAt = at.toISOString();
      update.checkOutAt = at;
      if (day.checkOutAt === null) {
        update.checkOutKind = "MANUAL";
        update.checkOutPlace = "Added in a correction";
        update.checkOutReason = data.note;
      }
    }
  }
  if (Object.keys(after).length === 0) throw new DomainError(M.nothingToChange);
  await store.attendance.update({ where: { id: data.attendanceId }, data: update, select: { id: true } });
  await store.attendanceCorrection.create({
    data: { attendanceId: data.attendanceId, byId: actor.id, note: data.note, before, after },
    select: { id: true },
  });
  await logAttendanceEvent(store, actor, "attendance.corrected", data.attendanceId, {
    changed: Object.keys(after),
  });
}

/** Adds a day a worker worked but was never checked in (no time, no selfie, flagged "Added by staff"). */
export async function addDay(
  store: AttendanceStore,
  actor: Actor,
  input: AddDayInput,
  now: Date = new Date(),
): Promise<{ id: string }> {
  assertRole(actor, MANAGEMENT);
  const parsed = addDaySchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues[0]!.message);
  const data = parsed.data;
  const today = todaySA(now);
  const oldest = toDateString(new Date(fromDateString(today).getTime() - ADD_DAY_MAX_DAYS_BACK * DAY_MS));
  if (data.date > today || data.date < oldest) throw new DomainError(M.badDate);
  await lockMember(store, data.memberId);
  const member = await store.teamMember.findUnique({ where: { id: data.memberId }, select: { archivedAt: true } });
  if (!member || member.archivedAt !== null) throw new DomainError(M.workerNotFound);
  await lockTeam(store, data.teamId).catch(() => {
    throw new DomainError(M.teamNotFound);
  });
  const team = await store.team.findUnique({ where: { id: data.teamId }, select: { archivedAt: true } });
  if (!team || team.archivedAt !== null) throw new DomainError(M.teamNotFound);
  const existing = await store.attendance.findUnique({
    where: { memberId_date: { memberId: data.memberId, date: fromDateString(data.date) } },
    select: { id: true },
  });
  if (existing) throw new DomainError(M.dayExists);
  const id = randomUUID();
  await store.attendance.create({
    data: {
      id,
      memberId: data.memberId,
      date: fromDateString(data.date),
      teamId: data.teamId,
      source: "ADDED_BY_STAFF",
      dayPart: data.dayPart,
      photoState: "NONE",
      createdById: actor.id,
    },
    select: { id: true },
  });
  await store.attendanceCorrection.create({
    data: {
      attendanceId: id,
      byId: actor.id,
      note: data.note,
      before: {},
      after: { source: "ADDED_BY_STAFF", dayPart: data.dayPart, teamId: data.teamId },
    },
    select: { id: true },
  });
  await logAttendanceEvent(store, actor, "attendance.day_added", id, { memberId: data.memberId });
  return { id };
}
```

Typing notes: declare `const update: Prisma.AttendanceUpdateInput = {};` (with `import type { Prisma } from "../generated/prisma/client"`) instead of `Record<string, unknown>`, and drop the unused `addMonthsToDate` import. `data.date` and `oldest` are "YYYY-MM-DD" strings, compared as strings.

- [ ] **Step 5: Run.** Root `npm.cmd run typecheck`; `npm.cmd test -- src/attendance` from `packages/core`. Expected: pass. The controller runs `node scripts/test-db.mjs src/attendance/check-out.db.test.ts src/attendance/corrections.db.test.ts`. Expected: all pass.

- [ ] **Step 6: Commit.**

```bash
git add packages/core/src/attendance/check-out.ts packages/core/src/attendance/check-out.db.test.ts packages/core/src/attendance/corrections.ts packages/core/src/attendance/corrections.db.test.ts
git commit -m "feat(core): sign out all, early sign out, corrections and added days (8a)"
```

---

### Task 6: The day board and recent days

**Files:**
- Create: `packages/core/src/attendance/board.ts`
- Test: `packages/core/src/attendance/board.db.test.ts`

**Interfaces:**
- Consumes: Tasks 2 to 5; `attendanceFlags`, `mapLink` from `./rules`.
- Produces:

```ts
export type DaySummary = {
  attendanceId: string;
  date: string;               // "YYYY-MM-DD"
  teamId: string;
  teamName: string;
  source: "CHECKED_IN" | "ADDED_BY_STAFF";
  dayPart: "FULL" | "HALF";
  checkInAt: Date | null;
  checkOutAt: Date | null;
  checkOutKind: "ALL" | "MANUAL" | null;
  checkOutPlace: string | null;
  checkOutReason: string | null;
  hasPhoto: boolean;
  checkInMap: string | null;
  checkOutMap: string | null;
  flags: AttendanceFlag[];
};
export type BoardWorker = {
  memberId: string; name: string; jobTitle: string; usualTeamId: string; usualTeamName: string;
  hasPin: boolean; locked: boolean; today: DaySummary | null;
};
export type Board = { date: string; teams: { id: string; name: string }[]; workers: BoardWorker[] };
export type RecentDay = DaySummary & { memberId: string; memberName: string; corrections: number };
listBoard(store: Pick<AttendanceStore, "teamMember" | "team" | "attendance">, actor: Actor, now?: Date): Promise<Board>
listRecentDays(store: Pick<AttendanceStore, "attendance">, actor: Actor, opts?: { days?: number; now?: Date }): Promise<RecentDay[]>
```

- [ ] **Step 1: Write the failing test** `board.db.test.ts`. Cases: `listBoard` as manager lists unarchived workers of unarchived teams by name, `hasPin` true/false, `locked` true while `pinLockedUntil` is in the future, `today` null for a worker with no row and a summary for one with a row (with `flags`, `hasPhoto true`, `checkInMap` containing `google.com/maps?q=` for a located row and null for a missing location), `teams` lists only unarchived teams, the rotating worker's `today.teamName` is the DAY's team while `usualTeamName` stays the usual one; the result has no property named `pinHash`/`pinSalt`; crew is `ForbiddenError`. `listRecentDays` returns rows from the last 14 days before today (not today), newest first then by name, with `corrections` counts, `flags` including `NO_CHECK_OUT` for a past open row, and respects `days` (a row 20 days back is absent at the default). Expected before code: FAIL.

- [ ] **Step 2: Write `board.ts`** implementing the interfaces above. Read rows with `store.teamMember.findMany` (`where: { archivedAt: null, team: { archivedAt: null } }`, select name, jobTitle, teamId, `team.name`, pin fields) and `store.attendance.findMany({ where: { date: fromDateString(today) }, select: {...all summary fields..., team: { select: { name: true } } } })`, then join in memory by `memberId`. A row's `hasPhoto` is `photoState === "STORED"`; `checkInMap` is `mapLink(checkInLat, checkInLng)` when both are numbers, else null; `checkOutMap` likewise from `checkOutLat/Lng`; `flags = attendanceFlags({ date, source, locationMissing, checkOutAt, checkOutKind, checkOutLat }, today)`. Teams: `store.team.findMany({ where: { archivedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }], select: { id, name } })`. `listRecentDays`: `date` from `today - days` (default 14) up to the day BEFORE today, `orderBy: [{ date: "desc" }, { member: { name: "asc" } }, { id: "asc" }]`, `corrections: _count`. Compute dates with `fromDateString`/`toDateString` and `DAY_MS = 86_400_000` arithmetic as in Task 5. Both functions `assertRole(actor, MANAGEMENT)` first and never return PIN fields.

- [ ] **Step 3: Run.** Root typecheck; `npm.cmd test -- src/attendance`; the controller runs `node scripts/test-db.mjs src/attendance/board.db.test.ts`. Expected: pass.

- [ ] **Step 4: Commit.**

```bash
git add packages/core/src/attendance/board.ts packages/core/src/attendance/board.db.test.ts
git commit -m "feat(core): attendance board and recent days (8a)"
```

---

### Task 7: Selfie clean-up, barrel exports and the attendance index

**Files:**
- Create: `packages/core/src/attendance/cleanup.ts`, `packages/core/src/attendance/index.ts`
- Test: `packages/core/src/attendance/cleanup.db.test.ts`
- Modify: `packages/core/src/index.ts`

**Interfaces:**
- Consumes: Tasks 2 to 6; `addMonthsToDate` from `../jobs/schedule`; `TxRunner`.
- Produces: `runAttendanceCleanup(deps: { runTx: TxRunner; storage: PhotoStorage }, actor: Actor, now?: Date): Promise<{ photosRemoved: number } | null>` (null when it already ran today or nothing needed doing is NOT null: it returns `{ photosRemoved: 0 }`); `retentionCutoffDate(now, months): string`; and the barrel `attendance/index.ts` (below).

- [ ] **Step 1: Write the failing test** `cleanup.db.test.ts` (`storage = memoryPhotoStorage()`, `runTx: (fn) => fn(tx)`). Cases:
  - Rows with `photoState STORED` dated before the cut-off (2 months before `FIXED_NOW`: before 2099-01-02) lose their files and become `DELETED`; a row dated 2099-01-02 or later is kept; an `ADDED_BY_STAFF` row (`NONE`) is untouched; the rows themselves (and their times) still exist.
  - A storage `remove` failure (`storage.failing.remove = true`) leaves the rows `STORED`, throws nothing out of the function but returns `null`... (decide: let it throw the storage's own error? No: return `null` and leave `lastCleanupAt` unchanged) and the next run with the storage healthy removes them.
  - It runs at most once a day: after a successful run `lastCleanupAt` is `now`; a second call the same day returns `null` and removes nothing, even when a new old row appeared.
  - It reads `photoRetentionMonths` from `wages_settings` (set to 1, a row dated 2099-01-20 goes) and works when the settings row is missing (defaults to 2 and creates it).
  - It writes one audit line `attendance.photos_removed` with `{ count }` only when something was removed.
  - Crew is `ForbiddenError`.
  Expected before code: FAIL.

- [ ] **Step 2: Write `cleanup.ts`.**

```ts
import { assertRole, MANAGEMENT, type Actor } from "../customers/access";
import type { PhotoStorage } from "../jobs/storage";
import { addMonthsToDate } from "../jobs/schedule";
import type { TxRunner } from "../portal/access";
import { fromDateString, todaySA } from "../quotes/reference";
import { DEFAULT_PHOTO_RETENTION_MONTHS, WAGES_SETTINGS_ID } from "./config";
import { attendanceKey } from "./storage";
import { logAttendanceEvent } from "./store";

const BATCH = 200;
const MAX_BATCHES = 10;
const DAY_MS = 86_400_000;

/** The first day whose selfies are still kept: `months` before today in South Africa. */
export function retentionCutoffDate(now: Date, months: number): string {
  return addMonthsToDate(todaySA(now), -months);
}

/**
 * Removes selfies older than the retention time (the setting, default 2 months, counted from the day's date):
 * the file first, then `photoState = DELETED`. A storage failure leaves the rows as they are for the next run
 * and returns null. Runs at most once a day (`lastCleanupAt`). The rows and their times are never deleted.
 */
export async function runAttendanceCleanup(
  deps: { runTx: TxRunner; storage: PhotoStorage },
  actor: Actor,
  now: Date = new Date(),
): Promise<{ photosRemoved: number } | null> {
  assertRole(actor, MANAGEMENT);
  const settings = await deps.runTx(async (tx) => {
    const row = await tx.wagesSettings.findUnique({
      where: { id: WAGES_SETTINGS_ID },
      select: { photoRetentionMonths: true, lastCleanupAt: true },
    });
    if (!row) {
      await tx.wagesSettings.createMany({ data: [{ id: WAGES_SETTINGS_ID }], skipDuplicates: true });
      return { photoRetentionMonths: DEFAULT_PHOTO_RETENTION_MONTHS, lastCleanupAt: null };
    }
    return row;
  });
  if (settings.lastCleanupAt !== null && settings.lastCleanupAt.getTime() >= now.getTime() - DAY_MS) return null;

  const cutoff = fromDateString(retentionCutoffDate(now, settings.photoRetentionMonths));
  let removed = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const rows = await deps.runTx((tx) =>
      tx.attendance.findMany({
        where: { photoState: "STORED", date: { lt: cutoff } },
        orderBy: { id: "asc" },
        take: BATCH,
        select: { id: true },
      }),
    );
    if (rows.length === 0) break;
    try {
      await deps.storage.remove(rows.map((row) => attendanceKey(row.id)));
    } catch {
      return null;
    }
    await deps.runTx((tx) =>
      tx.attendance.updateMany({
        where: { id: { in: rows.map((row) => row.id) }, photoState: "STORED" },
        data: { photoState: "DELETED" },
      }),
    );
    removed += rows.length;
    if (rows.length < BATCH) break;
  }
  await deps.runTx(async (tx) => {
    await tx.wagesSettings.updateMany({ where: { id: WAGES_SETTINGS_ID }, data: { lastCleanupAt: now } });
    if (removed > 0) await logAttendanceEvent(tx, actor, "attendance.photos_removed", todaySA(now), { count: removed });
  });
  return { photosRemoved: removed };
}
```

If the batch limit is hit (`MAX_BATCHES` full batches) the run still records `lastCleanupAt`; the remaining rows wait for the next day (accepted: at most 2000 selfies a day is far above ACE's volume).

- [ ] **Step 3: Write `attendance/index.ts`** (the public surface; `verifyPinAttempt`, `attendanceKey`, `lockMember` and `logAttendanceEvent` stay internal) and add `export * from "./attendance";` to `packages/core/src/index.ts` next to `export * from "./routes";`:

```ts
export { ATTENDANCE_BUCKET, ATTENDANCE_PHOTO_MAX_BYTES } from "./config";
export * from "./labels";
export { attendanceFlags, mapLink } from "./rules";
export { supabaseAttendanceStorage } from "./storage";
export { listWorkers, setJobTitle, setWorkerPin, type WorkerRow } from "./workers";
export { CHECK_IN_REFUSALS, checkIn, readSelfie, type AttendanceDeps, type CheckInResult } from "./check-in";
export { manualSignOut, signOutAll } from "./check-out";
export { addDay, correctDay } from "./corrections";
export {
  listBoard,
  listRecentDays,
  type Board,
  type BoardWorker,
  type DaySummary,
  type RecentDay,
} from "./board";
export { runAttendanceCleanup } from "./cleanup";
export type { Location } from "./schemas";
```

Check that no name clashes with an existing export in `packages/core/src/index.ts` (`DAY_PARTS`, `PIN_PATTERN` and friends are new; if any clash, rename the attendance one with an `ATTENDANCE_` prefix and update the earlier tasks' imports).

- [ ] **Step 4: Run.** Root `npm.cmd run typecheck`, `npm.cmd run lint`; `npm.cmd test` from `packages/core`. Expected: pass. The controller runs `node scripts/test-db.mjs src/attendance/cleanup.db.test.ts`.

- [ ] **Step 5: Commit.**

```bash
git add packages/core/src/attendance/cleanup.ts packages/core/src/attendance/cleanup.db.test.ts packages/core/src/attendance/index.ts packages/core/src/index.ts
git commit -m "feat(core): selfie clean-up and the attendance exports (8a)"
```

---

### Task 8: Admin: routes, actions, notices and the Attendance page

**Files:**
- Create: `apps/admin/src/lib/attendance-notice.ts` (+ `attendance-notice.test.ts`), `apps/admin/src/app/api/attendance/check-in/route.ts`, `apps/admin/src/app/api/attendance/photo/[id]/route.ts`, `apps/admin/src/app/(staff)/attendance/{page.tsx, actions.ts, check-in-form.tsx, location-fields.tsx, shrink.ts}`
- Modify: `apps/admin/src/app/(staff)/layout.tsx`

**Interfaces:**
- Consumes: everything from `@ace/core` listed in Task 7's barrel; `findStaff`, `requireStaff` (`@/lib/auth`), `toActor` (`@/lib/actor`), `refuseOtherOrigin`, `errorJson`, `json`, `DAY_API_WORDS` (`@/lib/day-api`), `contentLengthProblem`, `readLimitedBody`, `UPLOAD_WORDS` (`@/lib/day-requests`), `Notice`, `noticeFor` (`@/components/notice`), `first` (`@/lib/search-params`), `PendingButton` (`../invoices/pending-button`), UI classes from `../jobs/ui`, `inputClass`/`buttonClass` from `@/components/auth-card`, `secondaryButtonClass`/`dangerButtonClass` from `@/components/form`.
- Produces: `attendanceNoticeCode(error: unknown): string`; `POST /api/attendance/check-in`; `GET /api/attendance/photo/[id]`; page `/attendance`.

- [ ] **Step 0: Read `node_modules/next/dist/docs/` for route handlers, server actions and `after`** as `apps/admin/AGENTS.md` says. Look at how `apps/admin/src/app/api/day/visits/[visitId]/photos/route.ts` and `apps/admin/src/lib/day-requests.ts` read multipart bodies (the check-in route follows them).

- [ ] **Step 1: Write the failing test** `attendance-notice.test.ts`: `attendanceNoticeCode(new DomainError(ATTENDANCE_MESSAGES.alreadyOut))` is `"alreadyOut"`; a `DomainError` with any other sentence is `"cannot"`; an error with `code: "P2034"` is `"busy"`; a `ForbiddenError` redirects (mock `next/navigation` `redirect` to throw, as `route-notice.test.ts` does; read it first); a plain `Error` is thrown again. Run: FAIL.

- [ ] **Step 2: Write `lib/attendance-notice.ts`.**

```ts
import "server-only";
import { ATTENDANCE_MESSAGES, DomainError, ForbiddenError } from "@ace/core";
import { redirect } from "next/navigation";
import { isBusyError } from "@/lib/route-notice";

/**
 * The fixed notice code for an error caught around an attendance action: the name of the matching sentence
 * in `ATTENDANCE_MESSAGES` ("alreadyOut"), "busy" when the database gave up or clashed, "cannot" for any
 * other refusal. A refused role goes to /forbidden; anything unexpected is thrown again.
 */
export function attendanceNoticeCode(error: unknown): string {
  if (error instanceof ForbiddenError) redirect("/forbidden");
  if (isBusyError(error)) return "busy";
  if (error instanceof DomainError) {
    const match = Object.entries(ATTENDANCE_MESSAGES).find(([, message]) => message === error.message);
    return match ? match[0] : "cannot";
  }
  throw error;
}

/** Every refusal the attendance pages can show, by code. */
export const ATTENDANCE_ERROR_NOTICES: Record<string, { text: string; ok: boolean }> = {
  ...Object.fromEntries(Object.entries(ATTENDANCE_MESSAGES).map(([code, text]) => [code, { text, ok: false }])),
  busy: { text: "That took too long or clashed with another change. Try again in a moment.", ok: false },
  cannot: { text: "That could not be done. Refresh the page and try again.", ok: false },
};
```

Run the test: PASS (drop the `"server-only"` import from the test's reach with the same mock the other lib tests use, or place the pure table in a file without it).

- [ ] **Step 3: Write the check in route** `api/attendance/check-in/route.ts`:

```ts
import { checkIn, CHECK_IN_REFUSALS, DomainError, ForbiddenError, inTx, MANAGEMENT, supabaseAttendanceStorage } from "@ace/core";
import { toActor } from "@/lib/actor";
import { findStaff } from "@/lib/auth";
import { DAY_API_WORDS, errorJson, json, refuseOtherOrigin } from "@/lib/day-api";
import { contentLengthProblem, readLimitedBody, UPLOAD_WORDS } from "@/lib/day-requests";

// Checks a worker in: a multipart form with memberId, pin, teamId, lat, lng, accuracy (the last three optional)
// and the selfie file `photo`. Owner and manager only; who is asking is worked out on every request.

const MAX_BYTES = 800_000;

const numberOrNull = (value: FormDataEntryValue | null): number | null => {
  if (typeof value !== "string" || value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const text = (value: FormDataEntryValue | null): string => (typeof value === "string" ? value : "");

export async function POST(request: Request) {
  const refused = refuseOtherOrigin(request);
  if (refused) return refused;
  const staff = await findStaff();
  if (!staff || !MANAGEMENT.includes(staff.role)) return errorJson(DAY_API_WORDS.signedOut, 401);

  const size = contentLengthProblem(request.headers.get("content-length"), MAX_BYTES);
  if (size === "too large") return errorJson(UPLOAD_WORDS.unreadable, 413);
  if (size === "invalid") return errorJson(UPLOAD_WORDS.unreadable, 400);
  const body = await readLimitedBody(request.body, MAX_BYTES);
  if (!body) return errorJson(UPLOAD_WORDS.unreadable, 413);
  let form: FormData;
  try {
    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("multipart/form-data")) throw new Error("Not a form.");
    form = await new Response(body, { headers: { "content-type": type } }).formData();
  } catch {
    return errorJson(UPLOAD_WORDS.unreadable, 400);
  }
  const photo = form.get("photo");
  if (!(photo instanceof File)) return errorJson(UPLOAD_WORDS.unreadable, 400);

  const lat = numberOrNull(form.get("lat"));
  const lng = numberOrNull(form.get("lng"));
  const accuracy = numberOrNull(form.get("accuracy"));
  const location = lat !== null && lng !== null ? { lat, lng, accuracyMeters: accuracy } : null;

  try {
    const result = await checkIn(
      { runTx: inTx, storage: supabaseAttendanceStorage() },
      await toActor(staff),
      {
        memberId: text(form.get("memberId")),
        pin: text(form.get("pin")),
        teamId: text(form.get("teamId")),
        location,
        photo: new Uint8Array(await photo.arrayBuffer()),
      },
    );
    return result.ok ? json({ ok: true }) : json({ ok: false, message: CHECK_IN_REFUSALS[result.reason] });
  } catch (error) {
    if (error instanceof ForbiddenError) return errorJson(DAY_API_WORDS.signedOut, 403);
    if (error instanceof DomainError) return errorJson(error.message, 400);
    console.error("A check in could not be saved.");
    return errorJson(DAY_API_WORDS.failed, 500);
  }
}
```

(Check the real names and return values of `contentLengthProblem` and `readLimitedBody` in `lib/day-requests.ts` and adjust the three lines that use them to match; the structure above mirrors the job photo route.)

- [ ] **Step 4: Write the photo route** `api/attendance/photo/[id]/route.ts`:

```ts
import { getDb, MANAGEMENT, readSelfie, supabaseAttendanceStorage } from "@ace/core";
import { z } from "zod";
import { toActor } from "@/lib/actor";
import { findStaff } from "@/lib/auth";

type Params = { params: Promise<{ id: string }> };

const HEADERS = {
  "Content-Type": "image/jpeg",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Disposition": "inline",
} as const;

/** A check-in selfie, for the owner and the manager only. 404 for anything that cannot be shown. */
export async function GET(_request: Request, { params }: Params) {
  const staff = await findStaff();
  if (!staff || !MANAGEMENT.includes(staff.role)) return new Response(null, { status: 401 });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return new Response(null, { status: 404 });
  try {
    const bytes = await readSelfie(getDb(), supabaseAttendanceStorage(), await toActor(staff), id);
    if (bytes === null) return new Response(null, { status: 404 });
    return new Response(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, { headers: HEADERS });
  } catch {
    console.error("A check-in selfie could not be read.");
    return new Response(null, { status: 503 });
  }
}
```

- [ ] **Step 5: Write the client helpers.**

`attendance/shrink.ts` (browser only):

```ts
/** Shrinks a photo from the camera to at most 800 pixels on the long side, as a JPEG of about 100 KB. */
export async function shrinkSelfie(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas.");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.7));
  if (!blob) throw new Error("No picture.");
  return blob;
}
```

`attendance/location-fields.tsx` (a client component that asks the phone for its position once and fills three hidden inputs; the form submits whatever is there):

```tsx
"use client";

import { useEffect, useRef } from "react";

/** Hidden `lat`, `lng` and `accuracy` fields, filled from the phone's location when it can be read. */
export function LocationFields() {
  const lat = useRef<HTMLInputElement>(null);
  const lng = useRef<HTMLInputElement>(null);
  const accuracy = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (lat.current) lat.current.value = String(position.coords.latitude);
        if (lng.current) lng.current.value = String(position.coords.longitude);
        if (accuracy.current) accuracy.current.value = String(Math.round(position.coords.accuracy));
      },
      () => undefined,
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  }, []);
  return (
    <>
      <input ref={lat} type="hidden" name="lat" defaultValue="" />
      <input ref={lng} type="hidden" name="lng" defaultValue="" />
      <input ref={accuracy} type="hidden" name="accuracy" defaultValue="" />
    </>
  );
}
```

`attendance/check-in-form.tsx` (client component): props `{ memberId: string; workerName: string; teams: { id: string; name: string }[]; defaultTeamId: string }`. State: `busy`, `message`. Fields: a password input `name="pin"` (`inputMode="numeric"`, `autoComplete="off"`, `maxLength={6}`, `required`), a `<select>` of teams defaulting to `defaultTeamId` labelled "Team today", a file input `accept="image/*"` with `capture="user"` and `required` labelled "Selfie". On submit (prevent default): read the position with a promise wrapper around `navigator.geolocation.getCurrentPosition` (10 s timeout, resolve null on any error); `shrinkSelfie(file)`; build `FormData` (`memberId`, `pin`, `teamId`, `lat`, `lng`, `accuracy` when known, `photo` as `new File([blob], "selfie.jpg", { type: "image/jpeg" })`); `fetch("/api/attendance/check-in", { method: "POST", body })`; read `response.json()` inside try/catch (a non-JSON answer means "You are signed out. Refresh the page and sign in again."); show `data.message ?? data.error` on failure; on `data.ok` call `router.replace("/attendance?notice=checkedIn")` then `router.refresh()`. Clear the PIN field after any failure. Never log the PIN. Use `PendingButton`-like disabled state while busy. All copy without em dashes.

- [ ] **Step 6: Write the server actions** `attendance/actions.ts` (`"use server"`), following `routes/moves/actions.ts` (read it): `redirect()` only outside `try/catch`; fixed notice codes only.

```ts
"use server";

import { addDay, correctDay, inTx, manualSignOut, MANAGEMENT, signOutAll, type Location } from "@ace/core";
import { redirect } from "next/navigation";
import { toActor } from "@/lib/actor";
import { attendanceNoticeCode } from "@/lib/attendance-notice";
import { requireStaff } from "@/lib/auth";

const PAGE = "/attendance";
const SA_OFFSET = "+02:00";

const text = (formData: FormData, name: string): string => {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** The phone's position from the hidden fields, or null when it was not readable. */
function locationOf(formData: FormData): Location | null {
  const lat = Number(text(formData, "lat"));
  const lng = Number(text(formData, "lng"));
  if (text(formData, "lat") === "" || text(formData, "lng") === "" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const accuracy = Number(text(formData, "accuracy"));
  return { lat, lng, accuracyMeters: text(formData, "accuracy") !== "" && Number.isFinite(accuracy) ? accuracy : null };
}

/** "HH:MM" on the given South African day as a Date, or null when blank or not a time. South Africa has no summer time. */
function timeOn(day: string, hhmm: string): Date | null {
  if (!/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const at = new Date(`${day}T${hhmm}:00${SA_OFFSET}`);
  return Number.isNaN(at.getTime()) ? null : at;
}

async function run(success: string, step: (actor: Awaited<ReturnType<typeof toActor>>, tx: Parameters<Parameters<typeof inTx>[0]>[0]) => Promise<string | void>): Promise<never> {
  const actor = await toActor(await requireStaff(MANAGEMENT));
  let code = success;
  try {
    const extra = await inTx((tx) => step(actor, tx));
    if (typeof extra === "string") code = extra;
  } catch (error) {
    code = attendanceNoticeCode(error);
  }
  redirect(`${PAGE}?notice=${code}`);
}

export async function signOutAllAction(formData: FormData): Promise<void> {
  const location = locationOf(formData);
  await run("signedOutAll", async (actor, tx) => {
    const { count } = await signOutAll(tx, actor, location);
    return `signedOutAll&n=${Math.min(count, 999)}`;
  });
}

export async function signOutEarlyAction(formData: FormData): Promise<void> {
  const day = text(formData, "day");
  await run("signedOutEarly", (actor, tx) =>
    manualSignOut(tx, actor, {
      attendanceId: text(formData, "attendanceId"),
      at: /^\d{4}-\d{2}-\d{2}$/.test(day) ? timeOn(day, text(formData, "time")) : null,
      place: text(formData, "place"),
      reason: text(formData, "reason"),
      location: locationOf(formData),
    }),
  );
}

export async function correctDayAction(formData: FormData): Promise<void> {
  const part = text(formData, "dayPart");
  const day = text(formData, "day");
  await run("corrected", (actor, tx) =>
    correctDay(tx, actor, {
      attendanceId: text(formData, "attendanceId"),
      dayPart: part === "FULL" || part === "HALF" ? part : null,
      checkOutAt: /^\d{4}-\d{2}-\d{2}$/.test(day) ? timeOn(day, text(formData, "time")) : null,
      note: text(formData, "note"),
    }),
  );
}

export async function addDayAction(formData: FormData): Promise<void> {
  const part = text(formData, "dayPart");
  await run("dayAdded", async (actor, tx) => {
    await addDay(tx, actor, {
      memberId: text(formData, "memberId"),
      date: text(formData, "date"),
      teamId: text(formData, "teamId"),
      dayPart: part === "HALF" ? "HALF" : "FULL",
      note: text(formData, "note"),
    });
  });
}
```

In `correctDayAction` the form posts `dayPart` equal to the current value when only the time is changing; core ignores an unchanged part. (`correctDay` throws `nothingToChange` when neither differs.)

- [ ] **Step 7: Write the page** `attendance/page.tsx`: a server component, `requireStaff(MANAGEMENT)`, `toActor`, `const sp = await searchParams`, `const board = await listBoard(getDb(), actor)`, `const recent = await listRecentDays(getDb(), actor)`. Layout (mobile first, `max-w-3xl`):
  1. `<h1>` "Attendance", today's date (`board.date`) and `<Notice>` built from `noticeFor(first(sp.notice), NOTICES)`, where `NOTICES` = `ATTENDANCE_ERROR_NOTICES` plus ok notices `checkedIn` ("Checked in."), `signedOutEarly` ("Signed out."), `corrected` ("The correction is saved."), `dayAdded` ("The day is added."), and `signedOutAll` built from `n` like the moves page does (digits only: `count(sp.n)`; "Signed out 3 workers." / "Nobody was checked in." when 0).
  2. A `Section` "Today" with one card per `board.workers`: name, usual team (and, when the day's team differs, "Today: <team>"), a status word (Not in / In since 07:02 / Out at 13:30), the flags as small chips with `ATTENDANCE_FLAG_WORDS`, a selfie thumbnail when `today.hasPhoto` (`<img src={`/api/attendance/photo/${id}`} width={56} height={56} alt="Selfie at check in" className="h-14 w-14 rounded-lg object-cover" />`; add `{/* eslint-disable-next-line @next/next/no-img-element */}` if lint asks, with the reason "private route, no image optimisation"), map links "Check in place" / "Sign out place" opening `checkInMap` / `checkOutMap` in a new tab (`rel="noopener noreferrer"`). Not in: when `!worker.hasPin` show "No PIN yet. Ask the owner." and no button; when `worker.locked` show "Locked for a few minutes."; else a link "Check in" to `/attendance?worker=<id>` and, when `sp.worker` equals this member, the `<CheckInForm>` below the card. In and not out: a `<details>` "Sign out early" with the form (`signOutEarlyAction`): hidden `attendanceId`, hidden `day` = `board.date`, `<LocationFields />`, a `type="time"` input named `time` (optional, "Time (leave empty for now)"), required `place` and `reason` text inputs (`maxLength` 200 and 500).
  3. When anyone is in and not out: a form (`signOutAllAction`) with `<LocationFields />` and a big button "Sign out everyone" ("Use this once you have dropped everyone off.").
  4. A `Section` "Earlier days" listing `recent` (date, name, team, in and out times, day part, flags, selfie thumbnail, places) each with a `<details>` "Correct this day" containing `correctDayAction` (hidden `attendanceId`, hidden `day` = the row's date, a select `dayPart` defaulting to the row's part, a `type="time"` `time` input for a missing or changed check out, required `note`).
  5. A `<details>` "Add a day nobody checked in": `addDayAction` (select worker from `board.workers`, `type="date"` `date` with `max={board.date}`, select team from `board.teams`, select `dayPart`, required `note`).
  Times are formatted in South African time with a helper at the top of the file: `new Intl.DateTimeFormat("en-ZA", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Johannesburg" })`. Dates through `formatFullDay` from `../jobs/ui`. All copy plain, no em dashes. Buttons use `PendingButton` where it fits.

- [ ] **Step 8: Nav and clean-up in `(staff)/layout.tsx`.** Add, inside the existing `MANAGEMENT` links, `<Link href="/attendance" ...>Attendance</Link>` (same classes as its neighbours), and for the owner only `{staff.role === "OWNER" ? <Link href="/wages/workers" ...>Wages</Link> : null}`. In `cleanUpLater`, inside the same `after(async () => { ... })`, add a second guarded call:

```ts
      try {
        await runAttendanceCleanup({ runTx: inTx, storage: supabaseAttendanceStorage() }, actor);
      } catch {
        console.error("The daily attendance selfie clean-up could not run.");
      }
```

with `runAttendanceCleanup` and `supabaseAttendanceStorage` added to the `@ace/core` import.

- [ ] **Step 9: Run.** Root `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`; `npm.cmd test -w @ace/admin`. Expected: clean and passing. Do NOT run `next build` (a dev server may be running). The real-browser check is done by the controller after Task 9.

- [ ] **Step 10: Commit.**

```bash
git add apps/admin/src/lib/attendance-notice.ts apps/admin/src/lib/attendance-notice.test.ts apps/admin/src/app/api/attendance apps/admin/src/app/\(staff\)/attendance apps/admin/src/app/\(staff\)/layout.tsx
git commit -m "feat(admin): Attendance page, check in route and selfie route (8a)"
```

---

### Task 9: Admin: the Workers page (owner), documentation and go-live notes

**Files:**
- Create: `apps/admin/src/app/(staff)/wages/workers/page.tsx`, `apps/admin/src/app/(staff)/wages/workers/actions.ts`
- Modify: `docs/ARCHITECTURE.md`

**Interfaces:**
- Consumes: `listWorkers`, `setWorkerPin`, `setJobTitle` from `@ace/core`; `attendanceNoticeCode`, `ATTENDANCE_ERROR_NOTICES`.

- [ ] **Step 1: Write the actions** `wages/workers/actions.ts` (`"use server"`, owner only via `requireStaff(["OWNER"])`, same `run`-style helper as Task 8 with `PAGE = "/wages/workers"`): `setPinAction(formData)` reads `memberId` and `pin` and calls `setWorkerPin(tx, actor, memberId, pin)` and redirects with `?notice=pinSet`; `setJobTitleAction(formData)` calls `setJobTitle` and redirects with `?notice=titleSaved`. The PIN is read from the form and passed straight on: it is never logged, never put in the address bar and never echoed in a notice.

- [ ] **Step 2: Write the page** `wages/workers/page.tsx`: `requireStaff(["OWNER"])`, `listWorkers(getDb(), actor)`, a notice block (`ATTENDANCE_ERROR_NOTICES` plus ok notices `pinSet` "The PIN is saved." and `titleSaved` "The job title is saved."), and one card per worker: name, usual team, job title, "PIN set" / "No PIN yet" / "Locked for a few minutes". Forms: "Set a new PIN" (password input `name="pin"`, `inputMode="numeric"`, `autoComplete="new-password"`, `maxLength={6}`, hint "4 to 6 digits. Tell the worker their PIN yourself; it cannot be read back."), "Job title" (text, `maxLength` 60, default the current title). A short line: "Day rates and pay arrive with the wages sheet." (no em dash). A link back to `/attendance`.

- [ ] **Step 3: Write the documentation.** Add a "Module 8a: Attendance" section to `docs/ARCHITECTURE.md` in the style of the "Module 7c" section: what it does (PIN, selfie and location check in by the manager; day's team; sign out all; early sign out; corrections and added days; selfies deleted after 2 months by the row's date; the Workers page), the tables and the migration `20261215120000_attendance`, who sees what, the audit actions (`attendance.pin_set`, `attendance.job_title_set`, `attendance.checked_in`, `attendance.signed_out_all`, `attendance.signed_out_early`, `attendance.corrected`, `attendance.day_added`, `attendance.photos_removed`), the PIN rules (4 to 6 digits, scrypt, five tries then 10 minutes), the known limits (an orphan selfie file left by a crash between the file and the row is not cleaned; the cleanup handles at most 2000 selfies a day; location is a record not a proof; an open day from an earlier date is fixed with a correction; no check in without a camera), and the go-live list (apply `20261215120000_attendance` and the earlier waiting migrations to LIVE before deploy; create the private `attendance-photos` bucket with `npm run storage:setup -w @ace/core`; enter every worker's PIN and job title; tell the workers in writing what is recorded and for how long; test a check in on a real phone over https for camera and location permission).

- [ ] **Step 4: Run.** Root `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd run format:check`; `npm.cmd test` for every workspace. Expected: clean and passing.

- [ ] **Step 5: Commit.**

```bash
git add apps/admin/src/app/\(staff\)/wages docs/ARCHITECTURE.md
git commit -m "feat(admin): Workers page for PINs and job titles, and 8a documentation"
```

---

## Controller checks after Task 9 (not tasks for an implementer)

1. Show the owner the migration SQL; with the owner's yes apply `20261215120000_attendance` to the DEV database only, then run `node scripts/test-db.mjs` for `src/attendance/*.db.test.ts` and then the full suite from `packages/core` (expect only the two old audit-row failures).
2. With the owner's yes, create the DEV `attendance-photos` bucket (`npm run storage:setup -w @ace/core`), then check it is private.
3. Whole-branch checks: root `typecheck`, `lint`, `format:check`; all unit tests; `npm run build` (no dev server running).
4. Real-browser check at phone size on the DEV server with made-up workers ("ZZ E2E ...", PIN of the controller's choosing shown only in the test, never a real one): set a PIN on the Workers page; check a worker in (selfie via a generated image file set on the file input with a `DataTransfer` and a `change` event, location faked with a stubbed `navigator.geolocation` in the page); wrong PIN message and the lock after five; check in a second worker on another team (the rotating case); "Sign out everyone"; an early sign out with time, place and reason; a correction and an added day; flags shown; selfie thumbnail loads from the private route and is `no-store`; manager cannot open `/wages/workers`; crew gets nothing. The owner signs in themselves. Clean up all made-up rows afterwards (workers cannot be deleted: archive them; delete attendance rows through a throwaway script with the owner's yes) and remove the test files from the bucket.
5. Real camera and location on a real phone over https are a go-live step for the owner.
