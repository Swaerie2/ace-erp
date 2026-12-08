# Module 6b: Proof of Service in the Client Portal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Signed-in portal clients and managing agencies see every finished job report of their properties (photos, sign-offs, PDF) and the next planned visit date.

**Architecture:** A new scope-based core module (`portal/proof.ts`, with a pure grouping file `portal/proof-view.ts`) reads finished visits through the portal login, reusing the private report link's report reader, which moves to a shared file (`portal/report-read.ts`). The next visit date comes from one narrow `SECURITY DEFINER` SQL function, because the portal login may read only COMPLETED visits. The portal app gets `/proof`, `/proof/property/[propertyId]`, `/proof/[visitId]` (with `pdf` and `photo/[photoId]`), and a home page link.

**Tech Stack:** npm workspaces; Next.js 16 (read `node_modules/next/dist/docs` before using an API you are unsure of); React 19; TypeScript strict; Prisma 7 with `@prisma/adapter-pg`; Supabase Postgres; vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-proof-of-service-6b-design.md` (parent: `docs/superpowers/specs/2026-12-04-jobs-scheduling-design.md`).

## Global Constraints

- Only COMPLETED visits are ever shown. Missed, skipped, cancelled, planned and in-progress visits are never listed or opened.
- Scope is the live `PortalScope.customerIds` (own customers plus complexes they manage now). Every portal query carries the scope in its own WHERE clause (the Module 4 rule), plus `customer: { archivedAt: null, anonymisedAt: null }`.
- Anything outside the scope, unknown, malformed or not completed gives the same "not found" (page `notFound()`, route 404).
- Every Prisma call on the portal store names its columns with `select` (the `ace_portal` login has column rights only).
- Next visit: the earliest PLANNED or IN_PROGRESS visit with `today <= date < today + 28` (today is the South African date, `todaySA()`). Never the team, time, work or status. Archived properties never have one.
- Functions without a scope or access check (the shared report reader) are never exported from a barrel.
- Logs carry fixed words only: never an id, token, email, name or error text.
- UI and copy: plain words, no em dashes.
- Made-up data only in tests ("ZZ E2E ..." names, `@example.com` emails).
- The migration is NOT applied by an implementer. The controller shows it to the owner and applies it only after the owner says yes.
- Windows: run npm through Git Bash or as `npm.cmd`. Stage files by explicit path; ignore unrelated "M" files that are line-ending noise.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## File Structure

- Create `packages/core/prisma/migrations/20261208120000_portal_next_visits/migration.sql`: the next-visit function and its rights.
- Modify `packages/core/src/quotes/portal-role.db.test.ts`: the frozen grants list gains the function.
- Create `packages/core/src/portal/report-read.ts`: the report reader, view builder and photo check shared by the link page and proof pages (no scope, not exported from any barrel).
- Modify `packages/core/src/portal/report-link.ts`: uses `report-read.ts`.
- Create `packages/core/src/portal/proof-view.ts` and `proof-view.test.ts`: pure grouping and the long day label.
- Create `packages/core/src/portal/proof.ts` and `proof.db.test.ts`: the scope-based reads.
- Modify `packages/core/src/portal/index.ts`: exports.
- Modify `apps/portal/src/lib/report-media.ts`: a scope-checked photo fetch beside the link one.
- Create `apps/portal/src/app/proof/[visitId]/page.tsx`, `.../pdf/route.ts`, `.../photo/[photoId]/route.ts`.
- Create `apps/portal/src/app/proof/page.tsx`, `apps/portal/src/app/proof/proof-groups.tsx`, `apps/portal/src/app/proof/property/[propertyId]/page.tsx`.
- Modify `apps/portal/src/app/page.tsx` (home link) and `apps/portal/next.config.ts` (headers).
- Modify `docs/ARCHITECTURE.md` and the 6b spec status line.

## Rulings made while planning (tell the owner)

- **Paging.** "All jobs, ever" can mean thousands of rows for an agency. `/proof` therefore shows each property's **5 newest** finished jobs and, when there are more, a "See all N jobs" link to `/proof/property/[propertyId]`, which lists that property's jobs 50 to a page with "Show more".
- **Headers.** `/proof` pages use the private-link headers (`no-store`, `noindex`, `Referrer-Policy: no-referrer`), as the spec asks.
- **Day labels.** The next visit reads "Next visit: Tuesday 15 December" (always within 28 days, so no year). Job rows use the portal's usual date ("15 Dec 2026").

---

### Task 1: The next-visit database function and the frozen grants

**Files:**
- Create: `packages/core/prisma/migrations/20261208120000_portal_next_visits/migration.sql`
- Modify: `packages/core/src/quotes/portal-role.db.test.ts` (the comment above `EXPECTED_PORTAL_GRANTS` and the list itself)

**Interfaces:**
- Produces: SQL function `public.portal_next_visits(property_ids uuid[], from_date date) RETURNS TABLE (property_id uuid, next_date date)`, executable by `ace_portal` only. Task 4 calls it with `store.$queryRaw`.

- [ ] **Step 1: Write the migration**

Create `packages/core/prisma/migrations/20261208120000_portal_next_visits/migration.sql`:

```sql
-- Module 6b: the next planned visit for the portal's proof-of-service list.
--
-- The portal login may read only COMPLETED visits (the visits policy of 20261205120000_jobs), and that stays:
-- opening the policy would also open the work lists of planned visits through the child-table policies.
-- This function gives the portal, for the properties it asks about, the earliest planned or started visit
-- date within 28 days of from_date, and nothing else: no visit id, team, time, work or status.
-- The caller narrows property_ids to the signed-in person's scope first. At most 500 ids are looked at.
CREATE FUNCTION "portal_next_visits"("property_ids" uuid[], "from_date" date)
RETURNS TABLE ("property_id" uuid, "next_date" date)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT v."propertyId", min(v."date")
    FROM public."visits" v
   WHERE v."propertyId" = ANY ("property_ids"[1:500])
     AND v."status" IN ('PLANNED', 'IN_PROGRESS')
     AND v."date" >= "from_date"
     AND v."date" < "from_date" + 28
   GROUP BY v."propertyId"
$$;

-- New functions are executable by PUBLIC by default, and Supabase also grants them to its API roles.
REVOKE ALL ON FUNCTION "portal_next_visits"(uuid[], date) FROM PUBLIC;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION "portal_next_visits"(uuid[], date) FROM %I', r);
    END IF;
  END LOOP;
END $$;

GRANT EXECUTE ON FUNCTION "portal_next_visits"(uuid[], date) TO "ace_portal";
```

- [ ] **Step 2: Update the frozen grants list**

In `packages/core/src/quotes/portal-role.db.test.ts`:

1. Change the comment above `EXPECTED_PORTAL_GRANTS` so the migration list ends `..., 20261128120000_invoices_portal, 20261205120000_jobs and 20261208120000_portal_next_visits: exactly what they`.
2. Add this entry as the **first** item of `EXPECTED_PORTAL_GRANTS` (default JavaScript sort puts `"function ..."` before `"public..."`):

```ts
  "function public.portal_next_visits:EXECUTE",
```

The existing `grantsOfPortal` query already lists function rights (its last `union all`), so nothing else changes.

- [ ] **Step 3: Do NOT apply the migration**

Stop here. Report DONE with the migration text in your report. The controller shows the migration to the owner, and only after the owner says yes runs:

```bash
npm.cmd run db:deploy -w @ace/core
npm.cmd run test:db -w @ace/core -- src/quotes/portal-role.db.test.ts
```

Expected after applying: the portal-role tests PASS (the grants list matches).

- [ ] **Step 4: Commit**

```bash
git add packages/core/prisma/migrations/20261208120000_portal_next_visits/migration.sql packages/core/src/quotes/portal-role.db.test.ts
git commit -m "Portal next-visit lookup: migration and frozen grants

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Share the portal report reader

Move the report reader out of `report-link.ts` so the proof pages build exactly the same document. Behaviour of the link page must not change.

**Files:**
- Create: `packages/core/src/portal/report-read.ts`
- Modify: `packages/core/src/portal/report-link.ts`
- Test: `packages/core/src/portal/report-link.db.test.ts` (existing, unchanged; must still pass)

**Interfaces:**
- Produces (internal to `packages/core/src/portal`, NOT exported from `index.ts`):
  - `isUuid(value: string): boolean`
  - `type PortalReportView = { doc: JobReportDocument; pdfName: string; photoSizes: Map<string, number> }`
  - `readPortalReportRows(store: PortalStore, visit: Prisma.VisitWhereInput): Promise<JobReportRows | null>`
  - `buildPortalReportView(rows: JobReportRows): PortalReportView`
  - `portalPhotoAllowed(store: PortalStore, visit: Prisma.VisitWhereInput & { id: string }, photoId: string): Promise<boolean>`
