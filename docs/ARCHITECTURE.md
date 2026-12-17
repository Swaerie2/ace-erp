# Architecture and decisions

## The shape of the system

```
 Staff                          Clients
   |                               |
   v                               v
app.acegardens.co.za      portal.acegardens.co.za       www.acegardens.co.za
  (apps/admin)               (apps/portal)               (public website, separate repo)
        \                       /
         \                     /
          +---- packages/core ----+   shared rules: money, audit log, database access
                     |
                     v
              Postgres database (one, private)
```

Two apps instead of one so a fault in one cannot expose the other, and so each can be updated on
its own. One shared core so the apps never disagree about how money or quotes work.
There is deliberately **no separate API server**: each app runs its own server-side code.

## Decisions

| Decision        | Choice                                                                               | Why                                                                                            |
| --------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Framework       | Next.js 16 and React 19                                                              | Same family as the public website; one language across the system.                             |
| Language        | TypeScript, strict                                                                   | Catches mistakes before they reach a client.                                                   |
| Database        | Postgres via Supabase (Cape Town region wanted)                                      | Managed, backed up, South African region helps POPIA.                                          |
| Database access | Prisma 7                                                                             | Typed queries and safe, reviewable migrations.                                                 |
| Staff sign-in   | Email, password and a second verification step                                       | Staff can create and change money records, so they get the strongest protection.               |
| Client sign-in  | Emailed one-time code (no password)                                                  | Nothing for clients to remember, forget or reuse elsewhere.                                    |
| Money           | Whole cents, no decimals                                                             | Invoices must add up exactly.                                                                  |
| VAT             | Off. A settings switch exists for later.                                             | ACE is not VAT registered. Compulsory registration starts at R1 million turnover in 12 months. |
| Payments        | EFT only for now. Payments are separate records so card gateways can be added later. | Matches how clients pay today.                                                                 |
| Hosting         | Vercel (Cape Town region) for both apps                                              | Same as the public website.                                                                    |

## Module roadmap

Each module is built, tested and approved before the next begins.

| #   | Module                           | Delivers                                                                                                                                                                                                                                       |
| --- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Foundation                       | Project, checks, staff sign-in and roles, audit log, backups, email, error alerts (error alert emails built, see Error alerts below)                                                                                                           |
| 1   | Customers                        | Client profiles, properties, contacts, notes, import from a spreadsheet                                                                                                                                                                        |
| 2   | Services catalogue               | The list of services quotes are built from (no prices: each client is quoted)                                                                                                                                                                  |
| 3   | Quotes                           | 3a built (builder, PDF, accept by staff); 3b (client link) built                                                                                                                                                                               |
| 4   | Client portal and onboarding     | Built: sign-in by emailed code, welcome page, quotes with accept/decline, My complexes for agencies                                                                                                                                            |
| 5   | Invoices and statements          | 5a and 5b built: Pre or Post billing, monthly run, EFT invoices with PDF and email, payments, statements (5a, staff); invoices, statements and I have paid in the portal, WhatsApp links (5b)                                                  |
| 6   | Jobs and scheduling              | 6a built: teams, rounds, the week board, missed visits, the locked field mode on a phone, photos and sign-offs, the emailed job report with a private link; 6b built: proof of service in the portal (finished job reports and the next visit) |
| 7   | Route optimization               | 7a, 7b and 7c built: route places (positions, allowed days and times, drive and walk times from Google); the day plan (one bakkie, joint visits, the Plan page, the next stop on the phone); route moves (changes of weekday or team)          |
| 8   | Attendance, wages and commission | 8a, 8b and 8c built: daily check in and out by PIN with selfie and location (done by the manager); fortnightly pay sheets with UIF, payslips and pay lines; manager commission statements (owner only)                                         |
| 9+  | Extras                           | 9a Reports and 9b accounting export built; card payments, field app and WhatsApp still to do                                                                                                                                                   |
| 10a | Expenses                         | 10a built: log with slip photo, monthly expenses, categories                                                                                                                                                                                   |
| 10c | Owner dashboard                  | 10c built: the owner's home page with Billed, Collected, Still outstanding, Expenses, Staff costs and Left over against last month, and a 12 month strip                                                                                       |

Requirements carried forward to later modules:

- ~~**Module 3b (Quotes): client link.** A private link per quote so the client can accept or
  decline.~~ Done in Module 3b (see the Quotes sections below). Extra work asked for later is
  simply a new quote for the same property.
- ~~**Module 6 (Jobs): crew see the agreed scope** for each property, so included work and extras
  are clear on the day.~~ Done in Module 6a: a round's work lines are picked from the property's
  accepted monthly agreement (its included scope rows and monthly lines, plus free lines), and the
  phone shows them as the job's work list, without prices.

## Security and privacy rules (POPIA)

These apply to every module. A module is not finished until it follows all of them.

1. **No secrets in git.** Keys and passwords live in `.env.local` (never committed) and in the
   hosting dashboard. The secret/service key is used on the server only, never in the browser.
2. **No real personal data in git or in development.** Development uses made-up records. Real
   clients are imported through the app.
3. **Tables are private by default.** Row Level Security is switched on for every table, with no
   public access. Only our server code reads or writes.
4. **Check who is asking, every time.** Every server action confirms who is signed in and what they
   may do. Staff roles: OWNER, MANAGER, CREW. A client can only ever see their own records.
5. **Audit trail.** Creating, changing, sending, accepting, paying and signing in are recorded in
   the audit log with who, what and when. The log can be added to, never edited or deleted.
6. **Collect only what is needed**, say why, and record consent where it is required. Clients can
   ask what we hold about them.
7. **Private pages stay out of search engines.** Both apps are `noindex` and disallow all crawlers.
8. **Backups and recovery.** Automatic database backups, and a restore that has actually been tested.
9. **Breach plan.** If personal information is exposed, the Information Regulator and affected
   people must be told. The owner is responsible for registering an Information Officer.

## Staff sign-in (Module 0b)

- Two steps every time: email and password, then a 6-digit code from an authenticator app (TOTP).
  A session without the second step (`aal1`) is refused everywhere; each page and action checks
  this itself, not just the redirect in `proxy.ts`.
- A staff member needs both a sign-in account and an active row in `staff_users`. Having only the
  sign-in account is not enough, and deactivating the row locks them out.
- Failed attempts show one generic message, so nobody can learn which emails have accounts.
- Sign-ins, failures, denials, code failures and sign-outs go to the audit log. Passwords and codes
  are never recorded.
- Accounts are created only by `npm run staff:create` (and later by an owner inside the app).
  Public sign-up is switched off in Supabase.

## Customers (Module 1)

- **Tables:** `customers`, `contacts` and `properties`, with the same hardening as every table
  (Row Level Security on, no public access). Customers and properties are archived, never deleted.
  The only removals are anonymising a customer (below) and removing a contact, which deletes that
  contact row.
- **Customer numbers** (`C-0001` style) come from a database sequence. Gaps are normal: a number
  used inside a rolled-back transaction (for example by the database tests) is not handed out
  again.
- **Roles are enforced in `packages/core/src/customers/`, not in the screens.** OWNER and MANAGER
  see everything; export and anonymise are OWNER only. CREW get a separate view with a fixed list
  of columns in `views.ts` (customer name, property address, map link, access notes). The crew
  list also leaves out leads and archived customers. A new screen cannot leak a field by accident,
  because the crew query never selects the restricted columns.
- **Browser-safe entry `@ace/core/client`.** It holds only validation rules and types. The rule:
  client components never import values from `@ace/core` (that pulls the database code into the
  browser); they import from `@ace/core/client` instead.
- **Audit lines hold field names and ids only, never personal values** (for example "changed:
  email, phone" and the customer id). The reason: the audit log can never be edited, so if it held
  names or emails, anonymising a customer would leave them behind. A save that changes nothing
  writes no audit line.
- **Anonymise** (OWNER only) replaces a customer's personal details and cannot be undone. The owner
  must type the customer number to confirm. It writes the contacts and properties first and the
  customer row last, under a lock on the customer row, so a half-finished run can be retried and an
  edit cannot slip in at the same time. Money amounts are kept. Archived customers can still be
  corrected and stay archived; anonymised customers cannot be changed at all. A guard test,
  `privacy-coverage.test.ts`, fails whenever a new personal column is added to a customer table
  until someone decides how anonymise treats it.
- **CSV import:** at most 2 MB and 2,000 rows. The file is read and previewed first, then confirmed.
  Duplicates (same email, same phone, or same name and address) are skipped. Errors are reported by
  spreadsheet row number and skipped. The file itself is never stored, and the audit line records
  counts only.
- **Small decisions that matter:** the customer page tab bar scrolls sideways on phones; phone
  numbers are stored in `+27` form; emails are stored in lowercase.

### Known limitations and follow-ups

- Removing a contact and archiving a property have no "are you sure" step. Removing a contact
  deletes it for good. Archived properties have no screen to bring them back.
- Exporting a customer is a plain link (a GET request) that writes one audit line each time it is
  opened.
- Attempts that are refused (for example a crew member typing a restricted address) are not written
  to the audit log.
- The database tests need a real development database, so CI does not run them. Run
  `npm run test:db` yourself before merging.
- A CSV with more than about 2 MB of non-English (non-ASCII) text may fail at the confirm step with
  a body-size error.
- Real customer numbers start after the numbers the tests have used up in the development
  database. Use a fresh live database for real data so the numbers start at `C-0001`.
- Add database CHECK constraints for the `+27` phone format and for `status = ARCHIVED` going with
  `archivedAt` being set. This needs a new migration, so it was left out of this module.
- Contacts are hard-deleted. Add a confirm step and switch to a soft delete before quotes reference
  contacts in Module 3.
- The row lock is a touch of `updatedAt`. Switch to `SELECT ... FOR UPDATE` before Module 3 locks
  customers.
- ~~Extend `anonymiseCustomer`, `privacy-coverage.test.ts` and the export to quotes.~~ Done in
  Module 3a. The draft-save and revise paths also refuse an anonymised customer's quote, so
  personal text cannot be written back into one. Still to extend when they exist: invoices and any
  other table that holds customer data, and drive that test from the set of scrubbed fields.
- Imported customers have no per-customer audit row (the import writes one line with counts).
- Portal ids are bound by the signed-in scope in core; staff form ids are still not bound to the
  customer in the URL. The new Invite to portal and Remove access actions look up the contact's real
  customer for the change and the redirect; saving and removing a contact still redirect by the form
  id. Bind them as a follow-up.
- The database tests use some fixed emails and phone numbers, and `test-db.mjs` has no allow-list
  for which database it runs against. Check `.env.local` points at the development database before
  running `npm run test:db`.

### Before real customer data goes in

- [ ] Create a fresh live Supabase project and run `prisma migrate deploy`. Customer numbers then
      start at `C-0001` (the development database numbers were used up by tests).
- [ ] Confirm the region. Cape Town was wanted; check Supabase offers it. If not, record the basis
      for the cross-border transfer under POPIA section 72.
- [ ] Turn on backups and test a restore. Anonymised data stays in backups until they roll off.
- [ ] Re-run the Row Level Security and privilege checks against the live database for both `anon`
      and `authenticated`.
- [ ] Keep sign-up disabled, a minimum password length of 12 or more, leaked-password protection
      on, and the custom email sender.
- [ ] Only the hosting dashboard holds live credentials, never `.env.local`.
- [ ] Imported customers have no consent date. Record the lawful basis (an existing customer
      relationship) or add a consent column to the import before importing real clients.
- [ ] The `services` seed rows are the starting wording; check them in the live app.

## Services (Module 2)

- **Table:** `services`, hardened like every table (Row Level Security on, no public access). Each
  service has a name (unique ignoring case, including switched-off ones), a description (the scope
  wording a client reads on a quote), a kind (`CORE` or `OPTIONAL_EXTRA`) and a display order.
  Services are switched off (archived), never deleted. There is deliberately no price anywhere:
  every client is quoted individually, so a price belongs on a quote line.
- **Seed rows:** seven starting services are inserted by the migration, so a fresh live database
  starts with them. Staff can edit them in the app afterwards.
- **Roles are enforced in `packages/core/src/services/`, not in the screens.** Only OWNER and
  MANAGER can list, add, edit, reorder, switch off or switch on a service. CREW get no access in
  this module, and `/services` sends them to the not-allowed page.
- **Order:** reordering swaps a switched-on service with its neighbour and renumbers the
  switched-on services 1, 2, 3 and so on. Ties (two services added at the same moment) are broken by
  creation time, then by id. A service switched back on goes to the end of the list.
- **Audit lines hold field names and ids only, never the text typed** (`service.created`,
  `service.updated`, `service.moved`, `service.archived`, `service.restored`). A save that changes
  nothing writes nothing.
- **One page, `/services`,** linked from the staff menu for OWNER and MANAGER only. It uses up and
  down buttons (no drag and drop) so it works on a phone, and a "Show switched-off services" toggle.
- **Hand-written SQL:** `services_name_lower_key`, the `*_not_blank` / `*_lowercase` CHECK
  constraints and the RLS/REVOKE statements are hand-written SQL that Prisma does not know about.
  Any generated migration must be read for a DROP of them, and migrations are produced with
  `prisma migrate diff` (schema to schema), not `prisma migrate dev`, against the shared dev
  database.

## Quotes (Module 3a)

- **Tables:** `quote_wording` (one owner-edited row), `quotes`, `quote_scope_items`, `quote_lines`
  and `quote_counters`, hardened like every table (Row Level Security on, no public access). Money
  is whole cents. Issued quotes are never deleted; only a never-issued draft can be deleted.
- **Statuses and rules:**
  - `DRAFT`: editable, saves as you go (a version number stops two devices overwriting each other).
  - `ISSUED`: frozen. Can be marked as sent, accepted, declined, withdrawn or revised.
  - `ACCEPTED`: never edited. Only the owner can reverse it (back to `ISSUED`, with a note).
  - `DECLINED`, `WITHDRAWN`: closed. A revision can still be started from them.
  - `REPLACED`: set only on an `ISSUED` source quote when its revision is issued.
  - Expired is not stored. A quote is expired when it is `ISSUED` and the South African date is
    after its valid-until date. An expired quote cannot be accepted; revise it instead.
  - Only one draft revision may exist in a numbered quote chain at a time.
- **Numbering:** `QUO-year-number` (for example `QUO-2026-0104`), with ` R2`, ` R3` for revisions.
  The number is given when the quote is issued, using one atomic counter statement per year
  (`quote_counters`), so two quotes issued at the same moment never share a number and drafts
  leave no gaps.
- **Frozen content:** at issue the recipient, the property label and address, the scope rows, the
  wording snapshot (tagline, exclusions, the terms that apply, every-visit points, business
  details) and a SHA-256 content hash are stored on the quote. Changing the wording or the services
  later never changes an issued quote. The PDF and the quote page show only this frozen content.
- **Agreement rule:** a property's current monthly agreement is its most recent accepted quote that
  has a monthly priced line. Accepting a new one ends the earlier ones (`quote.agreement_ended`).
  Accepted once-off quotes are listed separately and are never ended. Accepting also makes a lead
  active ("activated by quote acceptance"); a paused or archived customer is flagged, not changed.
  Accept and reverse lock the customer, then the property, then the quote, in that order.
- **Who can do what:** OWNER and MANAGER build, issue, send, accept, decline, withdraw and revise.
  Reversing an acceptance and editing the quote wording (`/settings/quote-wording`) are OWNER only.
  CREW get nothing: every page, action, route and core function checks the role first. The checks
  live in `packages/core/src/quotes/`, not in the screens.
- **Privacy extension:** audit lines hold field names, ids and fixed words only, never typed text.
  Anonymising a customer wipes the personal columns on their quotes (recipient, site, acceptance
  name and note, decline and reversal notes, internal note, accepted IP and browser). Amounts, lines,
  wording and the content hash stay. Anonymised customers' quotes cannot be accepted, declined or
  reversed. The privacy guard test covers every quote column, and the customer export includes the
  customer's quotes.
- **PDF:** generated on the server in the brand look with embedded fonts (see "Branded client PDFs"
  near the end; it first used the built-in Helvetica). The staff route is staff only; clients get
  the same PDF (without their email or phone) from the portal at `/q/<token>/pdf`, which is refused
  for bots and rate limited.
- **Hand-written SQL:** the check constraints, the RLS and REVOKE statements, the unique index on
  the quote number and the seeded `quote_wording` row in the quotes migration are hand-written SQL
  that Prisma does not know about (same note as services). Any generated migration must be read for
  a DROP of them, and migrations are produced with `prisma migrate diff`, not `prisma migrate dev`.
  A second migration removed the two temporary property columns (monthly fee and extras note).

### Known limitations and follow-ups

- ~~Quotes have no client link yet (Phase 3b). Until then staff share the PDF themselves.~~ Done in
  Module 3b (below).
- ~~For Phase 3b: `acceptQuote` is staff-bound ... the client link will need a shared internal accept
  function that takes an actor type.~~ Done in Module 3b: the staff action and the client link both
  call one shared accept function.
- The wording row lists (exclusions, terms, every-visit points) are stored as JSON.
- The customer Activity tab does not list quote events. They appear on the quote itself.
- `quote_lines.description` is staff text and is assumed to be free of personal details. The
  builder shows a short hint under the field, but nothing enforces it.
- Two staff saving the one wording row at the same moment can overwrite each other (it is a single
  settings row).
- The quote number counter is per year and gap-free only inside the issuing transaction.

### Before real customer data goes in

- [ ] Check the standard quote wording, the once-off terms (drafted by Claude from the owner's
      description), the "Every visit on record" points (some promises depend on the Jobs module)
      and the business details on a test quote in the live app.
- [ ] Have the terms read by a legal adviser once.

## Quotes: the private client link (Module 3b)

- **Where the code lives.** `packages/core/src/quotes/public.ts` is the only door the portal uses to
  reach the database. It has five functions: `getPublicQuote`, `recordLinkView`, `acceptViaLink`,
  `declineViaLink` and `checkRateLimit`. None takes a staff `Actor`; the client's acts are recorded
  with actor type `CUSTOMER`. `packages/ui` holds the quote document and the PDF layout, shared by
  both apps so staff and clients see the same thing. The portal pages are under
  `apps/portal/src/app/q/[token]`.
- **The portal's own database login.** The portal connects as the low-privilege role `ace_portal`,
  created by the migration `20261121120000_client_link` (no login until the owner sets a password).
  The migration lists exactly what it may read and write: a few columns of quotes, customers and
  properties, the quote lines and scope rows, insert-only on the audit log, and the rate-limit table.
  In Module 3b it could not read contacts, staff, services, the internal note, other customers' details
  or the audit history; Module 4 added a short, exact list of columns (see the Module 4 section) and
  it still cannot read staff, services, wording, settings, the internal note or the audit history.
  Every database call in the public path names its columns (`select`), so it works with those
  column-level grants. In production the portal exits at start-up when `PORTAL_DATABASE_URL`,
  `RESEND_API_KEY`, `EMAIL_FROM` or `PORTAL_URL` is not set (`apps/portal/src/instrumentation.ts`,
  fixed messages, never a value); in development it falls back to `DATABASE_URL`.
- **The link.** Each issued quote gets a random 256-bit code, shown to staff as a link
  (`<PORTAL_URL>/q/<code>`) they can copy, revoke or replace. Unknown, revoked and wrong codes all
  give the same not-found page. Pages are `noindex`, `no-store` and send no referrer. Link previews,
  crawlers and clients that send no browser string get a bare page, are not counted as a view and
  get no PDF.
- **Privacy.** The rate limiter keeps only a SHA-256 hash of the visitor's address. The client's
  address and browser are stored only on the acceptance record (scrubbed when the customer is
  anonymised, along with the link code) and never in the audit log. Audit lines hold fixed words
  and counts only, never the typed name.

### Known limitations and follow-ups

- There is no alert when a client accepts. Staff look at the Quotes list (status Accepted) and the
  "last viewed" time on the quote.
- A forwarded link works for whoever holds it. The typed name and the recorded address show who
  accepted.
- Over the rate limit, the page shows a "Too many requests" notice (HTTP 200, because a Next.js page
  cannot set its own status), while the PDF route returns a real HTTP 429.
- The client's address is taken from the first `x-forwarded-for` entry. That is only trustworthy on
  a host that overwrites the header (Vercel does). Check this when choosing the live host.
- ~~The customer data export includes the live link code.~~ Done: `exportCustomerData` leaves
  `linkToken` out of the quote rows it returns.
- The portal has no automated browser tests. The real-browser check is done by hand, as listed in
  the Module 3b spec.

### Before real customer data goes in

- [ ] Give the portal its own database login: in the live database run
      `ALTER ROLE ace_portal WITH LOGIN PASSWORD '<a new long random password>'` (type it yourself,
      never in chat or git), then set `PORTAL_DATABASE_URL` for the portal app to that role's pooled
      connection string. The portal will not start in production without it.
- [ ] Set `PORTAL_URL` for the staff app to the portal's public address (Module 4 also needs it in the
      portal app: see its checklist below). The staff app builds the client link from it, and in
      production it refuses to build one without it.
