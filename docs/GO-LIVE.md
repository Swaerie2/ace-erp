# Go-live runbook for ACE Garden Services

This is the one list to follow when the ACE system goes live. It is written for the owner, not a developer.
Every step says who does it:

- **You** do accounts, billing, passwords, keys and anything that needs a phone or a bank.
- **Claude** does everything else (settings, deploys, checks) and never sees your passwords or keys.

## 1. What this is and the order of work

Nothing is live yet. Today there is one **development** Supabase project (in Frankfurt) that holds made-up data only.
Real customer data must go into a **new live Supabase project**. The development project is never reused for real
clients, because its customer numbers were used up by tests.

The system is two websites that share one database:

- the staff app at `app.acegardens.co.za`
- the client portal at `portal.acegardens.co.za` (this is the address the docs use everywhere; confirm it in phase A)

The order of work:

1. Phase A: you create the accounts.
2. Phase B and C: the live database and the private photo storage.
3. Phase D and E: Claude sets the environment variables and deploys both apps.
4. Phase F: first-run setup inside the app.
5. Phase G: safety checks. No real client data goes in until phase G is ticked.
6. Phase H: after go-live.

Two rules that never change: passwords and keys are typed only into the provider's own page or your own terminal
window (never into chat or a file), and the live keys are kept only in the Vercel dashboard.

## 2. The runbook

### Phase A: accounts you create

- [ ] **You:** create a new Supabase project for live use. Choose the Cape Town region if Supabase offers it. If it
      does not, tell Claude, because the cross-border transfer must then be recorded under POPIA section 72.
- [ ] **You:** move that project to a paid Supabase plan before photos build up (the free 1 GB of storage is not
      enough), and switch on backups.
- [ ] **You:** in the live Supabase project, under Authentication: turn **off** "Allow new users to sign up", set the
      minimum password length to 12 or more, turn on leaked password protection, and leave the rate limits on.
- [ ] **You:** create (or log in to) a Vercel account. Claude creates two projects in it: one for the staff app, one for
      the portal.
- [ ] **You:** create a Resend account and add the domain `acegardens.co.za`. Resend shows DNS records (SPF and DKIM).
- [ ] **You:** add those DNS records where the domain is managed, and wait until Resend says the domain is verified.
- [ ] **You:** create a Resend API key. Keep it for phase D (typed into Vercel only).
- [ ] **You:** create a Google Cloud project and turn billing on. Enable the **Geocoding API** and the **Routes API**.
- [ ] **You:** make one API key limited to those two APIs, and set a billing budget alert (an amount you are happy to
      spend a month, in rand).
- [ ] **You:** at the domain's DNS, add the two website addresses when Vercel asks (phase E). The public website
      `www.acegardens.co.za` is a separate project and is not touched.
- [x] **Decided (2026-12-16):** the portal address is `portal.acegardens.co.za` and the staff app is `app.acegardens.co.za`.

### Phase B: the live database

All 20 migrations must be applied to the **empty** live database, in this order. One command does it, and it applies
them in order by itself:

1. `20261118000000_init`
2. `20261118120000_customers`
3. `20261119120000_services`
4. `20261119140000_quotes`
5. `20261119150000_drop_property_fee`
6. `20261121120000_client_link`
7. `20261123120000_client_portal`
8. `20261127120000_invoices`
9. `20261127150000_company_profile`
10. `20261128120000_invoices_portal`
11. `20261205120000_jobs`
12. `20261208120000_portal_next_visits`
13. `20261208150000_portal_business_contact`
14. `20261211120000_route_places`
15. `20261212120000_route_day_plan`
16. `20261214120000_route_moves`
17. `20261215120000_attendance`
18. `20261216120000_wages`
19. `20261217120000_commission`
20. `20261218120000_expenses`

The database must be ready **before** either app is deployed. Your terminal window holds the live address only while
it stays open; nothing is written to a file, and the development settings file never overrides these values.

- [ ] **You:** from Supabase (Connect screen) copy the **direct** connection string (port 5432). It contains the
      database password.
- [ ] **You:** open a terminal in the project folder, then run this and paste the string when asked.

```powershell
$env:DIRECT_URL = Read-Host "Paste the direct connection string"
```

- [ ] **You:** apply every migration to the live database.

```powershell
npm run db:deploy
```

- [ ] **You:** tell Claude the result (success or the error text, with no passwords in it). Close the window.
- [ ] **Claude:** gives you read-only check queries to paste in the Supabase SQL editor: all 20 migrations are
      recorded, every table has Row Level Security on, and the `anon` and `authenticated` logins (and PUBLIC) have no
      access to any table. You paste the results back; Claude checks them.