- `report-link.ts` keeps exporting `ReportLinkView` (now `= PortalReportView`), `getReportViaLink`, `checkReportPhotoViaLink`, `recordReportLinkView` with the same signatures.

- [ ] **Step 1: Run the existing link tests to get a baseline**

Run: `npm.cmd run test:db -w @ace/core -- src/portal/report-link.db.test.ts`
Expected: PASS (note the count).

- [ ] **Step 2: Create `report-read.ts`**

```ts
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client";
import {
  buildJobReport,
  reportPhotoSizes,
  type JobReportDocument,
  type JobReportRows,
} from "../jobs/report";
import { toDateString } from "../quotes/reference";
import { JOB_REPORT_PDF_NAME } from "./email/templates";
import type { PortalStore } from "./store";

/**
 * The job report as the portal shows it, shared by the private link page (report-link.ts, the token is the
 * authority) and the signed-in proof pages (proof.ts, the scope is the authority). These helpers check
 * NOTHING themselves: the caller passes a visit filter that already holds its check. Never exported from a
 * barrel for that reason. Every column is named (the portal login has column rights only).
 */

export const isUuid = (value: string) => z.uuid().safeParse(value).success;

export type PortalReportView = {
  /** The same document as the emailed report, built by the same builder, except `unitCount` (null). */
  doc: JobReportDocument;
  pdfName: string;
  /** The small file's size of each photo in the report. */
  photoSizes: Map<string, number>;
};

/**
 * The report rows of the one visit matching `visit`, read with granted columns only. Units: only the ones
 * this job used (its photos and unit notes), of the visit's own property. The portal login cannot see which
 * units are archived, so the unit count is left out of the portal report (see buildPortalReportView).
 */
export async function readPortalReportRows(
  store: PortalStore,
  visit: Prisma.VisitWhereInput,
): Promise<JobReportRows | null> {
  // MOVE the body of the old readPortalReportRows from report-link.ts here unchanged, except that
  // `where: showableVisit(visitId)` becomes `where: visit`.
}

/** The report document as the portal shows it: `unitCount` is null (the page leaves the count out). */
export function buildPortalReportView(rows: JobReportRows): PortalReportView {
  const doc: JobReportDocument = { ...buildJobReport(rows), unitCount: null };
  return {
    doc,
    pdfName: JOB_REPORT_PDF_NAME(toDateString(rows.date)),
    photoSizes: reportPhotoSizes(rows, doc),
  };
}

/**
 * Whether the photo may be served for the visit matching `visit`: true only for a stored before or after
 * photo of that visit whose photos have not been removed. Anything else (a malformed id included) is false.
 */
export async function portalPhotoAllowed(
  store: PortalStore,
  visit: Prisma.VisitWhereInput & { id: string },
  photoId: string,
): Promise<boolean> {
  if (!isUuid(photoId)) return false;
  const photo = await store.visitPhoto.findFirst({
    where: {
      id: photoId.toLowerCase(),
      visitId: visit.id,
      state: "STORED",
      phase: { in: ["BEFORE", "AFTER"] },
      visit: { ...visit, mediaRemovedAt: null },
    },
    select: { id: true },
  });
  return photo !== null;
}
```

The "MOVE" comment is the only non-literal part: cut the whole body of `readPortalReportRows` (the `store.visit.findFirst` with its full `select`, the `used` units list, the `store.propertyUnit.findMany`, and the `return { ...visit, units }`) from `report-link.ts` and paste it here, renaming the local variable from `visit` to `row` so it does not shadow the parameter. Then delete that comment.

- [ ] **Step 3: Rewrite the matching parts of `report-link.ts`**

Remove from `report-link.ts`: the `z` import, the `buildJobReport`/`reportPhotoSizes`/`JobReportDocument`/`JobReportRows` imports, `toDateString`, `JOB_REPORT_PDF_NAME`, the local `isUuid`, the old `readPortalReportRows`, and the old `ReportLinkView` type. Keep `showableVisit`, `findLiveLink` and `recordReportLinkView` as they are. Add:

```ts
import {
  buildPortalReportView,
  isUuid,
  portalPhotoAllowed,
  readPortalReportRows,
  type PortalReportView,
} from "./report-read";

export type ReportLinkView = PortalReportView;
```

Replace the bodies of the two functions:

```ts
export async function getReportViaLink(
  store: PortalStore,
  token: string,
  now: Date = new Date(),
): Promise<ReportLinkView | null> {
  const link = await findLiveLink(store, token, now);
  if (!link) return null;
  const rows = await readPortalReportRows(store, showableVisit(link.visitId));
  return rows ? buildPortalReportView(rows) : null;
}

export async function checkReportPhotoViaLink(
  store: PortalStore,
  token: string,
  photoId: string,
  now: Date = new Date(),
): Promise<boolean> {
  if (!isUuid(photoId)) return false;
  const link = await findLiveLink(store, token, now);
  if (!link) return false;
  return portalPhotoAllowed(store, showableVisit(link.visitId), photoId);
}
```

Keep the existing doc comments above both functions.

- [ ] **Step 4: Typecheck and run the link tests**

Run: `npm.cmd run typecheck -w @ace/core`
Expected: no errors.
Run: `npm.cmd run test:db -w @ace/core -- src/portal/report-link.db.test.ts`
Expected: PASS, same count as Step 1.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/portal/report-read.ts packages/core/src/portal/report-link.ts
git commit -m "Share the portal job report reader between the link and signed-in pages

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Pure grouping and the long day label

**Files:**
- Create: `packages/core/src/portal/proof-view.ts`
- Test: `packages/core/src/portal/proof-view.test.ts`

**Interfaces:**
- Produces:
  - `PROOF_JOBS_PER_PROPERTY = 5`, `PROOF_JOBS_PER_PAGE = 50`
  - `type ProofJob = { visitId: string; date: string; someNotDone: boolean }` (`date` is `YYYY-MM-DD`)
  - `type ProofProperty = { propertyId: string; label: string; archived: boolean; nextVisit: string | null; jobs: ProofJob[]; jobCount: number }`
  - `type ProofCustomerGroup = { customerId: string; customerName: string; managed: boolean; properties: ProofProperty[] }`
  - `type PortalProof = { groups: ProofCustomerGroup[] }`
  - `type ProofPropertyRow = { id: string; label: string; archivedAt: Date | null; customerId: string; customerName: string; jobCount: number; jobs: ProofJobRow[] }`
  - `type ProofJobRow = { id: string; date: Date; items: { done: boolean | null }[] }`
  - `toProofJob(row: ProofJobRow): ProofJob`
  - `groupPortalProof(input: { ownCustomerIds: readonly string[]; properties: ProofPropertyRow[]; nextVisits: ReadonlyMap<string, string> }): PortalProof`
  - `proofDayLabel(date: string): string` ("Tuesday 15 December")

- [ ] **Step 1: Write the failing tests**