- [ ] Confirm the live host overwrites `x-forwarded-for` (see the limitation above).

## Client portal, sign-in and managing agencies (Module 4)

- **Where the code lives.** `packages/core/src/portal/`. Portal-facing functions (sign-in, session,
  welcome, quotes, home) take a `PortalScope`, never a staff `Actor`, and are exported only from
  `@ace/core/portal`. Staff functions (managing-agency links, Invite to portal, Remove access) take
  `(store, actor, ...)`, check the role first and are exported from `@ace/core`. The portal pages are
  `apps/portal/src/app/{sign-in,welcome,quotes}` and the home page (`page.tsx`); the accept and decline
  forms are shared with the private link page (`apps/portal/src/components/quote-forms`). The staff
  screens are the Managed by panel and Complexes managed list on the customer page, the Portal panel on
  each contact (Invite to portal, Remove access), and the portal facts and history names on the quote.
- **Sign-in.** The client types their email and gets a 6-digit code by email (valid 10 minutes, single
  use, stored only as a salted hash, dead after 5 wrong tries). A correct code starts a session: a
  random token in the cookie, stored in the database only as a SHA-256 hash, valid 30 days from last
  use and 90 days at most. The cookie is `__Host-ace-portal` in production (plain `ace-portal` over
  http in development). Code requests are limited to 3 per email per hour, 10 per email per day and
  10 per visitor per hour (hashed values in the rate-limit table; windows are kept two days before
  cleanup), and each code allows 5 tries. The reply never says whether an email is on file. This is not
  Supabase Auth: client logins live in their own tables (`portal_codes`, `portal_sessions`) and are
  completely separate from staff accounts.
- **The welcome page.** First sign-in only: name, phone, the billing address of the contact's own
  customer, and the POPIA consent. There are deliberately no property access or gate notes anywhere
  in the portal (owner decision): staff keep entering those in the Customers module.
- **What clients see.** Their quotes (issued, accepted, declined) and the PDF. They can accept or
  decline an open quote. Accepting uses the same shared acceptance routine as staff and the private
  link, with method `CLIENT_PORTAL` and the accepting contact recorded (`acceptedByContactId`).
- **The visible set.** Every request recomputes, from live data, the contacts with that email and
  portal access (customer not archived or anonymised), their customers, and the customers those
  manage (one level). Every query is restricted to that set, inside the query itself, never only
  in a check before it. Removing access, archiving or anonymising ends a session at once; moving a
  complex to another agency moves its visibility at once.
- **Managing agencies.** A complex is its own customer with an optional Managed by link to its agency
  and a Bills go to switch. The agency sees a My complexes page. One level only: a managed customer
  cannot be an agency, a customer that manages others cannot be managed, and an agency that still
  manages complexes cannot be anonymised.
- **Access.** After any acceptance commits (staff, link or portal), the quote customer's contacts who
  receive quotes, have an email and were never invited get access and a welcome email (sent with
  `after()`; an email failure never undoes the acceptance). Staff can Invite to portal (also re-sends)
  and Remove access. A removed contact is never silently re-granted. Changing a contact's email
  switches its portal access off and clears the welcome (the invitation date is kept, so nothing
  re-grants it); staff use Invite to portal for the new address.
- **Email.** `sendEmail` posts to Resend's HTTP API (no extra package). Without a key: printed to the
  server console when NODE_ENV is development or test (read the sign-in code there), and a loud
  failure for any other value. In production the portal refuses to start without `RESEND_API_KEY`,
  `EMAIL_FROM` and `PORTAL_URL`.
- **The portal's database login** (`ace_portal`) gained exactly the column grants listed in the
  migration `20261123120000_client_portal`, frozen by the exact-privileges catalogue test
  (`packages/core/src/quotes/portal-role.db.test.ts`). It still cannot read property access notes,
  staff, services, wording, settings or the audit history.
- **Privacy.** Codes and session tokens are stored only as hashes. Email addresses in the rate-limit
  table are hashed. Audit lines hold fixed words and ids only. Anonymising a customer ends its
  sign-ins and removes its codes and sessions. Sign-in pages and signed-in pages are `noindex` and
  `no-store` (headers in `apps/portal/next.config.ts`).

### Known limitations and follow-ups

- No alert to staff when a client signs in or accepts; staff look at the Quotes list and "last signed
  in" on the contact.
- Anyone who controls the inbox can sign in; there is no second factor for clients, by design.
- The billing address on the welcome page belongs to the customer, so it is shared with every contact
  of that customer.
- A sign-in request that is sent (SENT) and one with no match (NO_MATCH) differ by a few milliseconds
  of database work. Accepted.
- The rate limits use fixed windows (hour windows, and a UTC-day window for the daily email cap), so up
  to double the limit (up to 20 code requests around midnight UTC) can get through across a window
  boundary. A per-email cap also means someone can keep one email at its daily cap by spacing requests
  (3 per hour over 4 hours); that is inherent to a per-email limit, and the hourly and visitor limits
  slow it down.
- The signed-in header rules in `apps/portal/next.config.ts` are an allow-list: any NEW signed-in route
  must be added there, or it goes out without `no-store` and `noindex`.
- The `__Host-` cookie set and clear could not be tested over http. Check them on the first https
  deployment.
- `verifySignInCode` must be called with the pool client, not inside a transaction (it opens its own
  transaction and its first steps must be committed on their own).
- An agency's acceptance on behalf of a complex records the person and the agency; the complex's own
  contacts are not told.
- Over the page view limit, a page shows a "Too many requests" notice with HTTP 200 (a Next.js page
  cannot set its own status), while the PDF route returns a real 429. Sign-in pages show their own
  "too many" message.

### Before real customer data goes in

- [ ] Set up a Resend account and verify the `acegardens.co.za` domain (SPF and DKIM DNS records). Put
      `RESEND_API_KEY` and `EMAIL_FROM` in the hosting settings for BOTH apps (the staff app sends the
      welcome on Invite to portal). Never in git or chat.
- [ ] Set `PORTAL_URL` for BOTH apps to the portal's public address (the welcome email links to
      `<PORTAL_URL>/sign-in`; production refuses to build links without it).
- [ ] The Module 3b items still apply: the `ace_portal` login password and `PORTAL_DATABASE_URL`, and
      the `x-forwarded-for` check on the live host.
- [ ] In a real browser, check sign-in over https: the code arrives, the `__Host-ace-portal` cookie
      is set, stays after a page reload, and is cleared by Sign out.
- [ ] Send one real sign-in email to an inbox you control and check it arrives (not in spam) and the
      code works.

## Invoices, payments and statements (Module 5a, staff side)

- **Where the code lives.** `packages/core/src/invoices/`: small pure files with their own tests (`dates.ts`
  for run month, service month, due dates and part months; `money.ts` for totals, balances, statuses and
  allocation suggestions; `reference.ts`; `statement-math.ts`; `schemas.ts`), the shared helpers (`store.ts`:
  locks, allocated sums, audit lines) and the staff functions (`settings.ts`, `drafts.ts`, `run.ts`,
  `issue.ts`, `payments.ts`, `reports.ts`, `statements.ts`, `document.ts`, `emails.ts`, `activity.ts`), each
  taking `(store, actor, ...)` with the role check first. Changing Invoice settings is owner only; everything
  else is owner and manager; crew never see invoices. The screens are `/invoices`, `/payments`,
  `/payments/reports`, `/statements`, `/settings/invoices` and the Invoices tab on the customer page.
- **Pre or Post.** Each customer has a Billing timing switch (default Pre). The run in month M bills Pre
  clients for month M+1 (due the last day of M) and Post clients for month M (due the 25th of M). The run
  month can be any month from 12 months back up to next month.
- **The run.** "Create this month's invoices" makes one DRAFT per customer that has a monthly agreement in
  force (leads, paused, archived and anonymised customers are skipped), each customer in its own
  transaction. Lines come from the accepted quote (priced monthly lines and chosen monthly options, labelled
  with the property). The agreement billed for a property is the one in force for the month: the old price
  carries on until the month the replacement quote starts, and that whole month is billed at the new price.
  Only a property's first agreement is charged by days when it starts after the 1st. Each overdue issued
  invoice with a balance and no fee yet gets a suggested late payment fee line (amount in settings, 0
  switches it off). Running it twice makes no duplicates (a partial unique index guards it). It is one
  function, so a later automatic switch can call it.
