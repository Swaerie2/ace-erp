# Module 6b: proof of service in the client portal

Status: Design approved by the owner in conversation (2026-12-08). Implemented on branch module-6b-proof and checked in a real browser at phone size (2026-12-08). Builds on Module 6a (merged, PR #8) and Module 4 (portal). Parent spec: `2026-12-04-jobs-scheduling-design.md` (stage 6b).

## Purpose

Signed-in clients and managing agencies can see the service history of their properties in the portal: every finished job report with its photos and sign-offs, and when the next visit is planned.

## Decisions (owner, 2026-12-08)

1. **What shows.** Finished job reports, newest first, per property, each opening the full report. One line per property with the next planned visit. Missed, skipped, cancelled and unfinished visits are never shown.
2. **Who sees it.** The same live scope as quotes: the customer's own contacts with portal access and, for a complex, the agency that manages it **now**. When a complex moves to another agency, the new agency sees the older reports too, and the old agency loses access. Anything outside the scope looks like a missing page.
3. **Which contacts.** Everyone with portal access for the customer. The "Receives job reports" tick controls only the email.
4. **History.** All finished jobs, ever. A job whose photos were removed by retention still shows its date, times, work, note, correction notes and signers, with "Photos have been removed after 12 months" in place of the photos.

## What the client sees

- **Home page:** a "Proof of service" link next to Quotes, Invoices and Statements, shown when the person's scope has at least one property.
- **`/proof`:** properties grouped by customer, and by complex for agencies (the same grouping as the invoice list). Each property shows:
  - **"Next visit: Tuesday 15 December"**: the earliest PLANNED or IN_PROGRESS visit from today (South African date) up to 28 days ahead. It follows moves made on the week board. With nothing in that window (for example a 6-monthly round), the line is left out. It never shows the team, time or work.
  - Its finished jobs, newest first: date, "Completed", and "Some work not done" when any work item was left undone. Each opens the report.
  - An archived property is still listed when it has finished jobs (it is history) and never has a next-visit line. A property with no finished jobs and no next visit is left out.
  - With nothing at all to show: "No finished jobs yet. Your job reports will appear here after each visit."
- **`/proof/[visitId]`:** the same report the private link page shows (`/r/[token]`): property, date, arrival and completion times, time on site, work done and not done, note, correction notes, photos grouped (common areas first, then units, before beside after), signatures, and a **Download PDF** button. The unit count is left out, as on the link page.
- **`/proof/[visitId]/pdf`:** the same PDF as the email attachment.
- **`/proof/[visitId]/photo/[photoId]`:** the photo bytes for the report page.

## Core (packages/core)

- **`portal/proof.ts`** (scope-based, no staff `Actor`; explicit selects; every query carries the scope in its WHERE clause, the Module 4 rule):
  - `listPortalProof(store, scope, today)`: the grouped list above. Finished visits are those COMPLETED whose property's customer is in `scope.customerIds` and is neither archived nor anonymised. Next visits come from the lookup below, called only with property ids already narrowed to the scope.
  - `getPortalReport(store, scope, visitId)`: the report document, PDF name and photo sizes, or null. Reuses the private link page's report reader and `buildJobReport` (moved to a shared helper so both pages build exactly the same document). Null for a malformed id, an unknown visit, a visit that is not COMPLETED, or one outside the scope.
  - `checkPortalReportPhoto(store, scope, visitId, photoId)`: true only for a STORED BEFORE or AFTER photo of that in-scope completed visit whose photos have not been removed (the same rules as `checkReportPhotoViaLink`).
- The link page functions keep their behaviour. Only the shared reader moves.

## Apps

- **Portal** (`apps/portal`): `/proof`, `/proof/[visitId]`, `/proof/[visitId]/pdf` and `/proof/[visitId]/photo/[photoId]`. The pages require a signed-in session (the Module 4 session rules, welcome page first). The photo route checks the scope, then fetches the bytes through the existing secret-protected staff endpoint, exactly as the link page does, with the same rate limit (kind "media"). The portal never holds the storage key. Same headers as the other signed-in pages (`noindex`, `Referrer-Policy: no-referrer`). The report view component is shared with `/r/[token]`; only the photo and PDF addresses differ.
- **Staff app:** no change.

## Data (one migration, applied only with the owner's yes)

The portal login may read only COMPLETED visits (the 6a policy). That stays as it is. Opening the visits policy would also open the work lists of planned visits through the child-table policies, so the next visit comes from one narrow function instead:

- `portal_next_visits(property_ids uuid[], from_date date) RETURNS TABLE (property_id uuid, next_date date)`: for each given property, the earliest visit with status PLANNED or IN_PROGRESS and `from_date <= date < from_date + 28`. `SECURITY DEFINER`, fixed `search_path`, `STABLE`; at most 500 property ids per call. EXECUTE revoked from PUBLIC, `anon` and `authenticated` and granted to `ace_portal` only. It returns dates only: no team, time, work, status or visit id.
- The frozen grants test (`EXPECTED_PORTAL_GRANTS`) gains this function's EXECUTE right, and the test's catalogue query is extended to list function rights so nothing else can slip in.
- No new tables or columns.

## Privacy and security

- Only completed jobs are readable by the portal login, enforced by the database policy and by every query's own filter.
- Scope is checked on every page, PDF and photo request, from live data. An out-of-scope, unfinished or unknown visit gives the same "not found".
- Anonymised or archived customers show nothing (6a already deletes photos, signatures, names and notes on anonymise).
- No audit lines (read-only pages). Logs carry fixed words only: never ids, tokens, emails or names.

## Testing

- **Database:**
  - A person sees their own customers' finished jobs and not another customer's.
  - A complex is visible to its contacts and its current agency; after the complex moves agency, the old agency sees nothing and the new one sees the history.
  - PLANNED, IN_PROGRESS, MISSED, SKIPPED and CANCELLED visits never show as finished jobs.
  - The next visit is the earliest PLANNED or IN_PROGRESS visit within 28 days, follows a moved visit, and is absent when none is due.
  - `portal_next_visits` returns property ids and dates only, and the role catalogue matches exactly.
  - The photo check refuses out-of-scope visits, removed media, NOT_DONE photos, and photos that are not STORED.
  - Archived and anonymised customers show nothing.
- **Unit:** grouping and ordering of the list, the "Some work not done" flag, the empty state.
- **Real browser at phone size** with made-up data ("ZZ E2E ..." names, @example.com) and a throwaway portal account: list, next visit, a house report, a complex report seen by its agency, PDF, photos, and a job outside the scope giving "not found". This uses the real `ace_portal` login switched on briefly with the owner's yes, then switched back to NOLOGIN with no password and verified.

## Not in 6b

Missed or skipped visits in the portal, a full schedule of upcoming visits, client comments or ratings on a job, push or SMS notices, report downloads in bulk.

## Needs the owner's permission when the time comes

Applying the migration; any temporary use of the portal database login in testing.