- [ ] **You:** give the client portal its own database login. In the Supabase SQL editor, type this yourself with a new
      long random password (never in chat or git):

```sql
ALTER ROLE ace_portal WITH LOGIN PASSWORD 'type-a-new-long-random-password-here';
```

- [ ] **You:** from Supabase (Connect screen) copy the **pooled** connection string (port 6543) and change its user
      to `ace_portal` and its password to the one you just set. The pooled address normally wants the project
      reference after the user name (`ace_portal.<project reference>`); copy the shape Supabase shows. Keep it for
      phase D. This is `PORTAL_DATABASE_URL`.
- [ ] **Claude:** confirms the live database has the seven starting services and no customers (customer numbers start
      at `C-0001`).

The live database starts empty, so it has no staff account. Your owner account is created in your own terminal, so
the password never passes through anyone else. Set all three values first, otherwise a leftover development value
could be used by mistake:

```powershell
$env:DATABASE_URL = Read-Host "Paste the pooled connection string (port 6543)"
```

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL = Read-Host "Paste the Supabase project URL"
```

```powershell
$env:SUPABASE_SERVICE_ROLE_KEY = Read-Host "Paste the secret (service role) key"
```

- [ ] **You:** run the staff account command. It asks for your email, first name, role (OWNER) and a password typed
      twice (hidden). Do the same later for the manager (MANAGER) and any crew (CREW).

```powershell
npm run staff:create
```

- [ ] **You:** close the terminal window so the keys are forgotten.

### Phase C: private storage buckets

Three private buckets are needed. They must never be public.

- `job-photos`: JPEG only, at most 1 MB a file.
- `attendance-photos`: JPEG only, at most 600,000 bytes a file.
- `expense-slips`: expense slip photos. Private, JPEG only, at most 1 MB a file. Kept for 5 years (tax
  records); never empty it. `npm run storage:setup -w @ace/core` creates it with the others.

- [ ] **You:** open a new terminal window, then set the two values it needs (the same project URL and secret key as
      above):

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL = Read-Host "Paste the Supabase project URL"
```

```powershell
$env:SUPABASE_SERVICE_ROLE_KEY = Read-Host "Paste the secret (service role) key"
```

- [ ] **You:** create all three buckets. The command refuses to touch a bucket that is public, and leaves an existing
      private one alone.

```powershell
npm run storage:setup -w @ace/core
```

- [ ] **You:** close the window. (Alternative: create the three buckets by hand in the Supabase dashboard with the same
      settings.)
- [ ] **Claude:** checks that all three buckets are private: a photo address opened without signing in must fail.

### Phase D: environment variables

These are set in the Vercel dashboard only, never in a file or in git. **No values are written here.** Claude enters
every value that is not secret. You type the secret ones (marked **Secret**) into Vercel yourself. After changing a
`NEXT_PUBLIC_` value the app must be deployed again.

| Variable                        | App                          | What it is for                                                                                                                                         | Where to get it                                                       |
| ------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `DATABASE_URL`                  | Staff                        | The staff app's database connection (pooled, port 6543). Secret.                                                                                       | Supabase, Connect screen                                              |
| `DIRECT_URL`                    | Neither (your own terminal)  | Only used to apply migrations (phase B). Do not put it in Vercel.                                                                                      | Supabase, Connect screen (port 5432)                                  |
| `PORTAL_DATABASE_URL`           | Portal                       | The portal's own low-privilege `ace_portal` login. The portal will not start without it. Secret.                                                       | Built in phase B                                                      |
| `NEXT_PUBLIC_SUPABASE_URL`      | Staff                        | Staff sign-in. Public by design.                                                                                                                       | Supabase, Project Settings, API                                       |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Staff                        | Staff sign-in (the "publishable" key). Public by design.                                                                                               | Supabase, Project Settings, API Keys                                  |
| `SUPABASE_SERVICE_ROLE_KEY`     | Staff only, never the portal | Saves and reads job photos and selfies in the private buckets. Anyone holding it bypasses every rule. Secret.                                          | Supabase, Project Settings, API Keys ("secret" key)                   |
| `RESEND_API_KEY`                | Both                         | Sends sign-in codes, welcome emails, invoices, job reports and payment alerts. Secret.                                                                 | Resend, after the domain is verified                                  |
| `EMAIL_FROM`                    | Both                         | The sender name and address on every email, for example `ACE Garden Services <noreply@acegardens.co.za>` (the address must match the verified domain). | You and Claude decide; the shape is in `.env.example`                 |
| `ERROR_ALERT_TO`                | Both, the **same** value     | The owner's address for error alert emails (a short email when a page or button fails, no client details). Not secret, but private.                    | Your own inbox                                                        |
| `PORTAL_URL`                    | Both                         | The portal's public https address. The staff app builds client links from it and both apps use it in emails. Not localhost.                            | Phase E                                                               |
| `ADMIN_URL`                     | Portal (staff optional)      | The staff app's public https address. The portal fetches report photos from it. Not localhost, not a raw IP address.                                   | Phase E                                                               |
| `REPORT_MEDIA_SECRET`           | Both, the **same** value     | Lets the portal ask the staff app for job report photos. At least 32 random characters. The staff app will not start without it. Secret.               | You make it up (a long random string) and paste it in both dashboards |
| `GOOGLE_MAPS_API_KEY`           | Staff only                   | Finds map positions and drive times for route planning. Needs the Geocoding and Routes APIs. Secret.                                                   | Google Cloud, phase A                                                 |
| `MAPS_PROVIDER`                 | Neither                      | Development only ("fake" maps). **Leave it unset on live.**                                                                                            | Not needed                                                            |