Create `packages/core/src/portal/proof-view.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { groupPortalProof, proofDayLabel, toProofJob, type ProofPropertyRow } from "./proof-view";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

const row = (over: Partial<ProofPropertyRow> = {}): ProofPropertyRow => ({
  id: "p1",
  label: "Main",
  archivedAt: null,
  customerId: "c1",
  customerName: "ZZ E2E Alpha",
  jobCount: 1,
  jobs: [{ id: "v1", date: d("2026-12-01"), items: [{ done: true }] }],
  ...over,
});

describe("toProofJob", () => {
  it("flags some work not done only when an item is false", () => {
    expect(toProofJob({ id: "v", date: d("2026-12-01"), items: [{ done: true }, { done: false }] })).toEqual({
      visitId: "v",
      date: "2026-12-01",
      someNotDone: true,
    });
    expect(toProofJob({ id: "v", date: d("2026-12-01"), items: [{ done: true }, { done: null }] }).someNotDone).toBe(false);
    expect(toProofJob({ id: "v", date: d("2026-12-01"), items: [] }).someNotDone).toBe(false);
  });
});

describe("groupPortalProof", () => {
  it("puts own customers first, then complexes, each by name", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c-own-b", "c-own-a"],
      properties: [
        row({ id: "p1", customerId: "c-cx", customerName: "ZZ E2E Aardvark Complex" }),
        row({ id: "p2", customerId: "c-own-b", customerName: "ZZ E2E Zulu" }),
        row({ id: "p3", customerId: "c-own-a", customerName: "ZZ E2E Bravo" }),
      ],
      nextVisits: new Map(),
    });
    expect(proof.groups.map((g) => [g.customerName, g.managed])).toEqual([
      ["ZZ E2E Bravo", false],
      ["ZZ E2E Zulu", false],
      ["ZZ E2E Aardvark Complex", true],
    ]);
  });

  it("sorts properties by label in natural order", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c1"],
      properties: [row({ id: "a", label: "Unit 10" }), row({ id: "b", label: "Unit 2" })],
      nextVisits: new Map(),
    });
    expect(proof.groups[0]?.properties.map((p) => p.label)).toEqual(["Unit 2", "Unit 10"]);
  });

  it("keeps a property with only a next visit and leaves out one with neither jobs nor a next visit", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c1"],
      properties: [
        row({ id: "only-next", label: "A", jobCount: 0, jobs: [] }),
        row({ id: "nothing", label: "B", jobCount: 0, jobs: [] }),
      ],
      nextVisits: new Map([["only-next", "2026-12-15"]]),
    });
    expect(proof.groups[0]?.properties).toEqual([
      { propertyId: "only-next", label: "A", archived: false, nextVisit: "2026-12-15", jobs: [], jobCount: 0 },
    ]);
  });

  it("never gives an archived property a next visit, and leaves it out when it has no jobs", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c1"],
      properties: [
        row({ id: "old", label: "A", archivedAt: d("2026-01-01") }),
        row({ id: "old-empty", label: "B", archivedAt: d("2026-01-01"), jobCount: 0, jobs: [] }),
      ],
      nextVisits: new Map([
        ["old", "2026-12-15"],
        ["old-empty", "2026-12-15"],
      ]),
    });
    expect(proof.groups[0]?.properties.map((p) => [p.propertyId, p.archived, p.nextVisit])).toEqual([
      ["old", true, null],
    ]);
  });

  it("drops a customer group with nothing left to show", () => {
    const proof = groupPortalProof({
      ownCustomerIds: ["c1", "c2"],
      properties: [row({ id: "p1", customerId: "c1" }), row({ id: "p2", customerId: "c2", jobCount: 0, jobs: [] })],
      nextVisits: new Map(),
    });
    expect(proof.groups.map((g) => g.customerId)).toEqual(["c1"]);
  });
});

describe("proofDayLabel", () => {
  it("gives the weekday, day and month without a year", () => {
    expect(proofDayLabel("2026-12-15")).toBe("Tuesday 15 December");
    expect(proofDayLabel("2027-01-01")).toBe("Friday 1 January");
  });
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `npm.cmd run test -w @ace/core -- src/portal/proof-view.test.ts`
Expected: FAIL (cannot find module `./proof-view`).

- [ ] **Step 3: Write `proof-view.ts`**

```ts
import { fromDateString, toDateString } from "../quotes/reference";

/** How many of a property's newest finished jobs the proof list shows; the rest are on the property page. */
export const PROOF_JOBS_PER_PROPERTY = 5;
/** Finished jobs per page on a property's own page. */
export const PROOF_JOBS_PER_PAGE = 50;

export type ProofJob = {
  visitId: string;
  /** The visit's date, YYYY-MM-DD. */
  date: string;
  /** True when any work item was left undone. */
  someNotDone: boolean;
};

export type ProofProperty = {
  propertyId: string;
  label: string;
  archived: boolean;
  /** The next planned visit, YYYY-MM-DD, or null (none within 28 days, or an archived property). */
  nextVisit: string | null;
  /** The newest finished jobs, at most PROOF_JOBS_PER_PROPERTY. */
  jobs: ProofJob[];
  /** How many finished jobs the property has in all. */
  jobCount: number;
};

export type ProofCustomerGroup = {
  customerId: string;
  customerName: string;
  /** True for a complex seen through its managing agency (not one of the person's own customers). */
  managed: boolean;
  properties: ProofProperty[];
};

export type PortalProof = { groups: ProofCustomerGroup[] };

export type ProofJobRow = { id: string; date: Date; items: { done: boolean | null }[] };

export type ProofPropertyRow = {
  id: string;
  label: string;
  archivedAt: Date | null;
  customerId: string;
  customerName: string;
  jobCount: number;
  jobs: ProofJobRow[];
};

const naturalOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function toProofJob(row: ProofJobRow): ProofJob {
  return {
    visitId: row.id,
    date: toDateString(row.date),
    someNotDone: row.items.some((i) => i.done === false),
  };
}

/**
 * The proof list: own customers first, then managed complexes, each by name; properties by label in natural
 * order. An archived property never has a next visit. A property with no finished jobs and no next visit is
 * left out, and so is a customer with no properties left.
 */
export function groupPortalProof(input: {
  ownCustomerIds: readonly string[];
  properties: ProofPropertyRow[];
  nextVisits: ReadonlyMap<string, string>;
}): PortalProof {
  const own = new Set(input.ownCustomerIds);
  const groups = new Map<string, ProofCustomerGroup>();
  for (const p of input.properties) {
    const archived = p.archivedAt !== null;
    const nextVisit = archived ? null : (input.nextVisits.get(p.id) ?? null);
    if (p.jobCount === 0 && nextVisit === null) continue;
    let group = groups.get(p.customerId);
    if (!group) {
      group = {
        customerId: p.customerId,
        customerName: p.customerName,
        managed: !own.has(p.customerId),
        properties: [],
      };
      groups.set(p.customerId, group);
    }
    group.properties.push({
      propertyId: p.id,
      label: p.label,
      archived,
      nextVisit,
      jobs: p.jobs.map(toProofJob),
      jobCount: p.jobCount,
    });
  }
  for (const g of groups.values()) {
    g.properties.sort(
      (a, b) => naturalOrder.compare(a.label, b.label) || (a.propertyId < b.propertyId ? -1 : 1),
    );
  }
  return {
    groups: [...groups.values()].sort(
      (a, b) =>
        Number(a.managed) - Number(b.managed) ||
        a.customerName.localeCompare(b.customerName) ||
        (a.customerId < b.customerId ? -1 : 1),
    ),
  };
}

