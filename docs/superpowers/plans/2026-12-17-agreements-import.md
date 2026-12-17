# Agreements Import Implementation Plan

> **For agentic workers:** built inline with superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** the owner loads existing clients' monthly agreements from a spreadsheet before go-live.

**Architecture:** an imported agreement is an `ACCEPTED` quote with two new columns, `importedAt` and `billFromMonth`.
A new `packages/core/src/agreements/` folder reads the spreadsheet and writes the quotes. The monthly run, commission,
portal and staff quote actions each get a small guard. One owner-only admin page drives it.

**Tech Stack:** Next.js 16, Prisma 7 on Postgres, zod 4, papaparse, vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-agreements-import-design.md`

## Global Constraints

- Made-up test data only ("ZZ E2E", @example.com, 082 000 0000, dates in 2099 for database tests).
- The migration is applied to the shared database only after the owner says yes.
- Database tests run with `node scripts/test-db.mjs <files>` from `packages/core`, never `ACE_DB_TESTS=1 vitest`.
- No em or en dashes in UI, docs, CSV, comments or tests. Money in whole cents. No new dependencies.
- Owner only, and `requireStaff(["OWNER"])` is the first awaited call on the page, actions and download.
- Importing sends nothing to anyone.
- Read the Next.js docs under `node_modules/next/dist/docs/` before Next code.

## Rulings

1. Bulk inserts (`createMany`) with a block of quote numbers, so the import stays fast on a remote database. Cost if
   wrong: a different insert shape to debug.
2. A property's billing floor is the latest `billFromMonth` of its billable imported quotes, taken from every quote
   read, including superseded ones. A property with a floor is never billed a part month. Cost if wrong: an existing
   client's replacement price is billed for a full month instead of part.
3. Removing an imported agreement sets `WITHDRAWN`, and is refused while any invoice that is not void uses its line.
4. `parseCsvText` belongs to the customer import (it requires `display_name`), so the new reader is separate and
   shares only `guessDelimiter`.

---

### Task 1: Columns, migration, privacy map

**Files:** `packages/core/prisma/schema.prisma` (Quote); create
`packages/core/prisma/migrations/20261219120000_imported_agreements/migration.sql`;
`packages/core/src/customers/privacy-coverage.test.ts`.

**Produces:** `Quote.importedAt: Date | null`, `Quote.billFromMonth: Date | null`.

- [ ] Add the two fields, the SQL (columns, two checks, portal `SELECT ("importedAt")`), the privacy entries.
- [ ] `npx prisma validate`, `npm run db:generate`, typecheck, privacy test. Commit.
- [ ] Show the SQL to the owner; apply with `npm run db:deploy` only after a yes.

### Task 2: Reading and writing the spreadsheet (pure)

**Files:** create `packages/core/src/agreements/file.ts` and `file.test.ts`; export `guessDelimiter` from
`customers/csv.ts`.

**Produces:**
- `AGREEMENT_HEADER: readonly string[]`, `DEFAULT_AGREEMENT_DESCRIPTION = "Monthly garden maintenance"`
- `buildAgreementSheet(rows: SheetRow[]): string`
- `parseAgreementFile(text): { rows: AgreementRawRow[] } | { error: string }`, row = `{ line, code, price, description, month }`
- `parseFirstMonth(text: string): string | null` ("YYYY-MM")
- `parsePriceCents(text: string): number | null`
- `monthAllowed(month: string, today: string): boolean` (last month to 12 months ahead)

- [ ] Tests first: months in each written form and refused forms; "1,234.50" ok, "650,00", "0", "-5", "abc" refused;
  semicolon files; blank rows keep line numbers; formula-safe download. Then code. Commit.

### Task 3: List, preview, commit, remove

**Files:** create `agreements/import.ts`, `agreements/index.ts`, `agreements/import.db.test.ts`; export from
`src/index.ts`.

**Produces:**
- `listImportableProperties(store, actor): Promise<SheetRow[]>`
- `previewAgreementImport(store, actor, text, firstMonth, today?): Promise<AgreementPreview>` with
  `{ create: { line, propertyId, customerId, customerName, propertyLabel, amountCents, description, billFromMonth }[], totalCents, blank: number, errors: { line, message }[] }`
- `commitAgreementImport(store, actor, text, firstMonth, today?): Promise<{ created: number; totalCents: number }>`
- `removeImportedAgreement(store, actor, quoteId): Promise<void>`

- [ ] Tests first (owner only; what is listed; stored shape; lead becomes active; unknown, repeated and already
  priced codes; nothing sent; removal rules). Then code. Commit.

### Task 4: Guards in invoicing, commission, portal and quote actions

**Files:** `invoices/run.ts`, `commission/math.ts`, `commission/draft.ts`, `portal/quotes.ts`, `portal/home.ts`,
`quotes/issue.ts` (revise), `quotes/link.ts`, `quotes/outcomes.ts` (reverse, agreement view), `quotes/drafts.ts`
(list and get), plus tests beside each.

- [ ] Tests first: no bill before the floor (run, catch-up, replacement), full month at the floor, both timings;
  `existingClient` gives no first-invoice share; portal hides and refuses; revise, link and reverse refused. Then
  code. Commit.

### Task 5: Admin screens

**Files:** create `apps/admin/src/app/(staff)/customers/import-agreements/{page,actions,import-form}.tsx?` and
`download/route.ts`, `owner-only.test.ts`; modify the Customers page (owner link), quote page (imported view with
Remove), quote list and agreement panel (label), quote PDF route (refuse).

- [ ] Owner-only scan test first. Then screens. Admin tests, typecheck, lint, format. Commit.

### Task 6: Docs and verification

- [ ] `docs/ARCHITECTURE.md` section, `docs/GO-LIVE.md` steps (import after customers; commission start date no
  longer needs to wait). All checks. Commit.