Vercel sets `NODE_ENV` to production by itself. When the portal starts it checks its own settings and refuses to run
if one is missing, saying which (never showing a value).

- [ ] **Claude:** enters the non-secret values in each Vercel project.
- [ ] **You:** type each secret value into the right Vercel project yourself.
- [ ] **Claude:** reads back the list of variable **names** in each project and ticks them against the table.

### Phase E: deploy both apps on Vercel

- [ ] **Claude:** sets up two Vercel projects from the `ace-erp` repository: `apps/admin` (staff) and `apps/portal`
      (portal), both in the **Cape Town** region.
- [ ] **You:** attach `app.acegardens.co.za` to the staff project and the portal address to the portal project, and
      add the DNS records Vercel shows.
- [ ] **Claude:** sets `PORTAL_URL` and `ADMIN_URL` to the final https addresses, then deploys both apps.
- [ ] **You:** open the staff address and sign in with the owner account you made in phase B. The first time, scan the
      QR code with an authenticator app and type the 6-digit code.
- [ ] **Claude:** confirms both sites answer over https and that neither site is indexed by search engines.

### Phase F: first-run setup inside the app

Sign in as the owner. The pages are in the menu or at the address shown.

- [ ] **Company profile** (`/settings/company`): upload the logo and enter the company address. Documents issued before
      the address is entered keep none.
- [ ] **Invoice settings** (`/settings/invoices`): enter the bank details (bank, account holder, account number, branch
      code, account type) before the first invoice is issued. Check the once-off due days (14) and the late fee
      (R100). Enter the **alert email**, an address someone reads, so "I have paid" reports reach you. VAT stays off
      because ACE is not VAT registered.
- [ ] **Quote wording** (`/settings/quote-wording`): check the standard terms, the once-off terms (drafted by Claude from
      your description), the "Every visit on record" points and the business phone, email and website that clients
      see. Have a legal adviser read the terms once.
- [ ] **Services** (`/services`): check the seven starting services and their wording.
- [ ] **Customers:** import the real clients from a CSV spreadsheet (the app shows a preview first and saves nothing
      until you confirm). Imported customers have no consent date, so record the lawful basis (an existing customer
      relationship) first.
- [ ] **Monthly agreements** (Customers, Import agreements, owner only), after the customers: choose the first month
      of service this system must bill, download the list, type each monthly price, upload, and compare the total per
      month in the preview with what you bill today before you confirm. Nothing is sent to clients.
- [ ] **Contacts:** tick "OK to message on WhatsApp" only for people who agreed to it (and who have a cell number).
      Check the "Receives job reports" ticks, especially for complexes and managing agencies, before the first job is
      completed.
- [ ] **Teams and rounds** (Jobs, Teams): make the teams and their members, switch each complex on and add its units,
      then add the rounds.
- [ ] **Job settings** (`/settings/jobs`): choose how long job photos and signatures are kept (6 or 12 months).
- [ ] **Route settings** (`/settings/routes`): check the monthly caps suit your number of properties. Then open Routes
      and press **Find locations**.
- [ ] **Workers** (`/wages/workers`): for every worker enter the job title, the 4 to 6 digit **PIN** (tell each worker
      their PIN yourself), and the **day rate with the date it starts**.