// Visit dates are stored as midnight UTC, so they are formatted in UTC to keep the same calendar day.
const longDay = new Intl.DateTimeFormat("en-ZA", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

/** "Tuesday 15 December" for a YYYY-MM-DD date (used for the next visit, always within 28 days). */
export function proofDayLabel(date: string): string {
  const parts = longDay.formatToParts(fromDateString(date));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")}`;
}
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `npm.cmd run test -w @ace/core -- src/portal/proof-view.test.ts`
Expected: PASS (6 tests). If `fromDateString` does not return midnight UTC, read `packages/core/src/quotes/reference.ts` and adjust the formatter's time zone to match, keeping the expected strings.

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/portal/proof-view.ts packages/core/src/portal/proof-view.test.ts
git commit -m "Proof of service: grouping and day label

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Scope-based proof reads in core

**Files:**
- Create: `packages/core/src/portal/proof.ts`
- Modify: `packages/core/src/portal/index.ts`
- Test: `packages/core/src/portal/proof.db.test.ts`

**Interfaces:**
- Consumes: Task 1's SQL function; Task 2's `readPortalReportRows`, `buildPortalReportView`, `portalPhotoAllowed`, `isUuid`, `PortalReportView`; Task 3's types, `groupPortalProof`, `toProofJob`, `PROOF_JOBS_PER_PROPERTY`, `PROOF_JOBS_PER_PAGE`.
- Produces (exported from `@ace/core/portal`):
  - `listPortalProof(store: PortalStore, scope: PortalScope, now?: Date): Promise<PortalProof>`
  - `listPortalPropertyJobs(store: PortalStore, scope: PortalScope, propertyId: string, opts?: { page?: number; perPage?: number }): Promise<PortalPropertyJobs | null>`
  - `type PortalPropertyJobs = { propertyId: string; label: string; customerName: string; jobs: ProofJob[]; hasMore: boolean }`
  - `getPortalReport(store: PortalStore, scope: PortalScope, visitId: string): Promise<PortalReportView | null>`
  - `checkPortalReportPhoto(store: PortalStore, scope: PortalScope, visitId: string, photoId: string): Promise<boolean>`
  - `hasPortalProperties(store: PortalStore, scope: PortalScope): Promise<boolean>`
  - plus `proofDayLabel`, `PROOF_JOBS_PER_PAGE`, `PROOF_JOBS_PER_PROPERTY` and the types `PortalProof`, `ProofCustomerGroup`, `ProofProperty`, `ProofJob`, `PortalReportView`.

This task needs the Task 1 migration applied. If `portal_next_visits` does not exist yet, report BLOCKED.

- [ ] **Step 1: Write the failing database tests**

Create `packages/core/src/portal/proof.db.test.ts`:

```ts
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client";
import { makeTeam, makeVisit } from "../jobs/test-helpers";
import { JOB_REPORT_PDF_NAME } from "./email/templates";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import {
  checkPortalReportPhoto,
  getPortalReport,
  hasPortalProperties,
  listPortalProof,
  listPortalPropertyJobs,
} from "./proof";
import { asPortal, makeClient, scopeOf } from "./test-helpers";

// Every proof call runs as the ace_portal role, so a column the role is not granted fails loudly.
// Made-up data only, always rolled back. "Today" is 2099-06-15 in every test.

type Tx = Prisma.TransactionClient;

const NOW = new Date(Date.UTC(2099, 5, 15, 8, 0));

/** A finished job on `date` with two work items; with `undone`, the second was not done. */
async function finishedJob(
  tx: Tx,
  propertyId: string,
  teamId: string,
  date: string,
  opts: { undone?: boolean } = {},
): Promise<string> {
  const id = await makeVisit(tx, { propertyId, teamId, date, items: ["ZZ E2E Mow", "ZZ E2E Edge"] });
  await tx.visitItem.updateMany({ where: { visitId: id }, data: { done: true } });
  if (opts.undone) {
    await tx.visitItem.updateMany({
      where: { visitId: id, sortOrder: 2 },
      data: { done: false, undoneReason: "ZZ E2E rain" },
    });
  }
  await tx.visit.update({
    where: { id },
    data: {
      status: "COMPLETED",
      arrivedAt: new Date(`${date}T08:00:00.000Z`),
      completedAt: new Date(`${date}T09:00:00.000Z`),
    },
    select: { id: true },
  });
  return id;
}

async function addPhoto(
  tx: Tx,
  visitId: string,
  phase: "BEFORE" | "AFTER" | "NOT_DONE",
  opts: { uploading?: boolean } = {},
): Promise<string> {
  const photo = await tx.visitPhoto.create({
    data: {
      id: randomUUID(),
      visitId,
      phase,
      state: opts.uploading ? "UPLOADING" : "STORED",
      byteSize: 200_000,
      thumbSize: 20_000,
      width: 1600,
      height: 1200,
    },
    select: { id: true },
  });
  return photo.id;
}

describe.skipIf(!dbTestsEnabled)("portal proof of service", () => {
  it("lists a client's own finished jobs, newest first, and nothing of another client or unfinished", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const other = await makeClient(tx);
      const older = await finishedJob(tx, mine.propertyId, team, "2099-06-01");
      const newer = await finishedJob(tx, mine.propertyId, team, "2099-06-08", { undone: true });
      // One date each: a property has at most one visit per team and day.
      const unfinished = ["PLANNED", "IN_PROGRESS", "MISSED", "SKIPPED", "CANCELLED"] as const;
      for (const [i, status] of unfinished.entries()) {
        await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: `2099-06-0${i + 2}`, status });
      }
      await finishedJob(tx, other.propertyId, team, "2099-06-05");

      const scope = await scopeOf(tx, mine.email);
      const proof = await asPortal(tx, () => listPortalProof(tx, scope, NOW));
      expect(proof.groups).toHaveLength(1);
      expect(proof.groups[0]?.customerId).toBe(mine.customerId);
      const property = proof.groups[0]?.properties[0];
      expect(property?.jobCount).toBe(2);
      expect(property?.jobs).toEqual([
        { visitId: newer, date: "2099-06-08", someNotDone: true },
        { visitId: older, date: "2099-06-01", someNotDone: false },
      ]);
    });
  });

  it("shows only the 5 newest jobs on the list and pages the rest on the property page", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const ids: string[] = [];
      for (let day = 1; day <= 7; day++) {
        ids.push(await finishedJob(tx, mine.propertyId, team, `2099-05-0${day}`));
      }
      const scope = await scopeOf(tx, mine.email);
      const proof = await asPortal(tx, () => listPortalProof(tx, scope, NOW));
      const property = proof.groups[0]?.properties[0];
      expect(property?.jobCount).toBe(7);
      expect(property?.jobs.map((j) => j.visitId)).toEqual(ids.slice(2).reverse());

      const page1 = await asPortal(tx, () =>
        listPortalPropertyJobs(tx, scope, mine.propertyId, { page: 1, perPage: 4 }),
      );
      expect(page1?.jobs.map((j) => j.visitId)).toEqual(ids.slice(3).reverse());
      expect(page1?.hasMore).toBe(true);
      const page2 = await asPortal(tx, () =>
        listPortalPropertyJobs(tx, scope, mine.propertyId, { page: 2, perPage: 4 }),
      );
      expect(page2?.jobs.map((j) => j.visitId)).toEqual(ids.slice(0, 3).reverse());
      expect(page2?.hasMore).toBe(false);

      const other = await makeClient(tx);
      expect(
        await asPortal(tx, () => listPortalPropertyJobs(tx, scope, other.propertyId)),
      ).toBeNull();
      expect(await asPortal(tx, () => listPortalPropertyJobs(tx, scope, "not-a-uuid"))).toBeNull();
    });
  });

  it("shows a complex to its own contacts and its current agency only", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const oldAgency = await makeClient(tx, { name: "ZZ E2E Old Agency" });
      const newAgency = await makeClient(tx, { name: "ZZ E2E New Agency" });
      const complex = await makeClient(tx, { managedById: oldAgency.customerId });
      const job = await finishedJob(tx, complex.propertyId, team, "2099-06-01");

      const jobIds = async (email: string) => {
        const scope = await scopeOf(tx, email);
        const proof = await asPortal(tx, () => listPortalProof(tx, scope, NOW));
        return proof.groups.flatMap((g) => g.properties.flatMap((p) => p.jobs.map((j) => j.visitId)));
      };
      expect(await jobIds(complex.email)).toEqual([job]);
      expect(await jobIds(oldAgency.email)).toEqual([job]);
      expect(await jobIds(newAgency.email)).toEqual([]);

      await tx.customer.update({
        where: { id: complex.customerId },
        data: { managedById: newAgency.customerId },
        select: { id: true },
      });
      expect(await jobIds(oldAgency.email)).toEqual([]);
      expect(await jobIds(newAgency.email)).toEqual([job]);
      const newScope = await scopeOf(tx, newAgency.email);
      const proof = await asPortal(tx, () => listPortalProof(tx, newScope, NOW));
      expect(proof.groups.find((g) => g.customerId === complex.customerId)?.managed).toBe(true);
    });
  });

  it("gives the earliest planned or started visit within 28 days as the next visit", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      await finishedJob(tx, mine.propertyId, team, "2099-06-01");
      const nextOf = async () => {
        const scope = await scopeOf(tx, mine.email);
        const proof = await asPortal(tx, () => listPortalProof(tx, scope, NOW));
        return proof.groups[0]?.properties[0]?.nextVisit;
      };
      expect(await nextOf()).toBeNull();

      // 28 days ahead is outside the window; yesterday is in the past; missed and skipped do not count.
      await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-07-13" });
      await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-06-14" });
      await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-06-16", status: "MISSED" });
      await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-06-17", status: "SKIPPED" });
      expect(await nextOf()).toBeNull();

      const planned = await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-07-12" });
      expect(await nextOf()).toBe("2099-07-12");
      await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-06-15", status: "IN_PROGRESS" });
      expect(await nextOf()).toBe("2099-06-15");

      // A visit moved on the week board is followed.
      await tx.visit.update({ where: { id: planned }, data: { date: new Date("2099-06-10T00:00:00.000Z") }, select: { id: true } });
      expect(await nextOf()).toBe("2099-06-15");

      // An archived property never has a next visit.
      await tx.property.update({ where: { id: mine.propertyId }, data: { archivedAt: new Date() }, select: { id: true } });
      expect(await nextOf()).toBeNull();
    });
  });

  it("opens a finished in-scope report and refuses everything else", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const other = await makeClient(tx);
      const job = await finishedJob(tx, mine.propertyId, team, "2099-06-10");
      const planned = await makeVisit(tx, { propertyId: mine.propertyId, teamId: team, date: "2099-06-20" });
      const theirs = await finishedJob(tx, other.propertyId, team, "2099-06-10");
      const scope = await scopeOf(tx, mine.email);

      const report = await asPortal(tx, () => getPortalReport(tx, scope, job.toUpperCase()));
      expect(report?.pdfName).toBe(JOB_REPORT_PDF_NAME("2099-06-10"));
      expect(report?.doc.unitCount).toBeNull();
      for (const id of [planned, theirs, "not-a-uuid", randomUUID()]) {
        expect(await asPortal(tx, () => getPortalReport(tx, scope, id))).toBeNull();
      }

      await tx.customer.update({ where: { id: mine.customerId }, data: { anonymisedAt: new Date() }, select: { id: true } });
      expect(await asPortal(tx, () => getPortalReport(tx, scope, job))).toBeNull();
      expect(await asPortal(tx, () => hasPortalProperties(tx, scope))).toBe(false);
    });
  });

  it("allows only stored before and after photos of an in-scope finished job with photos kept", async () => {
    await withRollback(async (tx) => {
      const team = await makeTeam(tx);
      const mine = await makeClient(tx);
      const other = await makeClient(tx);
      const job = await finishedJob(tx, mine.propertyId, team, "2099-06-10");
      const before = await addPhoto(tx, job, "BEFORE");
      const after = await addPhoto(tx, job, "AFTER");
      const notDone = await addPhoto(tx, job, "NOT_DONE");
      const uploading = await addPhoto(tx, job, "BEFORE", { uploading: true });
      const theirJob = await finishedJob(tx, other.propertyId, team, "2099-06-10");
      const theirPhoto = await addPhoto(tx, theirJob, "BEFORE");
      const scope = await scopeOf(tx, mine.email);
      const check = (visitId: string, photoId: string) =>
        asPortal(tx, () => checkPortalReportPhoto(tx, scope, visitId, photoId));

      expect(await check(job, before)).toBe(true);
      expect(await check(job, after.toUpperCase())).toBe(true);
      expect(await check(job, notDone)).toBe(false);
      expect(await check(job, uploading)).toBe(false);
      expect(await check(job, theirPhoto)).toBe(false);
      expect(await check(theirJob, theirPhoto)).toBe(false);
      expect(await check(job, "not-a-uuid")).toBe(false);
      expect(await check("not-a-uuid", before)).toBe(false);

      await tx.visit.update({ where: { id: job }, data: { mediaRemovedAt: new Date() }, select: { id: true } });
      expect(await check(job, before)).toBe(false);
    });
  });

  it("says whether the person has any property to show", async () => {
    await withRollback(async (tx) => {
      const mine = await makeClient(tx);
      const scope = await scopeOf(tx, mine.email);
      expect(await asPortal(tx, () => hasPortalProperties(tx, scope))).toBe(true);
    });
  });

  it("lets only the portal login run the next-visit lookup, which returns dates only", async () => {
    await withRollback(async (tx) => {
      const cols = await tx.$queryRaw<{ name: string }[]>`
        select unnest(p.proargnames) as name
          from pg_proc p where p.proname = 'portal_next_visits'`;
      expect(cols.map((c) => c.name)).toEqual(["property_ids", "from_date", "property_id", "next_date"]);
      const roles = await tx.$queryRaw<{ rolname: string }[]>`
        select rolname from pg_roles where rolname in ('anon', 'authenticated')`;
      for (const { rolname } of roles) {
        const [row] = await tx.$queryRaw<{ allowed: boolean }[]>`
          select has_function_privilege(${rolname}, 'public.portal_next_visits(uuid[], date)', 'execute') as allowed`;
        expect(row?.allowed, rolname).toBe(false);
      }
      const [portal] = await tx.$queryRaw<{ allowed: boolean }[]>`
        select has_function_privilege('ace_portal', 'public.portal_next_visits(uuid[], date)', 'execute') as allowed`;
      expect(portal?.allowed).toBe(true);
    });
  });
});
```

If a CHECK constraint refuses the made-up completed visit (for example one that needs sign-offs), read `packages/core/src/portal/report-link.db.test.ts` (`linkedComplexJob`) and copy what it writes for a completed visit into `finishedJob`.

- [ ] **Step 2: Run the tests to see them fail**

Run: `npm.cmd run test:db -w @ace/core -- src/portal/proof.db.test.ts`
Expected: FAIL (cannot find module `./proof`).

- [ ] **Step 3: Write `proof.ts`**

```ts
import type { Prisma } from "../generated/prisma/client";
import { todaySA, toDateString } from "../quotes/reference";
import {
  PROOF_JOBS_PER_PAGE,
  PROOF_JOBS_PER_PROPERTY,
  groupPortalProof,
  toProofJob,
  type PortalProof,
  type ProofJob,
} from "./proof-view";
import {
  buildPortalReportView,
  isUuid,
  portalPhotoAllowed,
  readPortalReportRows,
  type PortalReportView,
} from "./report-read";
import type { PortalScope } from "./scope";
import type { PortalStore } from "./store";

/**
 * Proof of service for the signed-in portal (Module 6b). Every function takes the person's live scope and
 * puts it in its own WHERE clause: properties of the scope's customers whose customer is neither archived nor
 * anonymised, and only COMPLETED visits. Anything else is null, false or left out, never an error, so pages
 * can only ever say "not found". Every column is named (the portal login has column rights only).
 */

const NEXT_VISIT_BATCH = 500;

const finished = { status: "COMPLETED" } as const satisfies Prisma.VisitWhereInput;
const newestFirst = [
  { date: "desc" },
  { completedAt: "desc" },
  { id: "desc" },
] as const satisfies Prisma.VisitOrderByWithRelationInput[];

const inScope = (scope: PortalScope) =>
  ({
    customerId: { in: [...scope.customerIds] },
    customer: { archivedAt: null, anonymisedAt: null },
  }) satisfies Prisma.PropertyWhereInput;

const proofVisit = (scope: PortalScope, visitId: string) =>
  ({ id: visitId.toLowerCase(), ...finished, property: inScope(scope) }) satisfies Prisma.VisitWhereInput;

/**
 * The next PLANNED or IN_PROGRESS visit date of each property, from `today` up to 28 days ahead, through the
 * narrow portal_next_visits function (the portal login cannot read unfinished visits). The caller passes
 * property ids already narrowed to the scope.
 */
async function readNextVisits(
  store: PortalStore,
  propertyIds: readonly string[],
  today: string,
): Promise<Map<string, string>> {
  const next = new Map<string, string>();
  for (let i = 0; i < propertyIds.length; i += NEXT_VISIT_BATCH) {
    const batch = propertyIds.slice(i, i + NEXT_VISIT_BATCH);
    const rows = await store.$queryRaw<{ property_id: string; next_date: Date }[]>`
      select "property_id", "next_date"
        from "portal_next_visits"(${batch}::uuid[], ${today}::date)`;
    for (const r of rows) next.set(r.property_id, toDateString(r.next_date));
  }
  return next;
}

/** The proof list: every in-scope property with its newest finished jobs and its next visit. */
export async function listPortalProof(
  store: PortalStore,
  scope: PortalScope,
  now: Date = new Date(),
): Promise<PortalProof> {
  if (scope.customerIds.length === 0) return { groups: [] };
  const rows = await store.property.findMany({
    where: inScope(scope),
    select: {
      id: true,
      label: true,
      archivedAt: true,
      customerId: true,
      customer: { select: { displayName: true } },
      _count: { select: { visits: { where: finished } } },
      visits: {
        where: finished,
        orderBy: [...newestFirst],
        take: PROOF_JOBS_PER_PROPERTY,
        select: { id: true, date: true, items: { select: { done: true } } },
      },
    },
  });
  const nextVisits = await readNextVisits(
    store,
    rows.filter((r) => r.archivedAt === null).map((r) => r.id),
    todaySA(now),
  );
  return groupPortalProof({
    ownCustomerIds: scope.ownCustomerIds,
    properties: rows.map((r) => ({
      id: r.id,
      label: r.label,
      archivedAt: r.archivedAt,
      customerId: r.customerId,
      customerName: r.customer.displayName,
      jobCount: r._count.visits,
      jobs: r.visits,
    })),
    nextVisits,
  });
}

export type PortalPropertyJobs = {
  propertyId: string;
  label: string;
  customerName: string;
  jobs: ProofJob[];
  hasMore: boolean;
};

/** One in-scope property's finished jobs, newest first, a page at a time. Null when out of scope. */
export async function listPortalPropertyJobs(
  store: PortalStore,
  scope: PortalScope,
  propertyId: string,
  opts: { page?: number; perPage?: number } = {},
): Promise<PortalPropertyJobs | null> {
  if (!isUuid(propertyId)) return null;
  const asked = Math.floor(opts.page ?? 1);
  const page = Number.isFinite(asked) && asked >= 1 ? Math.min(asked, 10_000) : 1;
  const perPage = Math.min(Math.max(Math.floor(opts.perPage ?? PROOF_JOBS_PER_PAGE), 1), PROOF_JOBS_PER_PAGE);
  const property = await store.property.findFirst({
    where: { id: propertyId.toLowerCase(), ...inScope(scope) },
    select: {
      id: true,
      label: true,
      customer: { select: { displayName: true } },
      visits: {
        where: finished,
        orderBy: [...newestFirst],
        skip: (page - 1) * perPage,
        take: perPage + 1,
        select: { id: true, date: true, items: { select: { done: true } } },
      },
    },
  });
  if (!property) return null;
  return {
    propertyId: property.id,
    label: property.label,
    customerName: property.customer.displayName,
    jobs: property.visits.slice(0, perPage).map(toProofJob),
    hasMore: property.visits.length > perPage,
  };
}

/** The report of one finished, in-scope job, built exactly as the private link page builds it. */
export async function getPortalReport(
  store: PortalStore,
  scope: PortalScope,
  visitId: string,
): Promise<PortalReportView | null> {
  if (!isUuid(visitId) || scope.customerIds.length === 0) return null;
  const rows = await readPortalReportRows(store, proofVisit(scope, visitId));
  return rows ? buildPortalReportView(rows) : null;
}

/** Whether a photo may be served on an in-scope job's report (stored, before or after, photos kept). */
export async function checkPortalReportPhoto(
  store: PortalStore,
  scope: PortalScope,
  visitId: string,
  photoId: string,
): Promise<boolean> {
  if (!isUuid(visitId) || scope.customerIds.length === 0) return false;
  return portalPhotoAllowed(store, proofVisit(scope, visitId), photoId);
}

/** Whether the person has any property to show proof of service for (the home page link). */
export async function hasPortalProperties(store: PortalStore, scope: PortalScope): Promise<boolean> {
  if (scope.customerIds.length === 0) return false;
  const property = await store.property.findFirst({ where: inScope(scope), select: { id: true } });
  return property !== null;
}
```

If TypeScript refuses the `as const satisfies ...[]` order arrays, write `newestFirst` as a plain `Prisma.VisitOrderByWithRelationInput[]` constant and pass it directly.

- [ ] **Step 4: Export from the portal barrel**

In `packages/core/src/portal/index.ts`, after the `./report-link` export block, add:

```ts
// Proof of service for signed-in people (Module 6b): scope-based, finished jobs only (see proof.ts).
export {
  checkPortalReportPhoto,
  getPortalReport,
  hasPortalProperties,
  listPortalPropertyJobs,
  listPortalProof,
  type PortalPropertyJobs,
} from "./proof";
export {
  PROOF_JOBS_PER_PAGE,
  PROOF_JOBS_PER_PROPERTY,
  proofDayLabel,
  type PortalProof,
  type ProofCustomerGroup,
  type ProofJob,
  type ProofProperty,
} from "./proof-view";
export type { PortalReportView } from "./report-read";
```

Do NOT export `readPortalReportRows`, `buildPortalReportView`, `portalPhotoAllowed` or `isUuid`.

- [ ] **Step 5: Run the tests to see them pass**

Run: `npm.cmd run typecheck -w @ace/core`
Expected: no errors.
Run: `npm.cmd run test:db -w @ace/core -- src/portal/proof.db.test.ts src/portal/report-link.db.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/portal/proof.ts packages/core/src/portal/proof.db.test.ts packages/core/src/portal/index.ts
git commit -m "Proof of service: scope-based reads for the portal

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: The signed-in report page, its PDF and photos

**Files:**
- Modify: `apps/portal/src/lib/report-media.ts`
- Create: `apps/portal/src/app/proof/[visitId]/page.tsx`
- Create: `apps/portal/src/app/proof/[visitId]/pdf/route.ts`
- Create: `apps/portal/src/app/proof/[visitId]/photo/[photoId]/route.ts`
- Modify: `apps/portal/next.config.ts`

**Interfaces:**
- Consumes: `getPortalReport`, `checkPortalReportPhoto`, `needsWelcome`, `PortalScope` from `@ace/core/portal`; existing `requireSession`, `getSession` (`@/lib/session`), `getVisitor`, `reportPdfPhotos`, `renderJobReportPdf`, `JobReportView`, `PdfLink`, `SignedInShell`, `logoSrc`.
- Produces: `reportPhotoForProof(scope: PortalScope, visitId: string, photoId: string, size: ReportMediaSize): Promise<ReportMediaResult>` in `apps/portal/src/lib/report-media.ts`; the routes `/proof/[visitId]`, `/proof/[visitId]/pdf`, `/proof/[visitId]/photo/[photoId]?size=small|full`.

- [ ] **Step 1: Share the photo fetch in `report-media.ts`**

In `apps/portal/src/lib/report-media.ts`, add `checkPortalReportPhoto` and `type PortalScope` to the `@ace/core/portal` import, then replace `reportPhotoViaLink` with:

```ts
/**
 * Fetches one photo the caller has already allowed. 502 when the staff app could not give it. A refusal
 * after the portal's own check passed means the photo went in the meantime or the two apps do not share the
 * same secret: worth a fixed line either way.
 */
async function fetchAllowedPhoto(
  photoId: string,
  size: ReportMediaSize,
): Promise<ReportMediaResult> {
  const app = staffApp();
  if (!app) return { ok: false, status: 502 };
  // The portal's check matched the id in any case; the staff app is asked with the stored (lowercase) form.
  const result = await fetchReportMedia({ ...app, photoId: photoId.toLowerCase(), size, fetch });
  if (!result.ok) {
    console.error(
      result.status === 404
        ? "The staff app refused a report photo the portal allows."
        : "A report photo could not be fetched from the staff app.",
    );
  }
  return result;
}

/**
 * One photo for the private report page. The link and the photo are checked first (a stored before or after
 * photo of the link's own completed job): refused is 404 and nothing is fetched.
 */
export async function reportPhotoViaLink(
  token: string,
  photoId: string,
  size: ReportMediaSize,
): Promise<ReportMediaResult> {
  if (!(await checkReportPhotoViaLink(getPortalDb(), token, photoId))) {
    return { ok: false, status: 404 };
  }
  return fetchAllowedPhoto(photoId, size);
}

/**
 * One photo for a signed-in proof-of-service report. The scope and the photo are checked first (a stored
 * before or after photo of an in-scope finished job): refused is 404 and nothing is fetched.
 */
export async function reportPhotoForProof(
  scope: PortalScope,
  visitId: string,
  photoId: string,
  size: ReportMediaSize,
): Promise<ReportMediaResult> {
  if (!(await checkPortalReportPhoto(getPortalDb(), scope, visitId, photoId))) {
    return { ok: false, status: 404 };
  }
  return fetchAllowedPhoto(photoId, size);
}
```

Update the file's top comment to say the photos serve both the private report link and the signed-in proof pages. Leave `reportPdfPhotos` as it is.

- [ ] **Step 2: Create the report page**

Create `apps/portal/src/app/proof/[visitId]/page.tsx`:

```tsx
import { getPortalDb } from "@ace/core";
import { getPortalReport } from "@ace/core/portal";
import { JobReportView } from "@ace/ui/job-report-document";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PdfLink } from "@/components/quote-outcome";
import { SignedInShell } from "@/components/signed-in-shell";
import { logoSrc as readLogoSrc } from "@/lib/logo";
import { requireSession } from "@/lib/session";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Your job report from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function ProofReportPage({
  params,
}: {
  params: Promise<{ visitId: string }>;
}) {
  const session = await requireSession();
  const { visitId } = await params;
  // The scope is enforced inside the query: a job that is not the person's, not finished, or a malformed id
  // is null, and every one of those is the same "not found".
  const report = await getPortalReport(getPortalDb(), session.scope, visitId);
  if (!report) notFound();

  const base = `/proof/${encodeURIComponent(visitId)}`;
  const photoSrc = (photoId: string, size: "small" | "full") =>
    `${base}/photo/${encodeURIComponent(photoId)}?size=${size}`;
  const logoSrc = await readLogoSrc();

  return (
    <SignedInShell>
      <Link
        href="/proof"
        prefetch={false}
        className="inline-flex min-h-10 items-center text-sm font-semibold text-forest underline"
      >
        Back to proof of service
      </Link>
      <h1 className="sr-only">Your job report</h1>
      <JobReportView doc={report.doc} photoSrc={photoSrc} logoSrc={logoSrc} />
      <p>
        <PdfLink href={`${base}/pdf`} />
      </p>
    </SignedInShell>
  );
}
```

- [ ] **Step 3: Create the PDF route**

Create `apps/portal/src/app/proof/[visitId]/pdf/route.ts`:

```ts
import { checkRateLimit, getPortalDb, selectPdfPhotos } from "@ace/core";
import { REPORT_PDF_DEADLINE_MS, getPortalReport, needsWelcome } from "@ace/core/portal";
import { renderJobReportPdf } from "@/lib/invoice-pdf";
import { reportPdfPhotos } from "@/lib/report-media";
import { getSession } from "@/lib/session";
import { getVisitor } from "@/lib/visitor";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
const notFound = () => new Response("Not found", { status: 404, headers: NO_STORE });