- **Catch-up invoices (often a part month).** A client who accepts after the regular run for a month was
  due (Pre: the 20th of the month before; Post: the 20th of the month) is billed for that month by no run.
  `catchup.ts` makes a DRAFT for each month M that is last month, this month or next month where: the run
  date for M has come; an agreement in force for M (the run's own rules, replacements included) with
  something priced was accepted (South African date) on or after that run date; and the customer is
  active and has no live monthly invoice for M. The lines are what the run would build for M, with no late
  fees: only a first agreement starting after the 1st of M is charged by days, a replacement is billed for
  the whole month at its new price. Example: Pre, accepted 25 Nov, first service 27 Nov: a November part
  month and a full December at once (January is the December run's). Older months are never caught up. It
  is due a week from today or on the normal due date if later, never more than a week after that month ends
  and never before today. It happens when staff record an acceptance in the staff app (after the acceptance
  has committed; a failure never undoes the acceptance), from the box "N clients need a part-month invoice"
  on the Invoices page (for clients who accepted in the portal or on the client link), and after every
  "Create this month's invoices"; the run pressed later skips a month already caught up. The portal never
  creates invoices: its database login can only read the invoice tables and add payment reports (Module 5b). A monthly draft whose month
  before has no live invoice (for example after a switch from Post to Pre) carries the warning "No invoice
  exists for <month>".
- **Issue.** Gives the number `INV-<year>-<0001>` from an atomic yearly counter, freezes the recipient (the
  bill-to customer: the agency when the complex's bills go to it), ACE's bank and company details
  (including the address) and the total, and stores a fingerprint (`contentHash`). "Issue all drafts" does
  at most 50 drafts per press in the staff app. The email (one per address of the payer's contacts who
  receive invoices, every PDF of that issue attached, split into several emails above 20 files or 15 MB) is
  sent after the response with `after()`; a failure never undoes the issue, is noted on the invoice and in
  its history, and Resend email sends it again. Only Draft, Issued and Void are stored; Unpaid, Part paid,
  Paid and Overdue are worked out from the balance and the due date (South African time).
- **Payments.** EFT only. Staff record the date, amount, bank reference and note, and allocate to the payer's
  issued invoices. Core never allocates by itself: the payment form has a "Fill oldest first" button that
  spreads the amount, and staff can change every box. Money not allocated is credit on account. A voided
  payment keeps its allocations as history but they stop counting. An invoice with live allocations cannot
  be voided.
- **Lock order** everywhere: customers (smaller id first), then invoices (by id), then the payment, then the
  payment report; every write re-reads and re-checks after the locks.
- **Reported payments.** The portal's "I have paid" (Module 5b) adds a waiting report here. Staff
  confirm (this records the payment in the same step) or dismiss.
- **Statements** are worked out on demand for the paying customer and a period (opening balance, invoices,
  payments, closing balance, credit, what is still owed, and a per-complex breakdown for an agency), on
  screen and as a PDF. Allocations have no date of their own, so each one counts from the date its payment
  arrived: a statement printed again after money was allocated later can differ from the earlier print.
- **Documents.** Invoice and statement screens and PDFs are built from one document object (`document.ts`),
  which carries the frozen company address and the logo's version. The logo picture is added by the app
  (see Company profile below).
- **Privacy.** Anonymising a customer keeps invoice numbers, dates, amounts and allocations, clears the frozen
  recipient, void reasons, payment references and notes and report references, replaces line wording with a
  fixed word, and deletes its drafts. The export includes its invoices, payments and reports (without ACE's
  bank snapshot). Audit lines hold ids, counts and fixed words only. The portal's database login reads only
  the invoice columns Module 5b lists (see that section).
- **Database tests** run three files at a time by default (`packages/core/scripts/test-db.mjs`;
  `ACE_DB_TEST_WORKERS` from 2 to 8 sets another number, 1 runs one file at a time): files that issue quote
  or invoice numbers hold the counter row lock for a whole rolled-back test, and with many files at once
  they can time out. If a counter-row timeout appears, run that file alone.

### Known limitations and follow-ups

- Annual escalation is manual: revise the accepted quote or edit the drafts.
- Only void-and-reissue corrects an issued invoice; there are no credit notes.
- The run skips a client who is paused when it runs but cannot know about a pause part way through the
  month; the owner reviews the drafts.
- Only last month, this month and next month are caught up (see Catch-up invoices); an older month is not
  charged automatically. A new property whose agreement is accepted after the run, for a client that already
  has that month's invoice (from its other properties), is not caught up: only one monthly invoice per
  client and month is allowed, so the box cannot list it. Its days in that month (often a part month) are
  billed by nobody: staff add a line for them to that invoice (if still a draft) or to the next draft by
  hand.
- The late fee suggestion on a draft looks at the overdue invoices of the customer being invoiced (the
  complex), not at everything its agency owes. The owner reviews the fee line.
- Statements are on demand only and are not emailed; credit on account is shown but never refunded or
  applied automatically.
- There is no fully automatic run on the 20th yet (the run is one function, ready for a switch).
- An anonymised customer's invoices and payments are frozen: they cannot be voided, allocated or issued
  against. The fingerprint (`contentHash`) of an anonymised invoice no longer matches its contents, so a
  future "verify" feature must treat those invoices as unverifiable. A payment reference or note typed for
  an agency may still name an anonymised complex (kept on purpose).
- The Invoices list works out the Not yet due, Overdue and Paid filters in the database over every issued
  invoice (no cap), then pages the matches. The reported payments list shows the newest 200.
- A payment report for an invoice that was voided later can still be confirmed (the money becomes credit).
- Emails are sent one after the other inside `after()`, so a very large batch could outlast the hosting
  time limit; this is why Issue all stops at 50 per press. The invoice page shows whether an invoice was
  emailed, and Resend email sends it again.

### Before real customer data goes in

- [ ] The owner enters ACE's bank details (bank, account holder, account number, branch code, account type)
      in Invoice settings before the first issue. Check the once-off due days (14) and the late fee (R100).
- [ ] The owner uploads the company logo and enters the company address in Company profile (documents
      issued before the address is entered keep none).
- [ ] The Module 4 email checklist applies: Resend domain, `RESEND_API_KEY` and `EMAIL_FROM` in the hosting
      settings of the staff app (it sends the invoices).
- [ ] Send one real invoice email with its PDF to an inbox you control and check it arrives (not in spam)
      and the PDF opens.
- [ ] Open one invoice PDF and one quote PDF made after that and check that both show the logo and the
      company address.

## Portal invoices, I have paid and WhatsApp links (Module 5b)

- **Where the code lives.** Portal side, `packages/core/src/portal/`: `invoices.ts` (the invoice list, the
  invoice page, statements), `report-payment.ts` ("I have paid") and `invoice-link.ts` (the private link). They
  take a `PortalScope`, never a staff `Actor`, and are exported only from `@ace/core/portal`. Staff side,
  `packages/core/src/invoices/`: `links.ts` (make and cancel links, owner and manager) and `whatsapp.ts` (pure
  helpers: the number, the message, the `wa.me` address). The portal pages are `apps/portal/src/app/invoices`
  (the list, `[id]`, and its `pdf` route), `statements` (the page and `[customerId]/pdf`) and `i/[token]` (the
  private invoice page and its `pdf` route). In the staff app: the Send on WhatsApp block on the invoice page
  (`invoices/[id]/whatsapp-block.tsx`, with the actions in `invoices/actions.ts`), the "OK to message on
  WhatsApp" tick on the contact form, the Alert email box in Invoice settings and the waiting count on the
  Payments menu item (`countWaitingReports`).
- **Who sees which invoices.** Issued and void invoices only, never drafts. A person sees an invoice when its
  work customer is one of their own customers, or when one of their own customers pays it (the payer always
  sees what it pays), or when the work was for a complex they manage through an agency and the invoice's
  bill-to is in their scope. The last part matters when a complex moves to another agency: the old agency
  keeps the invoices it pays for, and the new agency does not see invoices billed to the old one. The rule is
  `portalInvoiceVisibility` in `portal/invoices.ts`, put inside every query. Anything outside it looks like a
  missing page. A void invoice is shown to a client as Cancelled, never "Void".
- **Who can say they have paid, and who sees statements.** Only the paying party: a person with a contact of
  their own at the invoice's bill-to customer. A complex's trustees see its invoices but cannot report a
  payment and never see an agency's statement. The Statements page lists only the person's own customers that
  are the bill-to of at least one issued invoice, and a statement is refused for any other customer.
- **I have paid.** The client enters the date paid and their bank reference (at most 60 characters, text
  only). Allowed only on an issued invoice with a balance, one waiting report per invoice (a database index
  backs this up for two taps at once), a date that is not in the future (South African date) and not before the
  invoice date. Every try counts against a limit of 10 per person per 10 minutes. The report, a fixed audit
  line (actor type customer, invoice id only, never the reference) and the lock on the bill-to customer are one
  transaction. Staff then confirm or dismiss on the existing Reported payments screen.
- **The portal's database login** (`ace_portal`) gained exactly the column grants in the migration
  `20261128120000_invoices_portal`, frozen by the exact-privileges catalogue test
  (`packages/core/src/quotes/portal-role.db.test.ts`):
  - `invoices`: read `id`, `customerId`, `billToCustomerId`, `kind`, `serviceMonth`, `status`, `numberYear`,
    `numberSeq`, `issuedAt`, `dueDate`, `totalCents`, `recipientName`, `recipientAddress`, `bankSnapshot` and
    `voidedAt`. The policy is `status <> 'DRAFT'`, so a draft is unreadable even if a query forgets its own filter. It cannot read
    `contentHash`, staff ids, the void reason or the email status.
  - `invoice_lines`: read `id`, `invoiceId`, `sortOrder`, `kind`, `description` and `amountCents`, and
    `payment_allocations`: read `id`, `invoiceId`, `paymentId` and `amountCents`. Their policies allow a row only when its invoice is visible
    through the invoices policy above, so a draft's lines and allocations are unreadable too.
  - `payments`: read `id`, `payerCustomerId`, `receivedOn`, `amountCents` and `voidedAt`. The payment reference, note and
    void reason are not granted, so a client can never read what staff typed there (a statement shows
    "Payment received" with the references of the invoices it paid).
  - `payment_reports`: read `id`, `invoiceId`, `status`, `paidOn` and `createdAt`; insert `id`, `invoiceId`,
    `reportedByContactId`, `paidOn`, `reference`, `status` and `createdAt`. The insert policy accepts only a WAITING report
    for an ISSUED invoice, so the portal can never add a confirmed or dismissed report or one for a draft or
    void invoice, and it has no right to `resolvedAt` or `resolvedById`.
  - `invoice_links`: read `id`, `invoiceId`, `tokenHash`, `expiresAt`, `revokedAt`, `firstViewedAt` and
    `lastViewedAt`, and update only `firstViewedAt` and `lastViewedAt`. Table access for `anon` and `authenticated` is revoked.
  - `invoice_settings`: read `id` and `alertEmail` only (the bank details, late fee and due days stay hidden).
    `customers`: read `number` added. `contacts.whatsappOk` is not readable. The portal never writes invoices,
    lines, payments, allocations or settings.
  - Apart from the invoice and allocation policies above, the policies are `USING (true)`: every portal query
    must carry its own scope in its WHERE clause (the Module 4 rule).
  - The same migration adds `contacts.whatsappOk` (default off), `invoice_settings.alertEmail` (empty or a
    lowercase address), the `invoice_links` table, and on `payment_reports` the one-waiting-per-invoice index, a
    paid date not before 2000 and a reference of at most 100 characters.
- **The one deliberate unscoped read.** A statement needs ACE's bank and business details, and the portal cannot
  read the live settings. So `getPortalStatement` reads only the `bankSnapshot` column of the newest few issued
  invoices of any customer and uses the first one that parses. That copy holds only ACE's own details. Until
  the first invoice is issued there is no statement.
- **The private invoice link.** Staff press Send on WhatsApp and the app makes a random 256-bit token (43
  characters, the same generator as quote links). Only its SHA-256 hash is stored in `invoice_links`; the
  token is shown once, goes only into the message and is never stored, logged or audited. A link works for 60
  days and then stops. It can be made only for an issued invoice (never a draft or void one), while the
  bill-to customer is not archived or anonymised and the work customer is not anonymised. Several links per invoice may exist (an earlier
  message keeps working), at most 10 active at once: making an 11th revokes the oldest. Staff can Cancel all
  links, and every make and cancel writes an audit line with ids and counts only. The page `/i/<token>` needs
  no sign-in and shows the same document and PDF as the signed-in page, with the frozen recipient and bank
  details. It never offers I have paid or statements: it says to sign in for those. Unknown, expired,
  revoked, anonymised and wrong tokens all give the same not-found page. If the invoice is later voided, the
  link still works and shows Cancelled. Link previews, crawlers and clients with no browser string get a bare
  page and are not counted as a view (the same visitor check as the quote link). The page and PDF share the
  quote links' rate limit (120 views per visitor per 10 minutes, hashed address only), are `noindex`,
  `no-store` and send no referrer (`apps/portal/next.config.ts`; the `/invoices` and `/statements` paths are
  in the signed-in allow-list there).
- **WhatsApp, staff taps send.** On an issued invoice with something owing, staff pick a contact of the
  bill-to customer and press Send on WhatsApp. The server checks again that the contact has the WhatsApp tick
  and a usable South African cell number (`+27`, first digit after it 6, 7 or 8), makes a link, builds a plain
  message (at most 600 characters, the link always whole, no em dashes) and returns only the
  `https://wa.me/<digits>?text=...` address, which the browser opens in a new tab; the staff member presses
  send in WhatsApp. The tab is opened inside the tap so browsers allow it; if a pop-up blocker stops it, a
  plain link is shown instead. Nothing is sent by the system: **no automatic sending**. An automatic WhatsApp
  Business API sender (a Meta business account, approved templates, running costs) would be a separate future
  decision; the code is arranged so it could replace the tap. The message, number and token are never logged
  or audited. The consent tick `whatsappOk` (default off) is on each contact, needs a cell number to be saved,
  and is left off by CSV import.
- **The alert email.** After a client report commits, `reportPayment` returns `alertTo` (the Alert email from
  Invoice settings, or nothing when it is empty) and the portal action sends one email with `after()`. Core
  sends nothing itself. The subject and text are fixed and hold no name, amount, reference or link
  (`paymentReportAlertEmail`). A failed email is logged with fixed words only and never undoes or blocks the
  report; the waiting count on the staff Payments menu item is the backstop. The Alert email box is in Invoice
  settings and only the owner can change it.
- **Anonymise.** Anonymising a customer deletes the private links of every invoice billed to or for it (their
  hashes are credentials, not data), so an old WhatsApp link stops working at once. The export reports only how
  many links exist. Payment report references were already scrubbed in 5a. `whatsappOk` is kept (a yes/no
  setting that says nothing once the name and phone are gone).
- **A rule for every portal write.** Prisma returns every column after a `create` or `update` unless told
  otherwise, and the portal role may read only some columns, so such a write fails with "permission denied".
  Every portal `create` and `update` must name a `select` of granted columns (the report insert uses
  `select: { id: true }`; link views use conditional `updateMany`, which returns only a count).

### Known limits and follow-ups

- "Viewed by client" is only a hint. Preview bots are ignored, but the bot list (`quotes/bots.ts`, shared with
  the quote link) does not know every scanner: some mail or security scanners (for example Outlook link
  checkers or GoogleOther) may still count as a view. Extend that list if it matters.
- A forwarded link works for whoever holds it, until it expires or staff cancel it. It shows the invoice with the
  bank details but cannot report a payment.
- Statements take their bank details from the newest issued invoice, not the live settings. After the owner
  changes the bank details, statements show the new details once a new invoice has been issued.
- The staff statement and the portal statement each turn invoices and payments into the shared
  `buildStatementData` input in their own code. A change to how one maps them must be copied to the other (a
  shared mapping helper was left for later).
- The portal invoice list is 50 per page with no filters, and a statement reads every invoice and payment of the
  paying customer with no cap (the period only limits what is shown, at most about three years). Fine for
  today's volumes; add paging or a cap if one client grows very large.
- One level of agency only (as in Module 4): a complex's agency sees it, nobody above the agency does.
- A `toWhatsAppNumber` check accepts any `+27` number starting 6, 7 or 8, so toll-free `080`, `086` and `087`
  numbers pass as mobile. Staff should check the number on the contact.
- The link page records the view before it draws the page, so a slow database write slightly delays the
  page. A failure is logged with fixed words and never stops the client reading the invoice.
- The Alert email is not retried if Resend is down. Staff will still see the count on Payments.
- The portal has no automated browser tests. The real-browser check of Module 5b (staff WhatsApp block,
  private link page, sign-in, invoices, statements, I have paid, trustee against agency, phone width) is done
  by hand and was still pending when this was written.

### Before real customer data goes in

- [ ] Enter the Alert email in Invoice settings (owner), an address that someone reads.
- [ ] Tick OK to message on WhatsApp only for contacts who agreed to it, and make sure their cell number is on
      the contact. The tick cannot be saved without a number.
- [ ] Set `PORTAL_URL` for the staff app to the portal's real public address. It must be `https`, not
      `localhost` and not a bare IP address, or the staff app refuses to make a link. (The portal app needs it
      too, from Module 4.)
- [ ] Send one WhatsApp link to a real phone: the message reads well, the link opens the invoice without a
      sign-in, the PDF opens, and the staff invoice page then shows the link as viewed.
- [ ] The Module 3b and 4 items still apply: the `ace_portal` login password and `PORTAL_DATABASE_URL`, and
      Resend (`RESEND_API_KEY`, `EMAIL_FROM`, and the verified domain) in the settings of BOTH apps, because the
      portal app now sends the alert email. The 5b grants are in the migration
      `20261128120000_invoices_portal`, so `prisma migrate deploy` on the live database applies them.
- [ ] Sign in to the portal with a test client, report a payment, check the alert email arrives and that
      staff can confirm it from Payments, Reported payments.

## Company profile (logo and address)

- **Where the code lives.** `packages/core/src/company/` (`logo.ts` checks the picture, `profile.ts` holds the
  staff functions and the logo reads, `address.ts` and `format.ts` the address). The owner uses
  `/settings/company` (owner only; the menu shows it to the owner). The staff app serves the picture at
  `/company-logo` (owner and manager, private cache) and the portal at its own `/company-logo` (public and
  cacheable: a logo is not secret and the private quote link has no sign-in). Both add a `?v=<version>`
  address so a replaced logo shows at once.
- **The logo** is kept in its own one-row table, `company_logo` (migration
  `20261127150000_company_profile`), apart from `organisation_settings` so the bytes are never read by
  accident. PNG or JPEG only, at most 500 KB, 32 to 4000 pixels wide and high. The type is decided from the
  file's own first bytes, never the file name, and a damaged-file check refuses a picture that is cut off
  (a PNG without its end chunk, a JPEG without its end marker). No SVG. The database refuses anything else
  too. The `ace_portal` login may read only that table's columns (the one addition to the frozen portal
  grants catalogue); it still has no access to `organisation_settings`.
- **Live logo, frozen address.** The logo is read live: an old invoice printed again after the logo changed
  shows the new logo. The company address and details (and the bank details) are frozen on each invoice when
  it is issued and in each quote's wording when it is issued, so an older document keeps the address it was
  issued with, and one issued before an address was entered has none. A blank address is left out of the
  fingerprint, so documents issued without one hash as they did before.
- **PDFs.** The document objects carry the address (invoices and statements also the logo's version),
  never the picture. The app reads the logo bytes separately for each PDF (`getLogoForPdf` for staff,
  `getLogoForClientPdf` from `@ace/core/portal` for the portal) and hands them to the PDF layout. The invoice
  emails use the same logo in their attached PDFs. If the logo cannot be read or breaks the PDF, the PDF is
  made again without a logo (only fixed words are logged), so a bad logo never stops an invoice, statement
  or quote PDF. Emails themselves stay plain text.
- **Privacy and audit.** The address and logo are business details, not personal data. Audit lines
  (`company.logo_set`, `company.logo_removed`, `company.address_changed`) hold the picture type and size or
  the names of the changed fields, never the address or the picture.
- **Company details** (legal and trading name, registration number, phone, email, website) are shown on the
  page for reference. The registration number, phone, email and website are still edited in Quote
  wording; the two names cannot be changed in the app.

### Known limitations and follow-ups

- A phone photo's rotation flag (EXIF) is not applied, and a lossless JPEG is refused: save the logo again
  as a plain PNG or JPEG.
- A file with extra bytes after the end of the picture is refused as damaged; saving it again fixes it.

## Jobs, rounds and job reports (Module 6a)

- **Where the code lives.** `packages/core/src/jobs/` (barrel `index.ts`): `teams.ts`, `units.ts` (the complex
  switch and unit numbers, at most 500 per property), `rounds.ts`, `schedule.ts` (pure date rules), `sync.ts` (the
  visit refresh), `visits.ts` (the week board, changes to single visits, extra and once-off jobs, the Missed list),
  `field-sessions.ts` and `access.ts` (hand-overs and who may touch a job), `work.ts` (the day list and doing a
  job), `photos.ts`, `photo-rules.ts`, `jpeg.ts` and `storage.ts` (photos), `report.ts` and `delivery.ts` (the
  report and its email), `links.ts` and `whatsapp.ts` (private report links), `settings.ts` and `cleanup.ts`
  (keeping and removing photos), `anonymise.ts`, and `config.ts` (the bucket name, the shared secret and the staff
  app address). Functions with no access check of their own (`syncVisits`, `requireVisitAccess`, `mintReportLink`,
  `jobReportRecipients`, `applyRetention` and others) are deliberately not in the barrel; the comments in
  `index.ts` name them. Portal side, `packages/core/src/portal/`: `report-link.ts` (the link check and the report
  read; no scope, the token is the authority) and `report-media.ts` (fetching a photo from the staff app). Staff
  app: `(staff)/jobs/` (the week board, `teams`, `missed`, `new`, `properties/[propertyId]` for rounds and units,
  and `visits/[visitId]`, the office job page with its `pdf` route), `(staff)/settings/jobs/` (owner),
  `app/day/` (the phone screens: the day list, `handover` and `[visitId]`), `app/api/day/` (photo upload, delete
  and read) and `app/api/report-media/[photoId]`. Portal: `apps/portal/src/app/r/[token]/` (the page, `pdf` and
  `photo/[photoId]`). Migration `20261205120000_jobs`.
- **Who can do what.** Teams, rounds, units, the week board, the Missed list, hand-overs, the office job page,
  report links and corrections: owner and manager, checked in core (`assertRole(actor, MANAGEMENT)`). Job settings
  and Clean up now: owner only. Crew: of the job screens, only My day, for a team they are linked to as an
  unarchived member, today only. Nothing the day screens read holds prices, invoices, payments, quotes or contact lists.
- **Rounds and the visit refresh.** A round belongs to a property: a name, its work lines (picked from the
  property's current accepted monthly agreement, plus free lines), a team, a frequency (weekly, every 2 weeks,
  monthly, every 3 months, every 6 months, yearly), a start date and a position in the day. Rounds are ended, never
  deleted. `syncVisits` keeps the visits for the next 28 days (`VISIT_HORIZON_DAYS`): each date of a running round
  (customer in use, property in use, an accepted monthly agreement in force) gets a visit, and rounds of one
  property, team and date share one visit. A round that stops running comes off its unstarted visits from today
  on, and an archived customer's unstarted extra jobs are cancelled. Started, finished and past visits are never
  touched, and a date is never made twice. There is no background scheduler: the refresh runs when a round is
  created or changed, when the week board is opened and when a day list for today or later is opened. Ending a
  round takes it off its unstarted visits from today on at once.
  Changing one visit (move, reorder, skip, extra job) never changes its round. A missed visit stays on the Missed
  list for 90 days unless it is rescheduled; a visit nobody recorded (from before today and still planned or in
  progress) stays on the list with no age limit until it is recorded. Reschedule makes a new visit linked to the
  missed one.
- **Hand-over.** On a phone, an owner or manager opens My day, Hand over, and picks a team and a member.
  `handOverAction` ends any hand-over the phone still holds, starts a field session (`startFieldSession`), signs
  this phone only out of the staff sign-in (`signOut({ scope: "local" })`; if that fails, the new hand-over is
  ended again and nothing changes), then stores the token in the field cookie. The token is 256-bit random, shown
  once for the cookie and stored only as a SHA-256 hash; it is never logged, audited or put in an address. The
  cookie is `__Host-ace-field` in production (`ace-field` over http in development), HTTP-only, SameSite Lax,
  Secure in production, and expires with the hand-over (`apps/admin/src/lib/field-cookie.ts`).
- **When field mode ends.** At the next South African midnight (`nextMidnightSA`), or when an owner or manager
  presses End hand-over under Jobs, Teams, Open hand-overs. Leaving early on the phone needs an owner or manager
  to sign in on it: that sign-in ends the hand-over behind the cookie and removes the cookie
  (`endHandOverOnThisPhone`); a crew sign-in changes nothing.
- **What a handed-over phone can reach.** Only the day screens. `lib/job-actor.ts` reads the field cookie on every
  request, and a working field cookie wins even over a staff sign-in. Every other staff page uses `requireStaff()`,
  which never looks at the field cookie, so the phone is treated as signed out there. The day layout has no staff
  header or links. In core, `requireVisitAccess` reads the field session again from the database (not ended, not
  expired, for today, member and team unarchived) and requires the visit's team and date to match it; crew get the
  same rule through their team membership. Every field action re-checks the session, the team and the visit date:
  once more after it takes the visit lock (`recheckVisitAccess`), so a visit the office moved to another team or
  day, or a hand-over ended, while the phone waited is refused and nothing is written. Every refusal for a field
  phone or crew, and an unknown visit for anyone, is the same sentence, "That job could not be found.", so the
  answer never tells which check failed.
- **The proxy and `/api/day`.** The proxy lets `/day`, `/api/day/...` and `/api/report-media/...` through
  without the sign-in redirect (`lib/proxy-paths.ts`), and `/api/day/` is left out of the proxy matcher
  altogether, so a photo upload's body is not copied into memory by the proxy (and cut by its body limit) before
  the route's own 1.4 MB check. Every one of those pages and handlers works out who is asking itself, on every
  request (`getJobActor` for pages and actions, `findJobActor` for `/api/day`); the proxy never grants access. The
  upload and delete handlers also refuse a request whose Origin is not this site.
- **Doing a job.** Arrived, photos, the work list (each line ticked, or left undone with a reason), a note, the
  team sign-off (the holder's name and a finger signature) and the site sign-off (a typed name and signature, or
  Nobody on site or Declined to sign), then Complete. A missing unit number can be added on site. Completion is
  refused with every missing item listed together (`JobIncompleteError`), including a photo still uploading. Photo
  rules (`photo-rules.ts`): a house needs at least one before and one after, at most 12; a complex's common area
  the same, at most 12; a unit with any photo needs a before and an after (or a recorded reason), at most 4; at
  most 300 per job. Not done (rain, locked gate, truck, other) takes up to 2 photos, puts the visit on the Missed
  list and sends no email. Online only: photo uploads wait in a queue on the phone, retry, and carry on while
  moving between the day screens. Once a job is completed the phone cannot change it; an owner or manager adds a
  correction in the office and the original stays.
- **Photos.** The phone shrinks each photo before upload (long side 1600 pixels, at most 1 MB) and makes a small
  copy (480 pixels, at most 150 KB). The server checks the file's own bytes (`jpeg.ts`: JPEG only, at most 2000
  pixels a side), writes it again without its metadata segments (only a plain JFIF header is kept, so location,
  camera and time details are removed), checks the size again and the per-job limits, and stores both files in the private bucket
  `job-photos` as `visits/<visitId>/<photoId>.jpg` and `.s.jpg`. Keys are built only from checked uuids. The
  database backs up the sizes (a photo at most 1 MB, its small copy at most 150 KB). The bucket has no public
  addresses: the staff screens and the phone get photos through `/api/day/photos/<photoId>`, with the same access
  rule as the job.
- **The storage key.** Only the staff app holds `SUPABASE_SERVICE_ROLE_KEY`. It reads it on the server when a
  photo is first stored or read (`supabasePhotoStorage`); it never reaches a browser and the portal never has it.
  This is the first module in which a running app uses the secret key (earlier modules used it only in command
  line scripts). The bucket is made with `npm run storage:setup -w @ace/core`
  (`packages/core/scripts/setup-storage.ts`): private, JPEG only, at most 1 MB a file. It never makes a public
  bucket, leaves an existing private one as it is, and stops if one of that name is public.
- **Report photos for the portal.** The portal gets photo bytes from the staff app's
  `/api/report-media/<photoId>?size=small|full`, sending `Authorization: Bearer <REPORT_MEDIA_SECRET>` (a
  redirect is never followed; 10 seconds at most). `readPhotoForReport` compares hashes of the two secrets in
  constant time and serves only a stored before or after photo of a completed job whose photos have not been
  removed; anything else is 404. The portal's report PDF gives all its photo fetches one shared deadline of 25
  seconds (`REPORT_PDF_DEADLINE_MS`); photos not fetched by then are left out and counted, and the PDF is still
  drawn. Before asking, the portal checks the link and that the photo is a before or after photo of that link's
  own job. The secret (`getReportMediaSecret` in `jobs/config.ts`): with no value in development or test, a fixed
  development-only stand-in is used; a value shorter than 32 characters is refused everywhere; in production a
  missing value is refused. In production `ADMIN_URL` must be a public https address (not localhost, not a raw IP
  address), as the private link address must be. The portal checks the secret and `ADMIN_URL` at start-up
  (`apps/portal/src/instrumentation.ts`) and does not start in production without them; the staff app checks the
  secret at start-up (`apps/admin/src/instrumentation.ts`) and does not start in production without it.
- **The report email.** After completion is saved, the report is sent with `after()` as the same job actor
  (`deliverJobReportLater`). The send is claimed first (the state goes to FAILED by a conditional update), so only
  one send runs at a time and a crash part way shows Report not sent. Recipients (`jobReportRecipients`): contacts
  with an email and Receives job reports ticked, at the property's customer and, when that customer is managed by
  an agency, at the agency (for any property of that customer), each only while that customer is neither archived
  nor anonymised; each address once. One email per address with the PDF attached (small photos within an 11 MB
  photo budget, so the email stays under 15 MB; a very large job keeps the house or common area photos and then one
  before and one after per unit, as far as they fit) and one private link. Just before the emails go, a short
  transaction takes the visit lock, reads the customer again and makes the link there: a customer archived or
  anonymised meanwhile gets no email and no link (the report shows as not sent). No ticked address is shown as
  such; a failure never undoes the completion. The office job page shows the state with Send or Resend (each time with a new link) and Download
  PDF. The new tick starts on for contacts who received invoices when the migration ran, and is ticked by default
  on new contacts and CSV imports.
- **Private report links.** `links.ts` makes a 256-bit token (the quote link generator); only its SHA-256 hash is
  stored in `report_links`, and the token goes only into the email or the WhatsApp message. A link works for 90
  days, at most 10 are active per job (an 11th revokes the oldest), staff can Cancel all links on the office job
  page, and audit lines hold ids and counts only. A link is made only for a completed job of a customer that is
  neither archived nor anonymised. The portal page `/r/<token>` needs no sign-in; unknown, expired, revoked, not
  completed, archived and anonymised all give the same not-found page. Link previews and crawlers get a bare page
  and are not counted as a view. The page, its PDF and its photos are `noindex`, `no-store` and send no referrer
  (`apps/portal/next.config.ts`). Page and PDF views share the 120 per visitor per 10 minutes limit; photos have
  their own limit of 1,500. Send on WhatsApp works as for invoices: the contact's WhatsApp tick, a usable cell
  number, and staff press send themselves.
- **The portal report leaves out the unit count.** It is built by the same `buildJobReport` as the email, but the
  portal role cannot read `property_units.archivedAt`, so it cannot tell which units are current; `unitCount` is
  null and the page leaves it out. It reads only the units this job used.
- **The portal's database login** (`ace_portal`) gained exactly the grants in `20261205120000_jobs`, frozen in
  `EXPECTED_PORTAL_GRANTS` (`packages/core/src/quotes/portal-role.db.test.ts`):
  - `report_links`: read `id`, `visitId`, `tokenHash`, `expiresAt`, `revokedAt`, `firstViewedAt` and
    `lastViewedAt`; update only `firstViewedAt` and `lastViewedAt`.
  - `visits`: read `id`, `propertyId`, `date`, `status`, `arrivedAt`, `completedAt`, `note`, `siteNoSignReason`
    and `mediaRemovedAt`. The policy is `status = 'COMPLETED'`, so planned, started and missed work is invisible
    even if a query forgets its own filter.
  - `visit_items`, `visit_sign_offs` (including the signer's name and strokes), `visit_unit_notes` and
    `visit_corrections`: the listed columns, only for a visit the visits policy shows. `visit_photos`: `id`,
    `visitId`, `unitId`, `phase`, `state`, `thumbSize` and `createdAt`, only stored photos of such a visit.
  - `property_units`: read `id`, `propertyId` and `label`; `properties`: read `isComplex` added.
  - Nothing on teams, members, rounds, field sessions, storage deletions or job settings, and never
    `contacts.receivesJobReports`, a visit's team, why it was not done, the not-done note, the report send state
    or any staff id.
- **Keeping photos.** Job settings (owner): photos and signatures are kept 6 or 12 months (default 12; no row
  until the owner saves). The clean-up (`cleanup.ts`) clears only completed or missed visits dated before the
  cut-off: photo rows deleted and their files queued in `storage_deletions`, signature strokes cleared (names
  stay) and `mediaRemovedAt` set, so the report says the photos have been removed. The same run removes uploads
  still unfinished after a day and deletes the queued files (a file the storage will not delete stays queued for
  next time). Each batch of 200 is its own transaction, at most 25 batches of each kind per run. The daily run
  starts from the office layout on an owner's or manager's page load, with `after()`, at most once in 24 hours (a
  conditional update claims it); Clean up now in Job settings (`/settings/jobs`) runs it by hand. That page also
  shows the storage used, photos kept, files waiting to be deleted and the last clean-up.
- **Anonymise and export.** Anonymising a customer ends its rounds and renames their work "Anonymised work",
  deletes future unstarted visits, deletes the photos (files queued), sign-offs, corrections, unit notes and
  report links, clears the notes, and renames and archives the units; dates, times, statuses and ticks stay. The
  export lists the visits (date, status, times and work) and how many report links there are.
- **Audit.** Audit lines hold ids, counts and fixed words only: never a name typed on site, an address, a storage
  key, a token or the secret.

### Known limitations and follow-ups

- The staff app has no start-up check for `SUPABASE_SERVICE_ROLE_KEY`. A missing key shows only when a photo is
  saved ("The photo could not be saved"). A secret that differs between the two apps shows only as report photos
  that do not load on the portal (logged there with fixed words).
- The clean-up runs only when an owner or manager uses the office. If nobody does, nothing is cleared until
  someone does or the owner presses Clean up now. A large backlog is cleared over several runs.
- Visits exist only 28 days ahead, made when the board, a day list or a round is opened or saved; a week further
  ahead shows no round visits yet.
- Public holidays are not applied: staff skip or move those visits.
- Online only. A phone with no signal cannot upload or complete; queued photos retry when it can.
- A hand-over that ends (midnight) between completing a job and its report being sent leaves the report not
  sent; the office sends it from the job page.
- "Viewed" on a report link is only a hint: the bot list (`quotes/bots.ts`) does not know every mail scanner.
- A forwarded report link works for whoever holds it until it expires or staff cancel it.
- The portal report has no unit count (see above).
- Storage used is worked out from the photo rows (each photo and its small copy), not read from the bucket.
- The `__Host-ace-field` cookie could not be tested over http. Check it on the first https deployment.
- The day screens and the portal have no automated browser tests. The real-browser check at phone size (with real
  photo uploads, the portal on its own `ace_portal` login and a check that the photo bucket refuses anonymous
  requests) was done by hand on 2026-12-08 with made-up data; repeat it after changes to the day screens.

### Before real customer data goes in

- [ ] Apply the migration on the live database (`prisma migrate deploy`). It switches Receives job reports on for
      every contact who receives invoices.
- [ ] Create the private photo bucket `job-photos` in the live Supabase project: private, JPEG only, at most 1 MB a
      file (the same settings `npm run storage:setup -w @ace/core` uses on the development project; live keys never
      go in `.env.local`, so this can be done in the Supabase dashboard). Check that it is private: a photo address
      opened without signing in must fail.
- [ ] In the staff app's hosting settings: `SUPABASE_SERVICE_ROLE_KEY` (the staff app only, never the portal),
      `REPORT_MEDIA_SECRET` (the staff app does not start in production without it) and `PORTAL_URL` (the portal's
      public https address; without a usable one, report emails go out without the private link and Send on
      WhatsApp refuses).
- [ ] In the portal's hosting settings: the same `REPORT_MEDIA_SECRET` (at least 32 random characters, the same
      value in both apps, typed in the dashboards only, never in chat or git) and `ADMIN_URL`, the staff app's public
      https address (not localhost, not a raw IP address). The portal does not start in production without them. The staff app does not read `ADMIN_URL` today;
      setting it there too keeps the two apps' settings alike.
- [ ] Move to a paid Supabase plan before photos build up (the free 1 GB of storage is not enough for normal use),
      and check the backups, including what they cover: the photo files live in storage, not in the database.
- [ ] Make the teams and their members (Jobs, Teams). Switch each complex on and add its unit numbers (the
      customer's Properties tab, Rounds and units), then add the rounds.
- [ ] Check the Receives job reports ticks on the contacts, especially complexes and their managing agencies,
      before the first job is completed.
- [ ] On a real phone over https: hand over, take before and after photos with the camera, sign with a finger,
      complete, check the email and its PDF arrive, open the private link and its photos, then end a hand-over from
      Jobs, Teams and another by a manager signing in on the phone. Check that the `__Host-ace-field` cookie is set
      and cleared.
- [ ] The earlier items still apply: Resend (`RESEND_API_KEY`, `EMAIL_FROM` and the verified domain) in both apps,
      the `ace_portal` login password and `PORTAL_DATABASE_URL`.

## Proof of service in the portal (Module 6b)

- **Pages.** `/proof` lists, per customer and complex, each property's next visit ("Next visit: Tuesday 15 December") and its 5 newest finished jobs, with "See all N jobs" leading to `/proof/property/[propertyId]` (50 a page). `/proof/[visitId]` shows the same report as the private link page `/r/[token]`, with `/pdf` and `/photo/[photoId]`. The home page links to it when the person has any property. The day label is built with the en-GB date format (the en-ZA format pads the day with a zero).
- **Scope.** The live portal scope (own customers plus the complexes they manage now), in every query's own WHERE clause, customers neither archived nor anonymised, COMPLETED visits only. Out of scope, unfinished and unknown are the same "not found".
- **Shared reader.** `portal/report-read.ts` builds the report for both the link and the signed-in pages; it checks nothing itself and is never exported from a barrel.
- **Next visit.** The portal login still reads only COMPLETED visits. The next visit comes from the `SECURITY DEFINER` function `portal_next_visits(uuid[], date)` (migration `20261208120000_portal_next_visits`): the earliest PLANNED or IN_PROGRESS date per property within 28 days, nothing else; EXECUTE for `ace_portal` only, frozen in the grants test.
- **Photos.** The photo route checks session, scope and photo, then fetches through the staff app's secret-protected endpoint, as the link page does. Same rate limits ("view" for the PDF, "media" for photos). Headers as private links (`no-store`, `noindex`, `no-referrer`).

### Before real customer data goes in

- Apply `20261208120000_portal_next_visits` on the live project (with the other migrations).

## Branded client PDFs

- **One look.** The job report, quote, invoice and statement PDFs share `packages/ui/src/pdf-brand.tsx`: the website's colours, the embedded Poppins (headings) and Inter (text) fonts, the green header band on page 1 with a slim strip on later pages, and a footer with the business contact details and page numbers.
- **Fonts.** The font files and their licences live in `packages/ui/fonts`. They are embedded through `src/generated/pdf-fonts.ts`, so nothing is read from disk at run time; after changing a font, run `node packages/ui/scripts/embed-fonts.mjs` and commit the new module. Use TTF files: WOFF2 does not work with the PDF library.
- **Job report contact.** The job report reads the business phone, email and website live from the quote wording settings for its footer. The portal login may read only those three columns (migration `20261208150000_portal_business_contact`).
- **Samples.** To see every PDF with made-up data, run `PDF_SAMPLES_DIR=<folder> npm run test -w @ace/ui -- pdf-samples` (Git Bash). `<folder>` must be an absolute path outside the repository: the command runs inside packages/ui, so a relative path lands in the repo. It writes 14 files with `PDF_SAMPLES_LOGO` set (each document with and without the logo) and 7 without it. `PDF_SAMPLES_LOGO` (a PNG or JPEG) and `PDF_SAMPLES_PHOTO` (a JPEG) are optional and make them look real; keep those pictures out of the repository. The normal test run skips this.

### Before real customer data goes in

- Apply `20261208150000_portal_business_contact` on the live project (with the other migrations).

## Module 7a: Route places

Stage 7a prepares the ground for route planning. It plans nothing yet: it records where properties are and how
long it takes to get between them. 7b (the day plan) and 7c (moves) build on it.

- **What it records.**
  - On each property: a position (`latitude`, `longitude`), a `locationStatus` (`NONE` not looked up, `FOUND`,
    `NOT_FOUND`, `MANUAL` placed by hand) and `locatedAt` (when the position was set), plus the weekdays a visit may
    happen on (`allowedWeekdays`, empty means any day) and an optional time window (`windowStartMinute`,
    `windowEndMinute`).
  - `route_settings`: one row, `id = "singleton"` (no row means the defaults). It holds the base address and its
    position, the start of the day (07:30), the length of the day (8 hours), the default time on site (60 minutes),
    the walking limit (1000 metres), the most moves to suggest in 7c (10) and the two monthly caps (500 address
    lookups, 20,000 drive or walk pairs).
  - `travel_times`: a saved drive or walk time and distance for one pair of places. A place is a property id or
    `base`. One row per from, to and mode (`DRIVE` or `WALK`), with `fetchedAt`.
  - `walk_overrides`: staff saying two properties are walkable, or never walkable, whatever the distance. One row per
    pair, the smaller id first.
  - `maps_usage`: how many Google lookups were asked for in each South African calendar month, for address lookups
    (`GEOCODE`) and for drive or walk pairs (`ROUTE_PAIRS`).
- **How lookups work.** Only on a button press, never when a page is viewed, and only from the server, through
  `MapsProvider` (`packages/core/src/routes/maps.ts`). `getMapsProvider` gives the fake (made-up positions and times,
  no network) when `MAPS_PROVIDER=fake` and the app is not in production; otherwise it needs `GOOGLE_MAPS_API_KEY`
  and gives Google. With no key the person sees "Map lookups are not set up yet"; no key or answer is ever shown or
  logged. A map service that fails gives one plain message.
  - **Addresses.** The Google Geocoding API, restricted to South Africa. A partial or approximate match counts as not
    found, because it is a street or suburb guess, not the property. Staff then place it by hand: type
    "latitude, longitude" or paste a full Google Maps link (a short link cannot be read). Find locations looks up
    at most 25 addresses a press (`LOCATIONS_PER_PRESS`), never-tried properties first. A separate press retries the
    not found ones, oldest attempt first. A search that finds nothing never wipes a position that is already there,
    and a result is saved only if the address (and the status) did not change while Google was answering.
  - **Travel times.** The Google Routes API, `computeRouteMatrix`: driving without live traffic, and walking. A
    request takes at most 25 places on each side (625 pairs). Each 25 by 25 block is planned in three steps: if at
    least a quarter of the block is needed it is fetched whole; otherwise, if at least a quarter of the smaller
    rectangle of places that need anything is needed, that rectangle is one request; otherwise places that need the
    same set on the other side share a request (grouped by origin or by destination, whichever gives fewer
    requests). One press uses at most about 2500 pairs (`MAX_ELEMENTS_PER_RUN`) and at most 60 requests
    (`MAX_REQUESTS_PER_RUN`, so a press stays well inside the page's time limit); it stops before a request that
    would pass either limit, but always runs the first. Press again for the rest.
  - **The monthly cap.** Every request is first counted against the cap in `maps_usage`, in one atomic database
    statement (`reserveLookups`), so two presses at once cannot both pass and a failing loop cannot run past the
    cap. A request is counted when asked for, even if Google then fails. A pair Google could not route is saved as
    "no route" (`UNREACHABLE_SECONDS`, `UNREACHABLE_METERS`) so it is not asked for again, and later stages must
    treat it as unusable.
- **When a saved time is out of date.** A saved time is stale when either end's `locatedAt` is newer than its
  `fetchedAt`. The next Update travel times press fetches only missing and stale pairs. Saving a changed address on a
  property clears its position and sets `NONE`; changing the base address does the same for the base.
- **Walking.** A pair is walkable when its saved walking distance is within the limit in the route settings, unless
  staff set an override for the pair (walkable or never walkable; setting it back to automatic removes the row).
  Walks are only looked up for pairs whose straight-line distance is at most 1.5 times the limit
  (`WALK_PREFILTER_FACTOR`), so far-apart pairs cost nothing.
- **Time on site.** The middle (median) of the last five finished visits of a property (arrived and completed), when
  at least two are usable, kept between 10 minutes and 8 hours (`on-site.ts`). With fewer, the default from the route
  settings is used.
- **Who can do what.** Owner and manager use the Routes page (positions, finding, placing by hand, travel times, walk
  overrides, allowed days and times on a property). Only the owner changes Route settings, including looking up
  the base. The portal login has no rights on any of it: the frozen portal rights test (`EXPECTED_PORTAL_GRANTS`)
  still matches. Crew have no route screens. Audit lines hold ids, counts and fixed words, never an address.
  Anonymising a customer clears the positions of their properties and deletes the saved times and walk overrides
  that mention them (`anonymiseCustomer`).
- **Where the code lives.** `packages/core/src/routes/` (`maps.ts` the service, fake and Google; `geo.ts` distance,
  reading coordinates and the walkable rule; `locations.ts` the places and finding; `travel.ts` drive and walk times
  and the status; `walk.ts` overrides; `on-site.ts`; `settings.ts` and `usage.ts` the route settings and the cap;
  `labels.ts`, `schemas.ts`). Staff app: `apps/admin/src/app/(staff)/jobs/routes` (the Routes page and its actions)
  and `apps/admin/src/app/(staff)/settings/routes` (Route settings, owner). Migration
  `20261211120000_route_places`.

### Known limits

- A very dense 25 by 25 block is fetched whole even if only a quarter of it is needed.
- Two people pressing Update travel times at once can pay for the same pairs twice. The monthly cap still holds.
- A pair cap lower than one request (625 pairs for a full block) can stop the first request, so keep the cap well
  above that.
- Pressing Find again on a property whose position was placed by hand replaces that position if the map finds one.
  The page asks for a second confirming click first.
- Saving a changed address on a property clears its position, including one placed by hand, so it must be found or
  placed again.
- Still to do on the Routes page counts only places never looked up. Places the map could not find are retried by a
  separate press, which rotates through them oldest attempt first.

### Before real customer data goes in

- [ ] Apply the migration `20261211120000_route_places` on the live database (`prisma migrate deploy`) before
      deploying this stage.
- [ ] The owner creates a Google Cloud project, turns billing on, and enables the Geocoding API and the Routes API.
      Make one API key restricted to those two APIs and, once the site has a fixed address, to the server's address.
      Set a billing budget alert.
- [ ] Put the key in the server's environment as `GOOGLE_MAPS_API_KEY` in the staff app's hosting settings. Never in
      git and never in the browser. Leave `MAPS_PROVIDER` unset in production (the fake is ignored in production anyway).
- [ ] Add to the privacy notice that property addresses are sent to Google to find their position and plan routes.
- [ ] Open Routes and press Find locations. Check the monthly caps in Route settings suit the number of properties.

## Module 7b: Day plan

Stage 7b plans one day for the one bakkie and every team: it simulates the day, looks for a better order of stops,
shows today's order beside the suggested one, and applies it on a button press. The team's phone follows the order
and shows the next stop and how to get there. It makes no Google call: it only reads the places and travel times
saved in 7a. 7c (moves) follows in the next section.

- **The two ticks on a round.** `rounds.allTeams` (every active team works the visit together) and
  `rounds.bakkieStays` (the bakkie stays on site for the whole visit). Both are off by default and are ticked on the
  round form on a property. Migration `20261212120000_route_day_plan`.
- **The joint visit.** A round with "All teams" makes one visit, which belongs to the round's own (lead) team. It is
  shown in every active team's column on the week board and in every active team's day on the phone. A team with no
  stops of its own still joins it. Only the lead team's phone can open it; the others see a note saying which team
  records it. When the lead completes it, it counts as done for the other teams' order, because the gate reads the
  one visit's own status. The planner never changes which team a joint round belongs to. The helper `JOINT_VISIT`
  (`jobs/sequence.ts`) is the `where` that finds joint visits.
- **The planner (pure files).** `routes/plan.ts` (`simulateDay`), `routes/plan-search.ts` (`improveDay`, `numberDay`,
  `planSizeProblem`) and `routes/plan-text.ts` (clock text, timeline lines, the Maps tour link, the step guide). They
  import only `./labels` and each other: no database, no clock, no randomness, so the same input always gives the
  same plan. Times inside the planner are whole seconds
  after midnight. The rules in short:
  - One bakkie carries every team. It starts and ends the day at the base.
  - The earliest arrival wins: of the drops and collects that can happen, the one that completes soonest goes first.
  - On a tie, drops go before collects.
  - A drop where the bakkie stays on site goes last: it is chosen only when nothing else can be dropped.
  - A joint stop starts when every team is there; each team that gets there first waits.
  - A time window makes a team wait until it opens. A visit that cannot finish before the window closes, a drive
    with no route, or a stop that can never be reached makes the plan infeasible, and the stop is named.
  - A team walks on to its next stop when the pair is walkable (the 7a rule) and otherwise waits for the bakkie.
- **The search.** `improveDay` tries moving one stop or swapping two stops within a team, never across a joint stop,
  and takes the best neighbour each round. An order counts as better only when it is strictly better by (number of
  infeasible stops, finish time, bakkie driving, team waiting), in that order, so a feasible plan always beats an
  infeasible one. It is deterministic, stops after 200 rounds or 20,000 simulations, and returns the current order
  itself when nothing is strictly better. Limits: at most 6 teams with stops, at most 20 stops per team (`planSizeProblem`);
  a bigger day gets a plain message instead of a plan.
- **What is planned (`readPlanDay`, `routes/plan-load.ts`).** It turns database rows into planner input (stops,
  teams, saved drive and walk times, walk overrides, time on site from 7a, the route settings). The Plan page covers
  tomorrow and later, and today only until a visit has started (`closed` is `past` or `started`). Only planned visits
  are planned (`PLAN_STATUSES`). A visit with no position on the map, or with no saved travel time, is left out and
  listed (`leftOut`); it keeps its old position. `readPlanDay` has no role check; its callers do the check.
- **`planDay` and `applyDayOrder` (`routes/plan-day.ts`).** Both are for owner and manager only.
  - `planDay` reads and writes nothing: it returns the day, the current plan and the suggested one (or why there is
    no suggestion: no base address, too many teams or stops).
  - `applyDayOrder` takes the suggested order posted from the page and plans the day again first. If the posted order
    is neither the day's current order nor the suggestion as it is now, it refuses with "The day changed. Plan it
    again." It then takes the locks in the usual order (properties, teams, rounds by id, visits by id), plans again
    under the locks, and compares again. It numbers the stops (`numberDay`) and writes positions only: each changed
    visit's `position`, and the `dayPosition` of the rounds linked to those visits. It writes them directly and never
    through `updateRound`, which would delete and rebuild the visits. It is logged as `route.plan_applied` with the
    date and counts only. Applying an order that is already the day's order changes nothing. Discard is only leaving
    the page.
- **Numbering joint stops (`numberDay`).** A joint visit has one `position`, but each team lists it among its own
  stops. `numberDay` gives every joint stop one number and numbers each team's own stops around it, so all teams sort
  the day the same way. With no joint stop each team is numbered from 1. The largest number allowed is
  `DAY_POSITION_MAX` (50); a day that would go past it is refused as too large.
- **The Plan page.** `apps/admin/src/app/(staff)/jobs/routes/day/` (the page, `plan-view.tsx`, `actions.ts`,
  `plan-words.ts`). A date picker, then today's order and the suggested order side by side with a timeline and the
  totals (finish time, bakkie driving, team waiting), warnings (infeasible stops by name, a day longer than the working
  day), the stops left out, a Maps link for the bakkie's tour (`tourLink`, a plain URL; at most 9 waypoints), and the
  Apply and Discard buttons. The week board and the Routes page link to it.
- **The phone (`apps/admin/src/app/day/`).** The order of the day binds crew sign-ins and handed-over phones
  (`isTeamActor`), not owner or manager, so the office can still correct records out of order. A planned stop is
  locked while an earlier stop in the team's day (its own stops and every joint stop, in board order) is not yet
  completed or recorded as Not done; skipped and cancelled visits are not stops. The check runs in `getDayList` (which
  returns `locked`, `joint` and `next` for each team's day), when a visit is opened, and on the server in `arrive` and
  `markNotDone`, so a locked job cannot be started by posting to the page. After completing a job or recording Not
  done the phone goes back to the day list, which shows the Next stop card at the top: customer, address, Map link,
  time window and how to get there (`next-stop.tsx`).
- **How the guidance works (`routes/guide.ts`, `stepGuidance`).** It is simulated, not saved: each time the day list
  is read, the day is planned from its current order (`GUIDE_STATUSES` covers planned, started, completed and Not done
  visits, so it is the whole day as planned in the morning), and the plan's step from the finished stop to the next
  one gives "Walk, about N minutes" or "The bakkie collects you from here, planned about HH:MM". It returns nothing
  when the plan does not say (no base, a stop not on the map, no travel times) and never throws, so guidance can never
  make the phone fail. There is no saved plan table; one can be added later if a stored plan is wanted.
- **Who can do what.** Owner and manager use the Plan page and the two ticks. Crew and handed-over phones see only the
  day screens. The portal login gets nothing new: the new columns grant it nothing and the frozen rights test
  (`EXPECTED_PORTAL_GRANTS`) is unchanged. Audit lines hold ids, counts and fixed words, never an address.
- **Where the code lives.** `packages/core/src/routes/` (`plan.ts`, `plan-search.ts`, `plan-text.ts` pure;
  `plan-load.ts`, `plan-day.ts`, `guide.ts`; `on-site.ts` gained `readLearnedOnSite`, the time on site without a role
  check) and `packages/core/src/jobs/` (`sequence.ts` the gate helpers; `visits.ts` the board; `work.ts` the day list,
  `arrive` and `markNotDone`; `rounds.ts` and `schemas.ts` the ticks). Staff app: `apps/admin/src/app/(staff)/jobs`
  (round form, board, `routes/day`). Phone: `apps/admin/src/app/day`.

### Known limits

- A joint stop sits in the other teams' days by its position number. Editing a round or moving a visit by hand can
  shift it, and until the day is planned again positions from different teams' boards are compared directly.
- Up and Down on the lead team's board: `reorderVisit` renumbers that team's day from 1, which closes the gaps that
  `numberDay` leaves for the other teams' own stops. A joint stop can then move ahead of, or tie with, other teams'
  own stops until the day is planned again.
- A day whose numbering would pass position 50 cannot be applied. The Plan page does not offer Apply and shows its
  own message ("too many stops in a row to number"); `applyDayOrder` refuses with the same message.
- A joint visit whose lead team is archived is handed to the archived teams that still own a visit that day in the
  plan. It is not shown to archived teams on the board or the day list, and it blocks the other teams' later stops
  until the office completes or skips it.
- The phone's "how to get there" line is computed inside the day-list transaction. A failing guidance query is
  swallowed, but it could abort that transaction (rare).
- A crew member in more than one team lands on `/day?notice=...` without a team after Complete or Not done.
- Apply order changes only this day's visits and the rounds' standing position. Other already-made days of the same
  teams keep their old order until they are planned.
- Visits with no position on the map or no saved travel times are left out of the plan and keep their old positions.
- The search is a local search that tries one move or swap at a time. It is good but not optimal, and a day beyond 6
  teams or 20 stops per team is not planned.
- The time on site and the walking times are estimates (the learned time on site from 7a, and saved walking times).
- Guidance on the phone is simulated from the day's start time and the current order. It is not live: it does not
  follow where the bakkie really is.
- Allowed weekdays on a property are not checked by the plan (7c uses them). The working day length is a warning, not
  a refusal.

### Before real customer data goes in

- [ ] Apply the migration `20261212120000_route_day_plan` on the live database (`prisma migrate deploy`) before
      deploying this stage.

## Module 7c: Route moves

Stage 7c looks for changes of weekday or team that make the standing week better, lists them for staff, and walks
each one through talking to the client, the client's answer, and applying it. It plans nothing by itself and
contacts nobody: nothing is applied until staff press Apply, and no email, message or portal notice is ever sent to
a client. It makes no Google call: it reads the places and travel times saved in 7a and simulates days with the 7b
planner.

- **The standing week (`routes/moves-model.ts`, pure: no database, no clock).** The model has two weeks, a
  fortnightly cycle, and a day for each cycle week (0 or 1) and weekday. A weekly round sits in both weeks, a
  fortnightly round only in its own week (`cycleWeek` of its start date, `moves-score.ts`). Every model day with at
  least one round is simulated once with `simulateDay` (7b). A day's order is today's stored order: the rounds
  sorted by `dayPosition`, then `createdAt`, then id. A team's list for the day is its own rounds plus every joint
  ("All teams") round. Nothing is reordered, so the baseline is the order the business uses now, not a re-optimised
  one. The weekly driving time is every model day's driving at 0.5 each (two weeks make a cycle).
  - **Long-cycle rounds** (monthly or rarer, `isLongCycle`) have no model day. They count only in the weekly hours
    and the weekly garden count of their team (every team for a joint round), with a weight for one run
    (`WEEKLY_WEIGHT`): monthly 12/52, quarterly 4/52, half-yearly 2/52, yearly 1/52 (weekly counts 1 and
    fortnightly 0.5 in the days themselves). They add no driving.
- **The score (`routes/moves-score.ts`).** Score = weekly driving minutes + a balance penalty. The penalty is 0.25
  (`HOURS_SPREAD_WEIGHT`) per minute of spread between the busiest and quietest team's weekly on-site minutes,
  plus 5 (`GARDENS_SPREAD_WEIGHT`) per garden of spread in the weekly garden counts. Lower is better; with fewer
  than two teams there is no penalty. A move is kept only when it improves the score by at least 10 minutes
  (`MIN_IMPROVEMENT_MINUTES`). All three constants live in `moves-score.ts`; change them there only. A move can save
  no driving at all and still be kept for balance (`savedMinutes` can be negative).
- **The hard rules (`allowedTargets`, `moves-score.ts`).** A move changes one round's team or weekday, never the
  place it is already in.
  - A weekly or fortnightly round may go to any active team and any weekday that is a working day (a weekday on
    which some running round exists), limited to the property's own allowed weekdays when it has any. Its current
    weekday is always allowed.
  - A monthly or rarer round may change team but never weekday.
  - A joint round ("All teams") keeps its lead team and may change weekday only.
  - A fortnightly round stays in its own cycle week: a new start date is the first date on the new weekday on or
    after both the date the move applies from and the round's own start date (so a round that has not started yet
    never starts earlier than planned), moved on by a week when that falls in the other cycle week
    (`newStartDate`). The start date changes only when the weekday does; a team-only move keeps it.
  - The moved stop must be doable on the new day (a window, a missing route or an unreachable stop makes it
    infeasible, and the move is dropped), and the new day may not get more infeasible stops than it has now.
  - The length of the day is judged per team: a team's finish is the end of its last garden on the day. The move
    is dropped when any team on the new day finishes after the day start plus the working day length and did not
    before, or was already over and now finishes later still. A team that was already over and is no worse lets
    the move through, and one team already being over never hides another team going over.
- **The search (`findMoves`).** For each running round, each allowed target is tried by `evaluateMove`: the round is
  taken off its old day (the old and the new day for a change of weekday, in each cycle week it runs), put into
  every position of the target team's list on the new day (and into every team's list for a joint round), and the
  best insertion (fewest infeasible stops, then not over the day, then least driving, then earliest finish) is
  kept. Only the two days that change are simulated again; the cache is keyed by the day's orders. The best target
  per round is kept, so at most one suggestion per round. Rounds that already have a move being discussed or
  agreed (`TO_DISCUSS`, `AGREED`) are skipped; earlier `SUGGESTED` rows are replaced, so those rounds are searched
  again. A (round, team, weekday) that was ever declined is never suggested again.
  The list is sorted by score gain and cut to `maxMoveSuggestions` in the route settings (default 10, 1 to 50).
  The search stops, with `capped`, once it has run 60,000 day simulations (`MAX_SIMULATIONS`); the page then says
  "The search stopped early on a large set of rounds."
- **What takes part (`readMoveModel`, `routes/moves-load.ts`).** Running rounds only: not ended, on an active team,
  and a customer, property and agreement that let it run (the same test the rounds list uses). A round whose
  property is not on the map (`FOUND` or `MANUAL`), or has no fresh drive time to and from the base, cannot be
  modelled and is counted in `leftOut`. Time on site, windows and allowed weekdays come from 7a. No base address or
  no active team gives a plain "problem" instead. It has no role check; its callers do the check.
- **Statuses.** `SUGGESTED`, `TO_DISCUSS`, `AGREED`, `APPLIED`, `DECLINED` and `OUT_OF_DATE`. The three open ones
  are `SUGGESTED`, `TO_DISCUSS` and `AGREED`. Only owner and manager (`MANAGEMENT`) can do any of it; crew and
  the portal login have no rights on it.
  - `findImprovements` (button Find improvements) writes new `SUGGESTED` rows and replaces the earlier `SUGGESTED`
    ones (they are deleted). An open move that no longer holds (below) is written `OUT_OF_DATE`, only if its status
    is still the one read (a step may have changed it meanwhile).
  - `talkToClient`: `SUGGESTED` to `TO_DISCUSS`, with an optional note. The page then shows the customer's
    contacts (name, role, phone) so staff can call; they are read for display and not stored.
  - `recordAgreed`: `TO_DISCUSS` to `AGREED`, with the date the new place starts. It must be from today up to 28
    days ahead (`MOVE_AGREE_DAYS`), South African time.
  - `recordDeclined`: any open status to `DECLINED`, with what the client said (required) kept as the note. On a
    change of weekday the staff member can tick "Also stop suggesting that weekday for the property": the declined
    weekday is taken off the property's allowed weekdays (none set means every day was allowed), and one that
    would leave no weekday is refused. On a team-only move the tick does nothing.
  - `applyMove`: `AGREED` to `APPLIED`. See below.
  - A move is out of date (`isStale`) when its round ended or lost its team, its customer was anonymised, or the
    team it would go to was archived. Beyond that, a `SUGGESTED` move (cheap to find again) is out of date after any
    change to its round (`updatedAt` differs from `roundUpdatedAt`). A `TO_DISCUSS` or `AGREED` move, where staff
    have already spoken to the client, is judged on the facts it is about only: the round is no longer on the
    move's from team or from weekday, or, for a change of weekday, the round now runs monthly or less often and so
    cannot change weekday. "Plan a day" (7b) renumbering every round of a day, or an edit of the work lines, does
    not undo a conversation with the client. Each step first checks
    that it can start from the move's current status (if not, it refuses with "That step is not available for this
    suggestion."). Only then does it check this: a move that is out of date is written `OUT_OF_DATE` and the step
    returns "out-of-date" instead of throwing, so that write stays. The list
    (`listMoves`) also shows a stale open move as `OUT_OF_DATE` without writing it.
- **Applying (`applyMove`).** It takes the agreed move and changes the round through `updateRound` (7b's "never
  through `updateRound`" applies only to Apply order), with the new option `rebuildFrom`. The move applies from the
  agreed date, or from today when that date has passed while the move waited (it is not refused). Which visits are
  rebuilt:
  - a team-only move rebuilds from the date it applies from: the visits before it stay as they are, on the old
    team;
  - a change of weekday rebuilds from the Monday of the week in which the new weekday starts. The "earlier
    visits" that stay, on the old team and weekday, are those before that Monday. So the change-over week has
    exactly one visit, on the new weekday, whichever day of the week the agreed date falls on: Monday to Tuesday
    agreed from a Tuesday drops that week's Monday instead of doubling the week, and Tuesday to Monday agreed from
    a Tuesday keeps that Tuesday instead of leaving the week empty. A fortnightly round works the same within its
    cycle week.

  `updateRound` never rebuilds from before today. The input keeps the round's name, frequency, ticks and work lines
  and changes only:
  - the team (the move's team);
  - the start date (`newStartDate`, above), so the round's weekday follows;
  - the `dayPosition`: the planner's number for the round at its new place, worked out again from the data as it is
    now (`positionIn`, the same search as Find). When the planner has none (the move no longer fits, or the round
    is no longer modelled) the fallback is one after the highest position of the target team's open rounds on that
    weekday, at most `DAY_POSITION_MAX` (50).

  The `newPosition` column holds the number found when the move was suggested; Apply does not read it. The move is
  applied even if it no longer looks best, because the client agreed to it. The status is written first
  (conditional on the status it was read with), so a second Apply that read the old status stops before touching
  the round. `rebuildFrom` is used only when it is later than today.

- **Change made in `updateRound` (`jobs/rounds.ts`) for this stage.** An edit that keeps a start date that is still
  in the future rebuilds from the Monday of the start week (or today, if that is later), not from today, unless
  `rebuildFrom` is later still. After a change of weekday the round keeps its old-weekday visits up to the week its
  new weekday starts, and the visit refresh never makes visits before a round's start, so rebuilding them from
  today would drop them for good. A round that was never moved has no visits before its start, so for it nothing
  changes. An edit that changes the start date rebuilds from today, as before.

- **Change made in the visit refresh (`jobs/sync.ts`) for this stage.** The refresh used to take a round off a visit
  dated before the later of the round's own start date and the agreement's start date. It now does so only when the
  visit date is before the agreement's start. A link dated before the round's own start is left alone, because only
  `updateRound` moves a start date, and a move applied from a later date must keep the visits before it. To
  compensate, `rebuildVisits` (`jobs/rounds.ts`) now takes the round off the moved-by-hand and skipped visits
  dated before the new start date (it used to keep every such visit), so an ordinary edit that moves a start date
  forward still ends with the same visits as before.
- **Locks and concurrency.**
  - Find improvements takes one global advisory lock (`hashtextextended('ace-route-moves', 8)`) and nothing else:
    no customer, property, team or row locks. It makes two managers' runs take turns, so they cannot both replace
    the suggestions and leave duplicates.
  - The steps do not take that global lock (it would come after the others and invert the order). They take the
    customer lock (unless the customer is anonymised), the property lock, then the team rows (the move's two
    teams, the round's team, and the teams of the property's open rounds, smaller id first), which is the order
    `updateRound` uses. The move is read again under the locks and the second read is the one acted on. Every
    status write is conditional on the status that was read (`updateMany` with the status in `where`); a change
    that finds the status already moved on is refused with "That step is not available for this suggestion."
- **Privacy.** The note is typed by staff and can name the client's reasons, so it is personal data.
  Anonymising a customer clears the note on every move of their rounds and writes the open ones (`SUGGESTED`,
  `TO_DISCUSS`, `AGREED`) as `OUT_OF_DATE`; `DECLINED` and `APPLIED` keep their status (`scrubJobsForAnonymise`).
  The data export of a customer includes their moves: status, days and teams, minutes saved, start date, the note
  and when it was made. The portal login has no grant on `route_moves` and the frozen rights test
  (`EXPECTED_PORTAL_GRANTS`) is unchanged. Nothing contacts a client: the system sends no email, message or
  portal notice, and staff make the call themselves.
- **Audit lines (all with ids, dates and fixed words only; the note is never in the audit log).**
  `route.move.suggested` (round, target team and weekday), `route.move.refreshed` (how many suggestions were
  replaced), `route.move.out_of_date` (round and the status it was in), `route.move.to_discuss`,
  `route.move.agreed` (with the date), `route.move.declined` (with whether the limit was added) and
  `route.move.applied` (round, team, weekday). An apply also writes the usual `round.updated`.
- **The `route_moves` table.** One row per suggestion: `roundId`; `status`; `fromTeamId`, `fromWeekday`,
  `toTeamId`, `toWeekday`; `savedMinutes` and `scoreGain` (per week, as computed); `teamsBefore` and `teamsAfter`
  (each team's weekly minutes and gardens, ids and numbers only); `newPosition`; `roundUpdatedAt` (the round's
  `updatedAt` when suggested, the stale test); `note`; `effectiveDate` (a date, set when agreed); who and when for
  each step (`createdById`, `discussedBy/At`, `agreedBy/At`, `appliedBy/At`, `declinedBy/At`). The foreign keys to
  the round and the teams restrict deletes. Row level security is on, `anon` and `authenticated` have nothing, and
  the portal login has nothing. Database checks: both weekdays are real weekday names, a move changes the team or
  the weekday, an agreed or applied move has a date, `newPosition` is 1 to 50, and the note is at most 1000
  characters. Migration `20261214120000_route_moves`.
- **The Moves page.** `apps/admin/src/app/(staff)/jobs/routes/moves/` (the page, `move-card.tsx`, `actions.ts`),
  linked from the Routes page. Owner and manager only. A Find improvements button, then the lists Suggestions, To
  discuss and Agreed; then Needs attention, shown only when it has something: a move that went out of date after
  staff spoke to the client (talked about or agreed, neither applied nor declined, `needsAttention`), with the words
  "This changed after you spoke to the client. Tell the client the plan has changed, then run Find improvements
  again." and no buttons; then History (applied, declined and the other out of date moves, newest 50, collapsed).
  A Find or a step whose transaction timed out (Prisma `P2028`) or hit a deadlock or write conflict (`P2034`) goes
  back to the page with the notice "That took too long or clashed with another change. Try again in a moment."
  (code `busy`, `isBusyError` in `apps/admin/src/lib/route-notice.ts`). Each card shows the
  property, the change of weekday and team, the driving saved, the score gain, and each team's weekly hours and
  gardens before and after. The page allows 120 seconds and Find runs in a transaction with a 100 second limit,
  because simulating the week takes longer than the usual limit.
- **Where the code lives.** `packages/core/src/routes/`: `moves-score.ts` and `moves-model.ts` (pure), `moves-load.ts`
  (reads the rounds), `moves.ts` (Find, the list, the steps and Apply); `labels.ts` and `schemas.ts` (statuses,
  messages, `maxMoveSuggestions`). Also `jobs/rounds.ts` (`updateRound`'s `rebuildFrom`), `jobs/sync.ts`,
  `jobs/anonymise.ts` (scrub and export) and `customers/privacy.ts`. Staff app: `apps/admin/src/app/(staff)/jobs/routes/moves`.

### Known limits

- The baseline is today's stored order of each day. The search does not reorder the rest of a day, so a better
  suggestion that needs other stops to move too is not found.
- Only the two days a move touches are simulated again, and the moved stop is tried in every position on the new
  day with the other stops kept in their order. Use "Plan a day" (7b) to polish a day afterwards.
- A weekly round's new position comes from week 0 of the model, and a fortnightly round's from its own week. The
  position is one number for the round, whichever week it is in.
- Apply sets only the moved round's `dayPosition`. The other rounds on the old and new days are not renumbered.
- The agreed date must be today or later and at most 28 days ahead (`MOVE_AGREE_DAYS`), so every visit before it
  already exists and stays untouched. A later date is refused.
- An ordinary edit of a moved round before its new start keeps the old-weekday visits before the start week, but a
  change of work lines does not reach them: they keep the work they had.
- A change of weekday applied on the very day it starts, when that week's old weekday has already passed (Monday to
  Tuesday applied on a Tuesday), cannot rebuild from before today: that week keeps its Monday and gets the Tuesday.
- The search stops after 60,000 day simulations. On a large set of rounds it can end early and the page says so;
  press Find again after changing something, or accept the partial result. It is fine for a small business.
- A property takes part only with a position on the map and fresh drive times to and from the base. The Find
  result counts the running rounds that cannot (`leftOut`), but the page does not show that number. The loader
  also reads every saved travel pair among the properties of the running rounds, about 2 n squared rows for each
  mode, which is fine for a small business.
- A stale `TO_DISCUSS` or `AGREED` move is shown under Needs attention and is written as out of date only when a
  step or Find improvements next looks at it. Telling the client is up to staff; the page has no step to mark that
  done, so the card stays there.
- In a rare race between Find improvements and anonymising a customer, Find can leave one suggestion for that
  customer that is stale. It has no note; a later Find replaces it, and any step on it marks it out of date.
- An Apply that finds the move no longer fits (the planner has no position or says it is infeasible) still follows
  the agreement: the round moves, with the fallback position.
- Long-cycle rounds are balance-only: they never add driving, and their weights are the average share of a week.

### Before real customer data goes in

- [ ] Apply the migration `20261214120000_route_moves` on the live database (`prisma migrate deploy`) before
      deploying this stage. Apply `20261211120000_route_places` and `20261212120000_route_day_plan` (listed above)
      with it if they are not on the live database yet.

## Module 8a: Attendance

Stage 8a records who worked each day, with proof: the server's time, the phone's location and a selfie. It handles
no money yet: day rates, the wages sheet and payslips come in 8b, and commission in 8c. The check in is done by the
owner or the manager on their own phone while signed in; the worker only types a PIN on that phone. Nothing is
tracked between check ins, and nothing is sent to anyone.

- **What it does.**
  - **PIN.** The owner sets or resets a worker's PIN on the Workers page. The manager picks the worker first, so a
    PIN is only ever checked against that one worker. There is no PIN sign in.
  - **Check in.** Pick the worker, type the PIN, take a selfie, and the phone reads its location. The server stamps
    its own time and the South African date. The day's team starts as the worker's usual team and can be changed
    for that day (a rotating worker); the day's team moves no job and changes no pay. Only today can be checked
    in, and a worker with a row for today cannot be checked in again.
  - **The day's team.** The board shows each worker, their usual team (and the day's team when it differs), and
    whether they are not in, in or out, with the flags below.
  - **Sign out all.** One button, shown when someone is checked in and not yet out. It checks out everyone open at
    the server's time with the manager's phone location (`checkOutKind = ALL`). No PINs and no selfies.
  - **Early sign out.** One worker: a time (now when left empty, never before the check in and never in the
    future), the place typed in words, a required reason, and the phone's location when readable
    (`checkOutKind = MANUAL`).
  - **Corrections and added days.** Owner and manager can change a day to full or half, add or change the check out
    time, or add a day nobody checked in (`source = ADDED_BY_STAFF`, a note is required, at most 400 days back).
    Every change writes an `attendance_corrections` row with the person, the time, the note and the values before
    and after. Corrections are only added, never edited.
  - **Selfies are deleted after 2 months.** A daily clean-up removes the file and sets `photoState = DELETED` for
    every selfie whose row date is before the cutoff (today minus `photoRetentionMonths`, default 2, set in
    `wages_settings`). The row, with its times and places, stays. It runs at most once a day, after the page goes
    to an owner or manager (the staff layout, next to the job photo clean-up), and a storage failure leaves the
    rows for the next run.
  - **The Workers page.** `/wages/workers`, owner only (the "Wages" link in the navigation, owners only): each
    worker's usual team, job title and PIN state ("PIN set", "No PIN yet", "Locked for a few minutes"), a form to
    set a new PIN and a form for the job title. The PIN is typed into a password field with `autoComplete`
    "new-password", sent in the body of a server action only, and then forgotten: it is not stored in the clear,
    shown, put in an address, a notice, a log line or an audit line. A PIN is set or reset, never displayed.
- **The tables (migration `20261215120000_attendance`).**
  - `team_members` gains `pinHash`, `pinSalt`, `pinSetAt`, `pinFailures`, `pinLockedUntil` and `jobTitle`
    (default "Garden worker", 1 to 60 characters, printed on payslips in 8b). The member's own `teamId` stays and
    means the usual team.
  - `attendance`: one row per worker per South African day (unique on `memberId` and `date`): the day's `teamId`,
    check in time, place and accuracy, `locationMissing`, `photoState` (`NONE`, `STORED`, `DELETED`), check out
    time, kind, place, typed place and reason, `dayPart` (`FULL` or `HALF`), `source` (`CHECKED_IN` or
    `ADDED_BY_STAFF`) and `createdById`. Database checks keep the shapes valid (a checked in row has a time and a
    photo state, an added row has neither, a check out has both time and kind and is not before the check in, a
    manual sign out has a place and a reason).
  - `attendance_corrections`: the append-only notes.
  - `wages_settings`: a singleton row (`photoRetentionMonths` 1 to 24, `lastCleanupAt`). 8b adds the wages
    settings to it.
  - Row level security is on for all three, `anon` and `authenticated` have nothing, and the portal login has no
    grant (the frozen `EXPECTED_PORTAL_GRANTS` test is unchanged). The privacy coverage test classes every new
    column as staff data, never customer data.
  - The private storage bucket `attendance-photos` holds the selfies. Keys are built only from the attendance row
    id, a selfie is cleaned and shrunk to a plain JPEG before it is stored (at most 600,000 bytes), and the route
    that shows one (`/api/attendance/photo/[id]`) answers owner and manager only, with `private, no-store`.
- **Who sees what.** The owner sees everything, including the Workers page. The manager sees the Attendance page
  (check in, sign out all, early sign out, corrections, added days, selfies and map links) and nothing of PINs,
  rates or wages. Crew and field sessions get nothing from this module, and the portal login has no rights on it.
- **Audit lines (ids, dates and fixed words only; never a PIN, a place, a reason or a note).**
  `attendance.pin_set`, `attendance.job_title_set`, `attendance.checked_in`, `attendance.signed_out_all`,
  `attendance.signed_out_early`, `attendance.corrected`, `attendance.day_added` and `attendance.photos_removed`
  (with the count).
- **The PIN rules.** 4 to 6 digits. Stored as a salted `scrypt` hash, compared in constant time. Five wrong tries in
  a row lock that worker for 10 minutes (`MAX_PIN_FAILURES`, `PIN_LOCK_MINUTES` in `attendance/config.ts`); a right
  PIN clears the count, and the owner setting a new PIN clears the lock. A wrong PIN is saved (the count rises)
  even though the check in is refused. A worker with no PIN cannot be checked in.
- **Flags (shown, never blocking).** No check out (a check in counts as a full day), no location (check in or
  check out), added by staff, early sign out.
- **The check in route.** `/api/attendance/check-in` takes a multipart form (the worker, the PIN, the team, the
  position when readable and the selfie). Owner and manager only, other origins refused, the size limited. The
  phone shrinks the selfie before it is sent. Errors are logged as fixed words only.
- **Where the code lives.** `packages/core/src/attendance/` (PIN, check in, check out, corrections, board, workers,
  clean-up, labels, schemas, storage); the browser-safe helper `@ace/core/attendance-client`. Staff app:
  `apps/admin/src/app/(staff)/attendance/` and `apps/admin/src/app/(staff)/wages/workers/`, with the routes in
  `apps/admin/src/app/api/attendance/` and the notice mapping in `apps/admin/src/lib/attendance-notice.ts`.

### Known limits

- A crash between saving the selfie file and writing its row leaves an orphan file in the bucket. Nothing cleans
  it up.
- The clean-up handles at most 2,000 selfies in a run (10 batches of 200) and runs once a day, so a backlog
  clears over several days.
- Location is a record, not a proof. It is only as good as the phone, and nothing is compared with the garden's
  position.
- A day left open from an earlier date is not signed out by "Sign out all" (that is today only). Fix it with a
  correction.
- There is no check in without a camera: a phone with no camera, or with the permission refused, cannot check a
  worker in. The manager adds the day afterwards as an added day.
- The retention counts from the day's date, not from when the selfie was taken.
- The selfie input accepts a photo picked from the gallery on some phones (the camera attribute is only a hint),
  so a selfie is not proof of presence.
- PINs are 4 to 6 digits. If the database were ever leaked, an attacker could guess them offline despite the
  salted hash.

### Before real customer data goes in

- [ ] Apply the migration `20261215120000_attendance` on the live database (`prisma migrate deploy`) before
      deploying this stage, together with any earlier migrations that are still waiting there.
- [ ] Create the private `attendance-photos` bucket on the live project: `npm run storage:setup -w @ace/core`.
- [ ] Enter every worker's PIN and job title on the Workers page, and tell each worker their PIN yourself.
- [ ] Tell the workers in writing what is recorded (a selfie and the phone's location are recorded at check in
      and sign out; the selfie is deleted after 2 months; the times and places are kept with the payroll
      records) and that nothing is tracked in between.
- [ ] Day rates and the UIF reference are entered in stage 8b.
- [ ] Test a check in on a real phone over https, to make sure the camera and the location permissions work.

## Module 8b: Wages

Stage 8b turns the attendance record into pay. It is for the owner only: the manager sees the Attendance pages and
nothing about rates or pay. Nothing is sent to anyone: the owner downloads the payslips and shares them.

- **How pay is worked out.**
  - A fixed day rate per worker, with a "from" date (a worker can have several rates over time). A full day pays the
    rate in force on that day; a half day pays half of it, rounded up to the cent (`halfDayPay`).
  - Bonus and paid time off are added to gross pay. UIF is a flat percentage of gross (1% from the worker, with the
    employer adding 1% on top, shown and never deducted; no ceiling). Both percentages are settings (0% to 10%).
    Cash advances, loan repayments and fines are taken off after UIF. There is no overtime or Saturday rate.
  - Money is whole cents, rounded half up, in `wages/math.ts`.
- **Pay periods.** Half months: the 1st to the 15th (paid on the 15th) and the 16th to the last day (paid on the
  last day). One sheet per period (`pay_sheets`, unique on the period start). Opening the Wages page creates the
  current and the previous period; older periods are opened on demand, up to 800 days back.
- **The sheet's life.**
  - **Draft:** worked out live from attendance, rates and pay lines every time it is opened. Pay lines can be added
    and removed.
  - **Approved** (only on or after the last day of the period, and only with at least one worker, every day rated
    and no negative net pay): one frozen line per worker is written (`pay_sheet_lines`) and the period is locked.
  - **Paid:** the owner types the date paid (not before the period starts, not in the future). Payslips can be
    downloaded. A paid sheet is final.
  - **Reopen:** an approved, unpaid sheet can go back to a draft; the frozen lines are deleted and the reason is
    audited. Pay lines are kept.
- **The period lock.** Approve, mark paid, reopen and every pay line change take a per period advisory lock (salt
  10, `lockPeriod`), and so do the three attendance writes that can change a day (check in, correct a day, add a
  day). A worker's own lock (salt 9) is always taken first. A day in an approved or paid period cannot be
  corrected, added or checked in until the sheet is reopened. Signing out is never blocked (it does not change
  pay). Database triggers (`pay_sheets_guard`, `pay_sheet_lines_guard`, `pay_adjustments_guard`) enforce the same
  rules a second time: sheets cannot be deleted, a paid sheet cannot change, frozen lines cannot be edited,
  and pay lines only change while the sheet is a draft.
- **The tables (migration `20261216120000_wages`).** `worker_rates`, `pay_sheets`, `pay_sheet_lines`,
  `pay_adjustments`; `wages_settings` gains `uifEmployeeBps`, `uifEmployerBps` and `uifReference`. Named database
  checks keep the shapes valid (amounts, the period shape, the status shape, gross and net adding up). Row level
  security is on, `anon` and `authenticated` have nothing, and the portal login has no grant. The privacy coverage
  test classes every new column as staff data.
- **Documents.** The pay sheet PDF (any status; a draft says so on it) and one payslip PDF per worker (only when the
  sheet is paid), in the same ACE style as invoices. The data is built in `packages/core/src/wages/documents.ts`,
  the layouts are in `packages/ui/src/wages-pdf.tsx` and they are rendered in `apps/admin/src/lib/wages-pdf.ts`.
  The routes are `/wages/[sheetId]/pdf` and `/wages/[sheetId]/payslip/[memberId]`; both answer the owner only, with
  `private, no-store`.
- **Pages.** `/wages` (sheets), `/wages/[sheetId]`, `/wages/workers` (PIN, job title and day rates) and
  `/wages/settings` (UIF rates and reference, photo retention). All four are owner only, and a source scan test
  (`wages/owner-only.test.ts`) fails if any page, route or action file under `wages/` stops checking for the
  owner. `/attendance/days` (owner and manager) shows any range of days with the correction trail and the lock, and
  lets either of them correct a day of any age, today included, unless its period is approved or paid.
- **Audit lines (ids, counts, dates and fixed words only).** `wages.rate_set`, `wages.rate_removed`,
  `wages.settings_changed` (field names only), `wages.adjustment_added`, `wages.adjustment_removed`,
  `wages.sheet_approved`, `wages.sheet_paid` and `wages.sheet_reopened` (the only line that carries free text: the
  reason the owner typed).
- **Where the code lives.** `packages/core/src/wages/` (periods, math, schemas, labels, config, store, rates,
  settings, sheet, adjustments, lifecycle, documents), `packages/core/src/attendance/period-lock.ts` and
  `days.ts`, the layouts in `packages/ui/src/wages-pdf.tsx`, the PDF rendering in
  `apps/admin/src/lib/wages-pdf.ts`, the pages in `apps/admin/src/app/(staff)/wages/` and the notice mapping in
  `apps/admin/src/lib/wages-notice.ts`.

### Known limits

- No PAYE, SDL, UIF ceiling, leave balances or overtime. The sheet is a pay record, not a statutory return.
- A worker who changes team during a period still appears once, under their name on the sheet; the day's team moves
  no pay.
- A frozen line keeps the worker's name and job title as they were on approval; a later rename does not change a
  paid payslip.
- An approved or paid sheet keeps the UIF percentages it was approved with (frozen at approval, see Module 8c), so
  the payslip wording always matches the amounts. A sheet approved before the 8c migration has none frozen and shows
  the current setting. The UIF reference number is still shown as it is in the settings today.
- The day lock note on the attendance pages says a day is on an approved pay sheet, also when the sheet is paid.
- Payslips are not sent automatically. The owner downloads and shares them.
- The manager's commission is stage 8c. Nothing here pays or shows it.
- A sheet cannot be deleted; a wrong approved sheet is reopened and fixed, and a wrong paid sheet is corrected with
  a pay line on the next period.
- Approving a sheet on the last day of its period (payday) locks that same day, so a later check in or correction
  that day is refused until the sheet is reopened. Approve after the day's check ins are done.

### Before real data goes in (wages)

- [ ] Apply the migration `20261216120000_wages` on the live database (`prisma migrate deploy`) before deploying
      this stage, after `20261215120000_attendance` and any earlier ones still waiting.
- [ ] Enter every worker's day rate (with the date it starts) on the Workers page, and the UIF reference number on
      the Wages settings page.
- [ ] Open the sheet for the first period that is not yet paid. Older, already paid periods do not need a sheet.
- [ ] Check one sheet by hand against the workers' own records before the first payday, then approve and mark it
      paid only when it matches.

## Module 8c: Commission

Stage 8c works out the manager's monthly commission from the payments received. It is for the owner only: the manager
never sees it, not even which clients they brought in. Nothing is sent to anyone: the owner downloads the statement
PDF and sends it.

- **The three rules.** Commission is worked out on money actually received (never on what was invoiced), and a late fee
  never earns commission.
  - **Manager's own clients, monthly invoices:** 15% of each payment, for the first 12 months counted from the
    client's first monthly invoice.
  - **Owner's clients, first monthly invoice only:** 10% of each payment on the client's first monthly invoice.
    Later months earn nothing. A client with no "brought in by" set is the owner's.
  - **Once-off jobs:** 10% of each payment, to whoever brought the client in (the commission manager for an
    owner's client).
  - The three rates and the number of first-year months are settings (each rate between 0% and 50%, months 1 to
    60). Changing them changes every statement that is not approved yet.
- **The clawback.** If a payment that was already counted on an approved statement is later voided, or its invoice is
  no longer issued, the next draft takes the money back as a minus line (a clawback line). It is shown on the
  earliest draft month, so the owner sees it before it is approved.
- **Which payments a statement picks.** A statement for a month picks every payment received by the end of that
  month that is not counted yet, from the start date onwards. So a payment recorded late lands on the next statement
  that is still a draft. The pay date for a month is the 15th of the next month.
- **The data (migration `20261217120000_commission`).**
  - `Customer.broughtById`: the staff member who brought the client in (empty means the owner).
  - Six commission settings on `wages_settings`: `commissionManagerId`, `commissionStartsOn` (commission is off
    while either is empty), `managerMonthlyBps`, `ownerFirstInvoiceBps`, `onceOffBps` and `firstYearMonths`.
  - `commission_statements`: one per earner per month (unique), status DRAFT, APPROVED or PAID, with the same
    status shape checks as the pay sheets.
  - `commission_lines`: frozen when the statement is approved (rule, customer, invoice, date received, amount
    allocated, base, rate and commission). A draft is never stored as lines; it is worked out live each time.
  - **No foreign key on the allocation id** (`paymentAllocationId`). An allocation can grow (more of the same
    payment is allocated to the same invoice) or be removed, and a frozen line must outlive that without blocking it.
  - **Delta counting.** A draft counts only what is not yet counted for an allocation: the allocation's amount minus
    what earlier frozen lines already took. A grown allocation therefore adds a new line for the extra only, and
    nothing is counted twice.
  - **Clawback lines** carry the rule CLAWBACK, negative amounts and `reversesLineId` (unique: a line is reversed at
    most once). A database check keeps the two shapes apart: a normal line has an allocation and no reversal, a
    clawback has a reversal and no allocation.
- **Safety (owner only at three levels).**
  - **Core:** every commission function starts with `assertRole(actor, OWNER_ONLY)`.
  - **Admin:** every page, route and action checks `requireStaff(["OWNER"])`. Source scan tests fail if a page,
    route or action under `wages/` stops checking (`wages/owner-only.test.ts`), if the customer "brought in by"
    action or card stops being owner only, or if any file outside the owner's places uses a commission function
    (`customers/commission-owner-only.test.ts`).
  - **Database:** row level security on both tables, nothing for `anon` and `authenticated`, no grant for the portal
    login (including on `customers."broughtById"`), and two guard triggers (`commission_statements_guard`,
    `commission_lines_guard`) so a statement cannot be deleted, a paid statement is final, a statement cannot be paid
    before it is approved, and frozen lines can neither be edited nor written or removed outside approve and reopen.
  - **The manager never receives `broughtById`:** `getCustomer` leaves it out, and the audit line for changing it uses
    its own entity type, `commission_link`, which the customer's activity trail does not show.
- **Locking.** Approve, mark paid, reopen, the settings change and "brought in by" take one global advisory lock
  (salt 11, `hashtextextended('commission', 11)`, in `commission/store.ts`). The commission lock is taken first, then at
  most the customer row ("brought in by"); never the reverse. It is never held together with a worker's or a pay
  period's lock, so these cannot deadlock with attendance or wages.
- **Lifecycle.** Draft (live) to approved (only after the month has ended, and in month order; the lines are
  frozen) to paid (the owner types the date paid). An approved, unpaid statement can be reopened to a draft with a
  reason, as long as no later month is approved (frozen lines are deleted and the reason is audited). Audit lines carry ids, counts and fixed words only:
  `commission.settings_changed` (field names only), `commission.brought_by_changed`, `commission.statement_approved`,
  `commission.statement_paid` and `commission.statement_reopened` (the only one with free text).
- **Documents.** The statement PDF in the same ACE style as the pay sheets. The data is built in
  `packages/core/src/commission/documents.ts`, the layout is `packages/ui/src/commission-pdf.tsx` and it is rendered in
  `apps/admin/src/lib/commission-pdf.ts`. The route answers the owner only, with `private, no-store`.
- **Pages and routes.**
  - `/wages/commission`: the statements, newest month first (at most 36 shown); opening it creates the missing
    draft months from the start date.
  - `/wages/commission/<id>`: one statement, with approve, mark paid, reopen and the PDF link.
  - `/wages/commission/<id>/pdf`: the PDF.
  - `/wages/settings`: the commission settings form (manager, start date, the three rates, first-year months).
  - The customer page: the "Brought in by" card, shown to the owner only.
- **Where the code lives.** `packages/core/src/commission/` (config, labels, schemas, months, math, settings,
  brought-by, store, draft, statement, lifecycle, scene, documents), the layout in `packages/ui/src/commission-pdf.tsx`,
  the PDF rendering in `apps/admin/src/lib/commission-pdf.ts`, the pages in
  `apps/admin/src/app/(staff)/wages/commission/` and the notice mapping in `apps/admin/src/lib/commission-notice.ts`.
- **Follow-up to 8b: UIF percentages frozen.** An approved pay sheet now keeps the UIF percentages it was approved
  with (`uifEmployeeBps` and `uifEmployerBps` on `pay_sheets`), so changing the setting later no longer changes the
  wording of an old payslip. A sheet approved before this migration has no frozen percentages and shows the current
  setting. Reopening a sheet clears them.

### Known limits

- Commission tax and UIF on commission are for the accountant. Nothing here deducts or reports them.
- The screens support one earner: the commission manager. A client brought in by anyone else is not picked up.
- Money counted on an approved statement is never changed. A later correction is a minus line (clawback) or a new
  line on a later statement.
- A voided or removed payment is noticed when the next statement is drafted, not at the moment it is voided.
- Changing "brought in by", a rate or the first-year months applies to every payment since the commission start date
  that is not yet on an approved or paid statement, including payments that earned nothing before. Example: an owner
  client paid R1,500 a month from April earned nothing; set "Brought in by" to the manager in January and the next
  draft gets nine months at 15%, R2,025. After a statement is approved, a change only affects later statements.
- The first monthly invoice means the client's earliest ISSUED monthly invoice. Issuing an earlier month later moves
  it, and with it the first year and the owner's first invoice rule.
- Commission follows invoices issued in this system. Nothing is live yet, so each existing client's first live monthly
  invoice counts as their first. If the start date is set at go-live, every existing owner client's first live monthly
  invoice earns the manager 10% (for example 40 clients at R1,500 is about R6,000 on clients he did not bring in), and
  a long-standing client marked "Brought in by" the manager earns 15% for 12 months from its first invoice here. A
  per-client "earns from" date could be a small later follow-up.
- The list page works out each draft live, and shows at most 36 statements (older months roll into the first one).
- An anonymised customer shows as "Anonymised customer" on old statements.
- A month can be approved only after it ends, and in order (an earlier month first).
- Payments received before the start date earn nothing.
- The rates apply to every item that is not approved yet when they change.

### Before real data goes in (commission)

- [ ] Apply the migration `20261217120000_commission` on the live database (`prisma migrate deploy`) before deploying
      this stage, after `20261216120000_wages` and any earlier ones still waiting.
- [ ] In Wages, Settings: choose the commission manager and the start date (commission stays off until both are set).
      Choose the start date with the go-live trap in mind (see Known limits): for example set it only after the
      existing clients' first live monthly invoices are fully paid, or accept the extra commission.
- [ ] On each customer the manager brought in, set "Brought in by", but only where the first year should really start
      at the first invoice issued here. Everyone else stays on the owner.
- [ ] Check the first draft statement by hand against the payments before approving it.

## Module 9a: Reports

Stage 9a is a read-only business dashboard for the owner at `/reports`. It changes nothing, adds no table and needs
no migration. The manager and crew cannot open it (the page and the core both check for the owner) and do not see the menu link.

- **The month.** A small form (a list of months and a Show button, no JavaScript) picks the month. It offers the
  current South African month and the 35 before it. Anything else in the address bar shows the current month.
- **What it shows.** Money is whole cents shown as rand; dates are South African dates.
  1. **Money in the month.** Billed: the total of ISSUED invoices (not draft, not void) whose issue date in South
     Africa falls in the month, with the count. Received: the total of payments that are not voided, by the date
     received, with the count.
  2. **Owed to you today** (always as at today, whatever month is picked). For every ISSUED invoice: its total less
     what payments that are not voided allocated to it, kept only when above zero. The total, then by how late
     against the due date: Not yet due, 1 to 30 days late, 31 to 60 days late, 61 or more days late (amount and
     count each). Then the 10 bill-to customers owing the most, with how many days the oldest unpaid invoice is
     late (0 when not due). A tie on the amount goes to the one with the oldest late invoice. An anonymised client
     shows as "Anonymised client".
  3. **Clients today.** Counts of Leads, Active, Paused and Archived (anonymised clients left out), and how many
     clients were added in the month (anonymised ones left out).
  4. **Work in the month.** Visits done (COMPLETED) and visits missed (MISSED) with a visit date in the month.
  5. **Staff costs in the month, by pay date.** Approved or paid pay sheets with a pay date in the month: gross
     wages, employer UIF and net pay (added up from the frozen pay sheet lines). Approved or paid commission
     statements with a pay date in the month: the commission (clawback lines reduce it). Drafts are not counted.
  6. **The last 12 months**, oldest first, ending at the picked month: Billed, Received, Staff cost (gross wages,
     employer UIF and commission, by pay date), Expenses and Left over, where Left over is Received less Staff
     cost less Expenses (changed in 10c; it was Received less Staff cost), with the note "A rough guide to cash
     left. It does not include tax, assets or money owed to suppliers."
  7. **Expenses in the month:** the total of expenses that are not voided, by the date spent, by category (largest
     first), with a link to the owner's expense list.
- **Safety.** `getBusinessReport` starts with `assertRole(actor, OWNER_ONLY)` before it reads anything. The page
  calls `requireStaff(["OWNER"])`, and a source scan test (`reports/owner-only.test.ts`) fails if any page, route
  or action under `reports/` stops checking for the owner, or if the Reports menu link stops being owner only.
  Opening Reports first adds the monthly expenses that are due (`addDueMonthlyOrBusy`,
  `apps/admin/src/lib/expense-generate.ts`); when the database is busy the page still shows, with a notice.
- **Reads.** Grouped and narrow: payments, pay sheet lines, commission lines, customers and visits are grouped in
  the database; invoices are read with only the few columns needed (never their lines).
- **Where the code lives.** `packages/core/src/reports/` (math, labels, store, business) and the page in
  `apps/admin/src/app/(staff)/reports/page.tsx`.

### Known limits

- Staff costs are by pay date, not by the days worked or the month the commission was earned.
- Draft pay sheets and draft commission statements are not counted until they are approved.
- Credit and unallocated money (a payment not allocated to an invoice) is not netted against what is owed.
- The clients who owe the most are grouped by the invoice's bill-to customer (an agency that pays for its
  complexes shows once, with all of them).
- The CSV files for the accountant are on their own page (see Module 9b).

## Module 9b: Accounting export

Stage 9b lets the owner download four CSV files for a date range, for the accountant, at `/reports/export`
(linked from the Reports page as "Download for your accountant"). It is read only, adds no table and needs no
migration. The manager and crew cannot open the page or any of the downloads.

- **The range.** A small form (From and To dates and a button, no JavaScript). It starts on the previous full South
  African calendar month. The range counts both ends and can be at most 366 days; To may not be after today; dates
  before 2000 are not accepted. A range that cannot be read, is reversed, ends after today or is too long falls back
  to the previous month with a plain message. Each download link carries the range; a download asked for with a
  bad range is refused with a plain message (it is never quietly swapped for another range).
- **The files.** Each is its own owner-only GET route under `/reports/export/` (`invoices`, `payments`, `wages`,
  `commission`), answered as `text/csv; charset=utf-8` with `Cache-Control: no-store` and an attachment
  filename of `ace-<kind>-<from>-to-<to>.csv`.
  1. **Invoices** (`ace-invoices-...`): one row per ISSUED or VOID invoice whose issue date in South Africa is in
     the range (drafts never). Columns: Reference, Issue date, Due date, Customer number, Customer name, Billed to
     number, Billed to name, Type (Monthly or Once-off), Service month (YYYY-MM, empty for once-off), Status
     (exactly Issued or Void; paid or overdue is not a status), Total, Paid to date (allocations from payments that
     are not voided), Balance (Total less Paid to date; 0.00 for a void invoice).
  2. **Payments** (`ace-payments-...`): one row per payment received in the range, voided ones included. Columns:
     Date received, Payer number, Payer name, Amount, Reference, Applied to (the invoice references it was allocated
     to, in number order, joined with "; "), Unapplied (Amount less those allocations), Status (Received or
     Voided). A voided payment keeps its allocations as history, so they are still listed for it.
  3. **Wages** (`ace-wages-...`): one row per worker per APPROVED or PAID pay sheet whose pay date is in the range,
     from the frozen pay sheet lines only. Columns: Pay date, Period start, Period end, Worker, Job title, Days
     worked (full days plus half days counted as a half, for example 4.5), Gross, UIF taken from worker, UIF added
     by ACE, Other deductions, Net pay, Sheet status (Approved or Paid).
  4. **Commission** (`ace-commission-...`): one row per APPROVED or PAID commission statement whose pay date is in
     the range. Columns: Month (YYYY-MM, the month earned), Earner, Pay date, Payments counted (lines that are not
     clawbacks), Total commission (all lines added up, so clawbacks net off), Status (Approved or Paid).
- **Format.** UTF-8 with a byte order mark so Excel opens it correctly, CRLF line endings, a header row. Money is
  plain rand built from whole cents (no floating point): a dot, two decimals, no thousands separators, no currency
  symbol (1234.56, -12.30, 0.00). Dates are YYYY-MM-DD. Every text cell is quoted per RFC 4180 when it holds a
  comma, quote mark or line break, and a text cell that starts with = + - @ tab or carriage return gets a leading
  apostrophe so a spreadsheet never runs it as a formula (the money cells written from cents are left as numbers).
  Anonymised clients show as "Anonymised client" with their customer number kept.
- **Row limit.** A file whose range holds more than 20,000 rows is refused with "Pick a shorter range" instead of
  being cut short.
- **Audit.** Each download writes one audit line, `accounting.exported` (entity type `accounting_export`), with who,
  the file, the range and the row count, never any row data. A refused download writes nothing.
- **Safety.** Each core function (`exportInvoicesCsv`, `exportPaymentsCsv`, `exportWagesCsv`, `exportCommissionCsv`)
  starts with `assertRole(actor, OWNER_ONLY)` before it reads anything, and reads only the columns it needs. The page
  and every route call `requireStaff(["OWNER"])` first; the scan test `reports/owner-only.test.ts` fails if any
  page or route under `reports/` stops doing so, and `reports/export/download.test.ts` checks the download headers.
- **Where the code lives.** `packages/core/src/export/` (csv, range, labels, store, files), the shared response in
  `apps/admin/src/lib/export-download.ts`, and the page and routes in `apps/admin/src/app/(staff)/reports/export/`.

### Known limits

- No VAT columns: ACE is not VAT registered.
- No direct Xero, Sage or Pastel import format yet; the accountant maps the columns.
- The wages and commission files hold staff pay details; the page says so.
- The reasons payments were voided are not exported.
- Paid to date, balances and statuses are as they stand at the moment of download, not as at the end of the range.

## Module 10a: Expenses

The owner and the manager log business expenses from a phone; the owner sees, filters, totals, changes and
voids them, and sets up monthly expenses that add themselves. Reading the slip photo by machine (the planned
stage 10b) was dropped by the owner on 2026-12-16: slips are entered by hand and the photo is only kept as the
record. If it is ever wanted, it is a separate stage.

- **Code:** `packages/core/src/expenses/` (pure rules in `rules.ts` and `months.ts`, zod in `schemas.ts`,
  `categories.ts`, `expenses.ts`, `monthly.ts`, `slips.ts`, the bucket in `slip-bucket.ts`). Pages under
  `apps/admin/src/app/(staff)/expenses/`; uploads through `POST /api/expenses` and
  `/api/expenses/<id>/slip` (GET shows the slip). One menu link, Expenses, under Money (owner and manager); the
  owner reaches Monthly expenses and Categories through tabs on the Expenses page.
- **Tables:** `expense_categories` (nine seeded; switched off, never deleted), `expenses` (never deleted;
  voided with a reason; `forMonth` and the unique key `(monthlyExpenseId, forMonth)` stop a month being
  added twice), `monthly_expenses` (never deleted; switching off is final). RLS on, `anon` and
  `authenticated` revoked, nothing granted to `ace_portal`. Guard triggers refuse deletes and changes to a
  voided expense's amount or category.
- **Who:** owner everything; manager logs (date up to 60 days back, never ahead), sees only what he logged
  today, fixes his own entry the same day (date stays or becomes today), adds a slip to it. Every core entry
  point asserts its role first (`roles.test.ts` scans for it).
- **Slips:** private bucket `expense-slips`, JPEG only. The phone redraws the photo (long side 1600, at most
  1 MB, rotation applied, so no place or time data survives) and the server runs `cleanJpeg` again. A
  replaced slip keeps its old file. Slips are kept 5 years (tax records); nothing removes them.
- **Monthly generation:** lazy, when the owner opens `/expenses`, `/expenses/monthly`, the Dashboard or
  Reports. `generateDueMonthlyExpenses` holds advisory lock salt 12
  (`hashtextextended('expenses', 12)`); salts 6 to 11 belong to earlier modules. A change or switch off first
  adds every month already due with the old values.
- **Audit:** `expense.created`, `expense.generated`, `expense.edited` (field names; old and new values except
  the note), `expense.voided`, `expense.slip_added`, `expense.slip_replaced`, `expense_monthly.created`,
  `expense_monthly.changed`, `expense_monthly.switched_off`, `expense_category.created`,
  `expense_category.changed`.
- **Known limits:** a slip file whose row could not be written is removed on a best-effort basis; a file
  that cannot be removed then stays as an orphan in the private bucket. If the connection drops exactly as a
  slip is being saved, the database may keep the entry while the new slip file was already removed, so the
  owner should check an entry that shows no slip after an error (very rare). `/expenses` lists the last 36
  months; an entry dated before that is reachable only by its direct link. Totals are per month; the Dashboard
  (10c) shows the month's expenses against money collected.

## Module 10c: Owner dashboard

Stage 10c gives the owner a Dashboard at `/dashboard`: one page that answers "how is the business doing this
month?". It is read only, adds no table and needs no migration.

- **Who and where.** Owner only. It is the owner's landing page after signing in (`homePathFor` in
  `apps/admin/src/lib/home.ts`; `(staff)/page.tsx` sends the owner here) and the first link in his menu. The
  manager and crew still land on Customers, do not see the link and are refused if they open the address.
- **The month.** The same small month form as Reports (`?month=YYYY-MM`, the current month and the 35 before it;
  anything else shows the current month).
- **The figures.** Money is whole cents shown as rand; dates are South African dates.
  1. **Billed:** ISSUED invoices (not draft, not void) with an issue date in the month, with the count.
  2. **Collected:** payments that are not voided, by the date received, with the count and, when something was
     billed, a whole percent of Billed (half up; no percentage when Billed is zero).
  3. **Still outstanding:** what customers owe as at today, whatever month is picked: the total, the late part
     (due date before today, with its count) and the four ageing buckets. It has no last month comparison, because
     it cannot be known for a past day. A link goes to Reports for the list of who owes the most.
  4. **Expenses:** expenses that are not voided, by the date spent, with the total and each category (largest
     first), and a link to that month on the owner's expense list.
  5. **Staff costs:** gross wages, employer UIF and commission, by pay date, as on Reports. Drafts are not counted.
  6. **Left over:** Collected less Expenses less Staff costs, shown as a rough guide to cash left. It does not
     include tax, assets or money owed to suppliers.
- **Against last month.** Billed, Collected, Expenses, Staff costs and Left over each show, in plain words, how
  they compare with the month before (for example "R200.00 more than October 2099 (R1,000.00)", "less than" or "The
  same as"). It is taken from the 12 months already read, so there is no extra query. The wording is neutral and
  has no green or red, because "more" is good for Collected and bad for Expenses.
- **The 12 months.** A table, oldest first and ending at the picked month (highlighted): Billed, Collected,
  Expenses, Staff costs and Left over. It slides sideways on a phone.
- **Safety.** `getBusinessReport` starts with `assertRole(actor, OWNER_ONLY)` before it reads anything. The page
  calls `requireStaff(["OWNER"])` before it adds the due monthly expenses and before it reads, and a source scan
  test (`dashboard/owner-only.test.ts`) fails if that order changes, if the manager is named, or if the menu
  link is shown to anyone but the owner. When the database is busy while the due monthly expenses are added, the
  figures still show with a notice and the rest appear on the next visit.
- **Where the code lives.** The maths, words and report are in `packages/core/src/reports/` (`math.ts`,
  `labels.ts`, `business.ts`; the page does no maths). The page is
  `apps/admin/src/app/(staff)/dashboard/page.tsx`.

### Known limits

- Still outstanding cannot be shown for a past day (that needs stored snapshots, a later stage).
- Left over is cash in less cash out recorded here. It is not profit: it leaves out tax, assets, money owed to
  suppliers and money owed to ACE.
- Staff costs are by pay date and expenses by the date spent, so a month can look high or low when a pay date or a
  large purchase falls near its edge.

## Error alerts

When a page, button or route fails unexpectedly, the owner gets a short email. There is no new table, no new
service and no new package: it uses the Resend email setup that already sends sign-in codes and invoices.

- **What triggers an alert.** Any unexpected server error in a page, a server action, a route or the proxy of
  either app. Each app's `src/instrumentation.ts` has an `onRequestError` hook (beside the start-up checks in
  `register()`) that passes only the method, the route pattern and the route type on to
  `reportRequestError` in `@ace/core/alerts`. Redirects and "not found" never alert: Next.js does not report them
  to the hook, and `reportRequestError` also skips any error whose digest marks a redirect, a not found or a
  similar Next.js signal. Only the Node.js runtime alerts (both apps run on it).
- **What the email holds.** Fixed fields only: which app ("Staff app" or "Client portal"), the time in South
  African time, the route pattern (for example `/(staff)/invoices/[id]/page`, never the address the person
  visited), the route type in plain words, the method, the error class name and the error code. The error code
  is the error's `digest`; search for it in the Vercel logs to find the full error. Every field is checked against
  a safe pattern and replaced by fixed words when it does not match, so free text cannot get in. It never holds
  the error message, the stack, the visited address or query string, headers, cookies, the request body or any
  client details. Subjects are fixed: `ACE alert: something broke in the Staff app` and
  `ACE alert: something broke in the Client portal`.
- **The limits.** At most one alert per distinct error per hour (the key is the digest, else the error class and
  route pattern) and at most 5 alerts an hour per server instance. The count is kept in the server's memory
  (`throttle.ts`), so a restart starts it again, and on Vercel several server instances may each send a few.
  The cost of a very bad day is therefore a few emails more than 5, never a flood.
- **Fail-safe.** `reportRequestError` never throws and gives up after 3 seconds (`ALERT_TIMEOUT_MS`, both a timer
  and the email request's own timeout). The hook awaits it. For route handlers and server actions Next.js waits for
  the hook, so the email goes out before the function can be frozen. For page renders Next.js does not wait (it
  drops the promise the hook returns), so there the email goes out after the page has been sent, and on Vercel
  such an alert may occasionally be delayed or lost. Both hooks also wrap their whole body in a try with an empty
  catch, so nothing here can ever break the real response. Only a request that already failed pays for this, and
  only when an email is really sent. A throttled, skipped or not set up case returns at once. A failed send logs one
  fixed line (`Error alert could not be sent.`) with no address and no status.
- **Settings.** Three server settings, all needed: `ERROR_ALERT_TO` (the owner's address, the same value in both
  apps), `RESEND_API_KEY` and `EMAIL_FROM` (as for all email). If any is missing, or `ERROR_ALERT_TO` is not shaped
  like an email address, nothing is sent and one fixed line is logged (`ALERT_NOT_SET_UP_LOG`). Alerts never use
  the development console printer, so in development nothing is printed or sent.
- **The owner page.** `/settings/alerts` ("Error alerts" in the Settings menu, owner only) shows where alerts go
  (the address masked, for example `l***@gmail.com`, or "not set up") and a **Send a test alert** button. The
  button is a server action behind `requireStaff(["OWNER"])`. It sends one real email through the same sender
  (the hourly limit does not apply to a test) with the subject `ACE alert test: the Staff app can send alerts`, then
  shows a fixed sentence: sent, not set up or could not be sent. A source scan test (`owner-only.test.ts`) fails
  if the guard moves or another role is named.
- **Where the code lives.** `packages/core/src/alerts/`: `throttle.ts`, `format.ts` (cleans the fields, builds the
  email, masks the address) and `report.ts` (`reportRequestError`, `sendTestAlert`, `alertSetup`). It is exported
  as `@ace/core/alerts` and imports only the existing email sender, never the database, so the client portal
  (which runs with a restricted database login) can use it. A scan test in the admin app
  (`apps/admin/src/instrumentation.test.ts`) checks that neither hook passes the visited address, headers or the
  error message on.

### Known limits

- Errors in the browser itself (for example a button whose page script breaks before it reaches the server) are
  not reported. Only errors on the server are.
- An alert can land in spam. The test alert is how to check, and marking it "not spam" helps.
- The limit is per server instance, so a bad day can bring a few more than 5 an hour.
- The test button checks the staff app's settings only. The portal's own copy of `ERROR_ALERT_TO` has to be set to
  the same value by hand in the hosting dashboard.
- Work done after the reply is sent is not alerted, it is only logged. For example the sign-in code emails in
  `apps/portal/src/app/sign-in/actions.ts`, and the welcome emails and portal access after a quote is accepted. A
  client who never gets a sign-in code therefore produces no alert.
- Errors the app catches itself and shows as a message are not alerted. Only unexpected errors that escape reach
  the hook.
- Errors outside a request cannot alert: a start-up failure, a failed deploy, or the whole site being down.
- If Resend itself is down, or rejects the sender domain, real alerts fail silently. The only trace is one Vercel
  log line, `Error alert could not be sent.`, and only the test button shows the failure.
- Errors in the Edge runtime are not alerted. There are none today.
- For page renders Next.js does not wait for the hook, so such an alert may occasionally be delayed or lost on
  Vercel (see Fail-safe above).

## Importing existing agreements

For go-live: the owner loads the monthly agreements of clients ACE already looks after. Design:
`docs/superpowers/specs/2026-12-17-agreements-import-design.md`.

- **Screen:** `/customers/import-agreements`, owner only. Choose the first month of service to bill, download a list
  of properties without a monthly agreement, fill in prices, upload, preview (with the total per month), confirm. All
  good rows are created in one transaction, or none. Nothing is sent to anyone.
- **Stored as:** an `ACCEPTED` quote with one priced monthly line, a normal quote number, `importedAt` and
  `billFromMonth`. Its start date is the earlier of the import day and the 1st of the first billed month, so visits
  can be scheduled at once. Code: `packages/core/src/agreements/`.
- **Invoicing:** a property is never billed (run or catch-up) for a month before its `billFromMonth`, also through a
  later quote that replaced the imported one, and is never billed a part month.
- **Clients:** hidden from the portal. No link, no PDF.
- **Staff:** shown as "Imported agreement". It cannot be revised, linked or reversed; a price change is a new quote.
  The owner can remove it while no invoice that is not void uses it.
- **Commission:** a customer with an accepted imported agreement never earns the first-invoice share. The manager's
  monthly share on customers the manager brought in is unchanged.

## Staff menu

The top menu of the staff app is a row of plain links (Dashboard for the owner only, My day, Customers) and drop-down groups: Sales, Work, Money,
People, Reports and Settings. Reports has its own group because the owner asked for it that way.

- **Where the rules live.** `apps/admin/src/lib/nav-items.ts` is the one place that decides who sees which link
  (`buildNav(role, waitingReports)` returns plain data). A group with no visible items is left out, so a crew member
  sees only My day and Customers, and only the owner gets the Dashboard link, first in the row. The menu hides links for convenience only; every page and action still checks the
  role itself.
- **How to add a link.** Add it to `buildNav` under the right group and the right role test, then add the href to the
  lists in `apps/admin/src/lib/nav-items.test.ts`. That test fails if the href has no `page.tsx`, and if a manager
  would get a link under wages, reports or settings.
- **The component.** `apps/admin/src/app/(staff)/main-nav.tsx` is a client component that gets the finished list and
  draws it. It never sees role names. Its pure logic (which group the current page belongs to, what is open) is in
  `apps/admin/src/lib/nav-state.ts`, with unit tests. The Money group and Payments carry the waiting payment reports
  badge, shown as 99+ above 99.
- **Behaviour.** A mouse opens a group on hover (it closes 150 ms after the pointer leaves) and a click keeps it open
  until it is clicked again, Escape is pressed, or the person clicks elsewhere. On a touch screen there is no hover:
  a tap opens or closes the group. Sub-menus (Routes, Wages) fly out to the right on wide screens (1024 px and up) and open inline,
  indented, on narrow ones. ArrowDown on a group opens it and moves into it; the arrow keys, Home and End move between
  items, Right and Left enter and leave a sub-menu, Escape closes and returns to the button.
- **Without JavaScript** the drop-downs cannot open, so the component also writes every group link as a flat list
  inside a `noscript` block.

## Working agreement

- Small steps. One module at a time. Nothing goes live without the owner approving it.
- Every change passes `npm run check` (types, lint, tests, formatting) before it is committed.
- The same checks run automatically on GitHub for every change.
- A test environment and a live environment, with separate databases. Live data is never used for testing.