- [ ] **Wages settings** (`/wages/settings`): enter the **UIF reference number**, and check the UIF percentages (1%
      employee, 1% employer) and how long selfies are kept (default 2 months).
- [ ] **Commission settings** (`/wages/settings`): leave commission **off** until you have read decisions 1 and 2 in
      section 3. It stays off until both a manager and a start date are set.
- [ ] **Expenses:** open Money, Expenses, Monthly expenses and add the fixed monthly costs (insurance, phone
      contracts and so on) with their first month. Check the categories under Expenses, Categories.
- [ ] **Expenses, the slip rule:** tell the manager that diesel and petrol need a photo of the slip, every time. He
      can fix his own entry only on the day he logged it; after that, the owner does.
- [ ] **Expenses, slips are typed by hand:** the system does not read slip photos (the owner chose to keep it
      manual), so there is no `ANTHROPIC_API_KEY` to create and nothing to add to the privacy notice for it. Slip
      photos are kept for 5 years (tax records); never empty the `expense-slips` bucket.
- [ ] **Dashboard:** nothing to set up. After you sign in you land on the Dashboard, your home page (it is also
      the first menu link). The manager and crew still land on Customers and cannot open it. Left over is a
      rough cash guide only: it does not include tax, assets or money owed to suppliers.
- [ ] **Brought in by** (on each customer): set it only for clients the manager really brought in, and only where
      their first year should start at the first invoice issued in this system. Everyone else stays on the owner.

### Phase G: safety checks before real data

- [ ] **Claude:** checks the secure cookies on the live https sites: the portal sets `__Host-ace-portal`, keeps it
      after a reload and clears it on Sign out; the staff field mode sets and clears `__Host-ace-field`.
- [ ] **Claude:** checks that Vercel overwrites the `x-forwarded-for` header (the docs say it does; the private client
      link rate limit relies on it).
- [ ] **You:** send one real sign-in email, one real invoice email with its PDF and one job report email to an inbox
      you control. Check they arrive (not in spam) and the PDFs open with the logo and company address.
- [ ] **You:** on a **real phone** over https, check: a check in with PIN, selfie and location; a job hand-over with
      before and after photos taken by the camera, a finger signature and Complete; the report email and its private
      link; a WhatsApp invoice link opened with no sign-in; the portal sign-in code. Try the WhatsApp link on both
      Android and iPhone if you can.
- [ ] **Location check:** the staff app used to send a security header that switched location off
      (`geolocation=()`), which would make every check in read "location blocked". It is corrected in the
      `fix-geolocation` change, which is now merged (PR 18). On the real phone, the check in must ask for
      location. The portal keeps location off on purpose.
- [ ] **You:** check the Supabase backups are on, then do a **test restore** to confirm it works. Photo files live in
      storage, not in the database; check what the backups cover.
- [ ] **You:** error alerts (built, still to be checked live). Sign in to the live staff app as the owner, open
      **Settings, Error alerts** (`/settings/alerts`), check it shows your address (masked), press **Send a test
      alert** and confirm the email arrives (look in spam too, and mark it "not spam"). Alerts need `ERROR_ALERT_TO`,
      `RESEND_API_KEY` and `EMAIL_FROM` all set (phase D). Not covered by alerts: errors in the browser itself (a
      page script that breaks before reaching the server), an alert landing in spam, work done after the reply is
      sent (such as a sign-in code email that fails: it is only logged), errors the app catches and shows as a
      message, anything outside a request (a failed deploy, the site being down), and a Resend problem (then real
      alerts fail silently and only the test button shows it). An alert for a failed page may occasionally be
      delayed or lost. See Known limits under Error alerts in `docs/ARCHITECTURE.md`. The test checks the staff
      app's settings; make sure `ERROR_ALERT_TO` is set to the same address in the portal project too.
- [ ] **You:** update the privacy notice. It must say that **property addresses are sent to Google** to find map
      positions and plan routes. The other services that handle personal data for ACE (Supabase and Vercel for the
      database and hosting, Resend for email) are named in the notice too (decided 2026-12-16: name all four, with where each keeps data).
- [ ] **You:** tell every worker **in writing** what is recorded: a selfie and the phone's location at check in and sign
      out, the selfie is deleted after 2 months, the times and places are kept with the payroll records, and nothing
      is tracked in between.
- [ ] **You:** register an Information Officer with the Information Regulator and keep the breach plan (the Regulator
      and affected people must be told if personal information is exposed).