export async function GET(_request: Request, { params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  const visitor = await getVisitor();
  // Link previews, crawlers and clients with no browser string get nothing, and use up no allowance.
  if (visitor.isBot) return notFound();
  const db = getPortalDb();
  // A route can answer with a real 429 (a page cannot).
  if (!(await checkRateLimit(db, "view", visitor.ipHash)).allowed) {
    return new Response("Too many requests. Please try again in a few minutes.", {
      status: 429,
      headers: { ...NO_STORE, "Retry-After": "600" },
    });
  }
  // A route cannot redirect to a page: not signed in, or not yet welcomed, is the same 404.
  const session = await getSession();
  if (!session || needsWelcome(session.scope)) return notFound();
  // Out of scope, not finished, unknown or malformed: the same 404.
  const report = await getPortalReport(db, session.scope, visitId);
  if (!report) return notFound();
  // The same small photos the emailed PDF carries; see /r/[token]/pdf for the rules.
  const chosen = report.doc.mediaRemoved
    ? { include: new Set<string>(), omitted: 0 }
    : selectPdfPhotos(report.doc.groups, report.photoSizes);
  const { photos, missing } = await reportPdfPhotos(
    chosen.include,
    AbortSignal.timeout(REPORT_PDF_DEADLINE_MS),
  );
  const bytes = await renderJobReportPdf(report.doc, photos, chosen.omitted + missing);
  return new Response(bytes, {
    headers: {
      ...NO_STORE,
      "Content-Type": "application/pdf",
      // pdfName comes from core's JOB_REPORT_PDF_NAME (letters, digits and dashes only).
      "Content-Disposition": `inline; filename="${report.pdfName}"`,
    },
  });
}
```

- [ ] **Step 4: Create the photo route**

Create `apps/portal/src/app/proof/[visitId]/photo/[photoId]/route.ts`:

```ts
import { checkRateLimit, getPortalDb } from "@ace/core";
import { needsWelcome, reportMediaSize } from "@ace/core/portal";
import { reportPhotoForProof } from "@/lib/report-media";
import { getSession } from "@/lib/session";
import { getVisitor } from "@/lib/visitor";

export const dynamic = "force-dynamic";

// One photo of a signed-in job report: `?size=small` or `?size=full`. The session, scope and photo are
// checked here; the bytes come from the staff app. Every refusal is the same 404; a staff app that fails or
// does not answer in time is 502.

const NO_STORE = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

const WORDS = {
  notFound: "Not found",
  unavailable: "The photo could not be loaded. Please try again in a few minutes.",
  tooMany: "Too many requests. Please try again in a few minutes.",
} as const;

const text = (body: string, status: number, extra: Record<string, string> = {}) =>
  new Response(body, {
    status,
    headers: { ...NO_STORE, "Content-Type": "text/plain; charset=utf-8", ...extra },
  });

type Params = { params: Promise<{ visitId: string; photoId: string }> };

export async function GET(request: Request, { params }: Params) {
  const { visitId, photoId } = await params;
  const visitor = await getVisitor();
  // Link previews, crawlers and clients with no browser string get nothing. Checked before the rate limit.
  if (visitor.isBot) return text(WORDS.notFound, 404);
  // A report of a large complex shows many small photos, so photos have their own, larger allowance.
  if (!(await checkRateLimit(getPortalDb(), "media", visitor.ipHash)).allowed) {
    return text(WORDS.tooMany, 429, { "Retry-After": "600" });
  }
  const size = reportMediaSize(new URL(request.url).searchParams.get("size"));
  if (size === null) return text(WORDS.notFound, 404);
  const session = await getSession();
  if (!session || needsWelcome(session.scope)) return text(WORDS.notFound, 404);

  const result = await reportPhotoForProof(session.scope, visitId, photoId, size);
  if (!result.ok) {
    return result.status === 404 ? text(WORDS.notFound, 404) : text(WORDS.unavailable, 502);
  }
  return new Response(result.body, { headers: { ...NO_STORE, "Content-Type": "image/jpeg" } });
}
```

- [ ] **Step 5: Add the headers**

In `apps/portal/next.config.ts`, in the "Listed last" block, add after the `/r/:path*` line:

```ts
      { source: "/proof/:path*", headers: privateLinkHeaders },
```

and change the comment above `privateLinkHeaders` to: `// Pages that hold a client's quote, invoice or job report (and its photos), private link or signed in: never cached, never indexed, never leak the address in a referrer.`

- [ ] **Step 6: Typecheck, lint and test**

Run: `npm.cmd run typecheck -w @ace/portal`
Expected: no errors.
Run: `npm.cmd run lint`
Expected: no errors.
Run: `npm.cmd run test -w @ace/portal --if-present`
Expected: PASS (or no test script).

- [ ] **Step 7: Commit**

```bash
git add apps/portal/src/lib/report-media.ts "apps/portal/src/app/proof/[visitId]/page.tsx" "apps/portal/src/app/proof/[visitId]/pdf/route.ts" "apps/portal/src/app/proof/[visitId]/photo/[photoId]/route.ts" apps/portal/next.config.ts
git commit -m "Proof of service: signed-in job report page, PDF and photos

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: The proof list, the property page and the home link

**Files:**
- Create: `apps/portal/src/app/proof/proof-groups.tsx`
- Create: `apps/portal/src/app/proof/page.tsx`
- Create: `apps/portal/src/app/proof/property/[propertyId]/page.tsx`
- Modify: `apps/portal/src/app/page.tsx`

**Interfaces:**
- Consumes: `listPortalProof`, `listPortalPropertyJobs`, `hasPortalProperties`, `proofDayLabel`, `PROOF_JOBS_PER_PAGE`, types `ProofCustomerGroup`, `ProofProperty`, `ProofJob` from `@ace/core/portal`; `dayLabel` from `@/lib/invoice-display`; `positiveInt` from `@/lib/search-params`; `secondaryButtonClass` from `@/components/form-classes`.

- [ ] **Step 1: Create the shared list pieces**

Create `apps/portal/src/app/proof/proof-groups.tsx` (a server component: no event handlers):

```tsx
import {
  proofDayLabel,
  type ProofCustomerGroup,
  type ProofJob,
  type ProofProperty,
} from "@ace/core/portal";
import Link from "next/link";
import { dayLabel } from "@/lib/invoice-display";

export const linkClass = "inline-flex min-h-10 items-center text-sm font-semibold text-forest underline";

export function JobRow({ job }: { job: ProofJob }) {
  return (
    <li>
      <Link
        href={`/proof/${encodeURIComponent(job.visitId)}`}
        prefetch={false}
        className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-lg bg-cream/60 px-3 py-2 ring-1 ring-charcoal/10 hover:ring-forest/40"
      >
        <span className="font-semibold text-forest">{dayLabel(job.date)}</span>
        <span className="flex flex-wrap items-center justify-end gap-2 text-sm text-charcoal/70">
          {job.someNotDone ? <span>Some work not done</span> : null}
          <span className="rounded-full bg-forest/10 px-2.5 py-0.5 text-xs font-semibold text-forest">
            Completed
          </span>
        </span>
      </Link>
    </li>
  );
}

function PropertyBlock({ property }: { property: ProofProperty }) {
  return (
    <div className="space-y-2">
      <h3 className="font-semibold text-charcoal">{property.label}</h3>
      {property.nextVisit ? (
        <p className="text-sm text-charcoal/70">Next visit: {proofDayLabel(property.nextVisit)}</p>
      ) : null}
      {property.jobs.length > 0 ? (
        <ul className="space-y-2">
          {property.jobs.map((job) => (
            <JobRow key={job.visitId} job={job} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-charcoal/70">No finished jobs yet.</p>
      )}
      {property.jobCount > property.jobs.length ? (
        <p>
          <Link
            href={`/proof/property/${encodeURIComponent(property.propertyId)}`}
            prefetch={false}
            className={linkClass}
          >
            See all {property.jobCount} jobs
          </Link>
        </p>
      ) : null}
    </div>
  );
}

export function ProofGroup({
  group,
  agencyView,
  ownGroups,
}: {
  group: ProofCustomerGroup;
  agencyView: boolean;
  /** How many of the listed groups are the person's own (not a managed complex). */
  ownGroups: number;
}) {
  // The same naming as the invoice list.
  const title =
    agencyView && !group.managed
      ? ownGroups === 1
        ? "Your own account"
        : `${group.customerName} (your account)`
      : group.customerName;
  return (
    <section className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-charcoal/10 sm:p-5">
      <h2 className="flex flex-wrap items-center gap-2 font-display text-lg font-semibold text-forest">
        <span className="min-w-0 break-words">{title}</span>
        {group.managed ? (
          <span className="rounded-full bg-forest/10 px-2.5 py-0.5 font-sans text-xs font-semibold text-forest">
            Complex
          </span>
        ) : null}
      </h2>
      {group.properties.map((p) => (
        <PropertyBlock key={p.propertyId} property={p} />
      ))}
    </section>
  );
}
```

- [ ] **Step 2: Create the list page**

Create `apps/portal/src/app/proof/page.tsx`:

```tsx
import { getPortalDb } from "@ace/core";
import { listPortalProof } from "@ace/core/portal";
import type { Metadata } from "next";
import Link from "next/link";
import { SignedInShell } from "@/components/signed-in-shell";
import { requireSession } from "@/lib/session";
import { ProofGroup, linkClass } from "./proof-groups";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Proof of service from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

export default async function ProofPage() {
  const session = await requireSession();
  // The scope is enforced inside the query: only the person's own and managed properties are listed.
  const proof = await listPortalProof(getPortalDb(), session.scope);
  const agencyView = proof.groups.some((g) => g.managed);
  const ownGroups = proof.groups.filter((g) => !g.managed).length;
  return (
    <SignedInShell>
      <Link href="/" prefetch={false} className={linkClass}>
        Back to the start page
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">Proof of service</h1>
      {proof.groups.length === 0 ? (
        <p className="text-charcoal/70">
          No finished jobs yet. Your job reports will appear here after each visit.
        </p>
      ) : (
        proof.groups.map((g) => (
          <ProofGroup key={g.customerId} group={g} agencyView={agencyView} ownGroups={ownGroups} />
        ))
      )}
    </SignedInShell>
  );
}
```

- [ ] **Step 3: Create the property page**

Create `apps/portal/src/app/proof/property/[propertyId]/page.tsx`:

```tsx
import { getPortalDb } from "@ace/core";
import { listPortalPropertyJobs } from "@ace/core/portal";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { secondaryButtonClass } from "@/components/form-classes";
import { SignedInShell } from "@/components/signed-in-shell";
import { positiveInt } from "@/lib/search-params";
import { requireSession } from "@/lib/session";
import { JobRow, linkClass } from "../../proof-groups";

// Titles and descriptions never hold customer details.
export const metadata: Metadata = {
  title: "Proof of service from ACE Garden Services",
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = "force-dynamic";

const MAX_PAGE = 10_000;

export default async function ProofPropertyPage({
  params,
  searchParams,
}: {
  params: Promise<{ propertyId: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const session = await requireSession();
  const { propertyId } = await params;
  const sp = await searchParams;
  const page = positiveInt(sp.page, MAX_PAGE) ?? 1;
  // The scope is enforced inside the query: a property that is not the person's (or a malformed id) is null.
  const list = await listPortalPropertyJobs(getPortalDb(), session.scope, propertyId, { page });
  if (!list) notFound();
  const self = `/proof/property/${encodeURIComponent(list.propertyId)}`;
  return (
    <SignedInShell>
      <Link href="/proof" prefetch={false} className={linkClass}>
        Back to proof of service
      </Link>
      <h1 className="font-display text-2xl font-semibold text-forest">{list.label}</h1>
      <p className="text-charcoal/70">{list.customerName}</p>
      {list.jobs.length === 0 ? (
        <p className="text-charcoal/70">
          {page === 1 ? "No finished jobs yet." : "There are no more jobs to show."}
        </p>
      ) : (
        <ul className="space-y-2">
          {list.jobs.map((job) => (
            <JobRow key={job.visitId} job={job} />
          ))}
        </ul>
      )}
      {page > 1 ? (
        <p>
          <Link href={self} prefetch={false} className={linkClass}>
            Back to the newest jobs
          </Link>
        </p>
      ) : null}
      {list.hasMore ? (
        <p>
          <Link href={`${self}?page=${page + 1}`} prefetch={false} className={secondaryButtonClass}>
            Show more
          </Link>
        </p>
      ) : null}
    </SignedInShell>
  );
}
```

Check `positiveInt`'s signature in `apps/portal/src/lib/search-params.ts` before using it (the invoice list calls `positiveInt(sp.page, MAX_PAGE)`).

- [ ] **Step 4: Add the home page link**

In `apps/portal/src/app/page.tsx`:

1. Add `hasPortalProperties` to the `@ace/core/portal` import.
2. Add beside `hasStatements`:

```tsx
/**
 * Whether the person has any property to show proof of service for. A failed lookup never breaks the start
 * page: the link is then left out, and only fixed words are logged.
 */
async function hasProof(scope: PortalScope): Promise<boolean> {
  try {
    return await hasPortalProperties(getPortalDb(), scope);
  } catch {
    console.error("The properties could not be checked, so the proof of service link was left out.");
    return false;
  }
}
```

3. In `HomePage`, after `const showStatements = ...`, add `const showProof = await hasProof(session.scope);`.
4. Change the nav's `aria-label` to `"Your account"` and add after the Statements link:

```tsx
        {showProof ? (
          <Link href="/proof" prefetch={false} className={secondaryButtonClass}>
            Proof of service
          </Link>
        ) : null}
```

- [ ] **Step 5: Typecheck, lint and build**

Run: `npm.cmd run typecheck -w @ace/portal`
Expected: no errors.
Run: `npm.cmd run lint`
Expected: no errors.
Make sure no dev server is running, then run: `npm.cmd run build -w @ace/portal`
Expected: the build succeeds and lists `/proof`, `/proof/[visitId]`, `/proof/property/[propertyId]`.

- [ ] **Step 6: Commit**

```bash
git add apps/portal/src/app/proof/proof-groups.tsx apps/portal/src/app/proof/page.tsx "apps/portal/src/app/proof/property/[propertyId]/page.tsx" apps/portal/src/app/page.tsx
git commit -m "Proof of service: list, property page and home link

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Documentation and full checks

**Files:**
- Modify: `docs/ARCHITECTURE.md` (the Module roadmap row for 6, and a new section after the Module 6a section's "Before real customer data goes in", before "## Working agreement")
- Modify: `docs/superpowers/specs/2026-12-08-proof-of-service-6b-design.md` (status line)

- [ ] **Step 1: Update the roadmap row**

In `docs/ARCHITECTURE.md`, in the row starting `| 6   | Jobs and scheduling`, replace `6b planned: proof of service in the portal` with `6b built: proof of service in the portal (finished job reports and the next visit)`.

- [ ] **Step 2: Add the Module 6b section**

Insert before `## Working agreement`:

```markdown
## Proof of service in the portal (Module 6b)

- **Pages.** `/proof` lists, per customer and complex, each property's next visit ("Next visit: Tuesday 15 December") and its 5 newest finished jobs, with "See all N jobs" leading to `/proof/property/[propertyId]` (50 a page). `/proof/[visitId]` shows the same report as the private link page `/r/[token]`, with `/pdf` and `/photo/[photoId]`. The home page links to it when the person has any property.
- **Scope.** The live portal scope (own customers plus the complexes they manage now), in every query's own WHERE clause, customers neither archived nor anonymised, COMPLETED visits only. Out of scope, unfinished and unknown are the same "not found".
- **Shared reader.** `portal/report-read.ts` builds the report for both the link and the signed-in pages; it checks nothing itself and is never exported from a barrel.
- **Next visit.** The portal login still reads only COMPLETED visits. The next visit comes from the `SECURITY DEFINER` function `portal_next_visits(uuid[], date)` (migration `20261208120000_portal_next_visits`): the earliest PLANNED or IN_PROGRESS date per property within 28 days, nothing else; EXECUTE for `ace_portal` only, frozen in the grants test.
- **Photos.** The photo route checks session, scope and photo, then fetches through the staff app's secret-protected endpoint, as the link page does. Same rate limits ("view" for the PDF, "media" for photos). Headers as private links (`no-store`, `noindex`, `no-referrer`).

### Before real customer data goes in

- Apply `20261208120000_portal_next_visits` on the live project (with the other migrations).
```

- [ ] **Step 3: Update the spec status line**

In `docs/superpowers/specs/2026-12-08-proof-of-service-6b-design.md`, replace `Not started.` in the status line with `Implemented on branch module-6b-proof; browser check pending.`

- [ ] **Step 4: Run every check**

Run each, in order, with no dev server running:

```bash
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run test
npm.cmd run test:db -w @ace/core -- src/portal/proof.db.test.ts src/portal/report-link.db.test.ts src/quotes/portal-role.db.test.ts
npm.cmd run build
```

Expected: all pass. (The full database run takes about 40 minutes; the controller decides whether to run it.)

- [ ] **Step 5: Commit**

```bash
git add docs/ARCHITECTURE.md docs/superpowers/specs/2026-12-08-proof-of-service-6b-design.md
git commit -m "Docs: Module 6b proof of service

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

## After the tasks (controller)

- Final whole-branch review, one fix round if needed.
- Real-browser check at phone size (made-up data, a throwaway portal account, the `ace_portal` login switched on briefly only with the owner's yes, then reverted to NOLOGIN with no password and verified): the list with a next visit, a house report, a complex report seen by its agency, the PDF, photos, "See all" paging, and a job outside the scope giving "not found".