- [ ] **Claude:** confirms the live keys exist only in the Vercel dashboards and no `.env.local` holds live values.
- [ ] **Claude:** runs `npm run check` and a full build one last time on the release.

### Phase H: after go-live

- [ ] **Invoices:** on or after the 20th, press **Create this month's invoices** (Invoices page). It makes **drafts
      only**. Review them, then issue. Pre clients are billed for next month (due the last day of this month), Post
      clients for this month (due the 25th). A client who accepts a quote after the run gets a part-month catch-up
      draft at once.
- [ ] **Invoices:** the first time, open one issued invoice and send it to yourself, then confirm the bank details and
      payment reference (the customer number) read correctly.
- [ ] **Payments:** record payments as they arrive. Check the reported payments from the portal arrive by email and
      in the Payments menu.
- [ ] **Wages:** open the sheet for the first period that is **not yet paid** (periods are the 1st to the 15th and the
      16th to the last day). Older paid periods do not need a sheet. Check one sheet by hand against the workers' own
      records, then approve it, pay, and mark it paid. Payslips come after Paid.
- [ ] **Commission** (if switched on): check the first draft statement by hand against the payments before approving.
      Approve in month order. The pay date is the 15th of the next month.
- [ ] **Photos:** check Job settings after a few weeks: storage used and the last clean-up. Check the Supabase storage
      size against your plan.
- [ ] **Google:** after the first week, check the Google Cloud bill is within your budget alert.

## 3. Decisions only you can make

**Decided with the owner on 2026-12-16** (the numbered list below keeps the reasons):

- **1. Commission start date:** clients loaded with the agreement import never earn the first-invoice 10%, so the
  start date no longer has to wait for their first invoices (changed 2026-12-17). Enter an existing client's
  agreement through the import, not as a new quote, or the 10% applies.
- **3. Existing clients' agreements:** the spreadsheet import is built (Customers, Import agreements), with one first
  billed month for everyone and an optional different month per row.
- **4. Addresses:** `app.acegardens.co.za` (staff) and `portal.acegardens.co.za` (clients).
- **5. Region:** Cape Town if Supabase offers it when the live project is created. If not, Frankfurt (as in
  development) and the POPIA section 72 transfer is recorded in the privacy notice and the go-live records.
- **6. Photos:** job photos and signatures kept 12 months, selfies 2 months.
- **7. Error alerts:** an email to the owner when something breaks (see phase G). Built: Settings, Error alerts
  (`/settings/alerts`); still to be checked on the live site.
- **8. Privacy notice:** names Google, Supabase, Vercel and Resend.
- **9. WhatsApp:** staff keep pressing the send button for invoice and report links. Automatic sending stays a later
  option.
- **Still open:** 2 is information only. **10. Legal reading** of the quote terms and the basis for imported
  customers needs a lawyer or the Information Regulator's guidance; it is yours to arrange.

1. **Commission start date (the go-live trap).** (Handled for imported agreements, see above. It still applies to
   any existing client entered as a new quote.) "First monthly invoice" means the first invoice **issued in this
   system**. If the start date is set at go-live, every existing client's first live monthly invoice counts as their
   first, so the manager earns 10% on clients he did not bring in (about R6,000 for 40 clients at R1,500 a month). A
   long-standing client marked "Brought in by" the manager would also earn 15% for 12 months from its first invoice
   here. Choose one: set the start date only after the existing clients' first live invoices are fully paid, or accept
   the extra commission. A per-client "earns from" date could be built later.
2. **Changing "Brought in by", a rate or the first-year months back-dates.** It applies to every payment since the
   start date that is not yet on an approved statement, including payments that earned nothing before. Example: an
   owner client paying R1,500 a month from April, set to the manager in January, gives the next draft nine months at
   15%, which is R2,025. Once a statement is approved, a change only affects later statements.
3. **Existing clients' current agreements.** Decided and built: the agreement import (phase F).
4. **Portal address.** The docs use `portal.acegardens.co.za`. Confirm.
5. **Region.** If Supabase has no Cape Town region, record the POPIA section 72 basis for the transfer.
6. **How long to keep photos** (job photos 6 or 12 months; selfies 2 months by default).
7. **Error alerts:** decided: email through Resend (phase G).
8. **Privacy notice:** whether to name Supabase, Vercel and Resend as well as Google (phase G).
9. **WhatsApp:** invoice and report links are sent by staff pressing a button (no automatic sending). Sending by
   Meta's business service would be a later decision.
10. **Legal reading** of the quote terms, and the lawful basis for imported customers.
