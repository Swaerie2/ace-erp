# Expenses, owner dashboard and slip reading (Module 10) design

Date: 2026-12-16. Owner approved the design in chat on 2026-12-16. Stages: **10a Expenses**, then **10c Owner dashboard**, then **10b Slip reading**. Each stage is built, reviewed and merged on its own.

## Why

The owner wants one place that shows money coming in against money collected and still owed, plus what the business spends, so the month's result is visible at a glance. The manager buys diesel and petrol and must be able to log it on the spot, from a phone, with the slip. Today nothing records expenses at all.

## Decisions made with the owner

1. **Slip reading:** an AI vision service reads the slip and the person confirms the filled-in form before saving (10b). Typing by hand always works.
2. **Who sees what:** the owner and the manager can both log expenses. The manager can see and fix only his own entries on the day he logs them; after that they lock. Only the owner sees the full list and all totals, and only the owner can edit, void or re-categorise anything. Nothing is deleted: a wrong entry is voided with a reason. Every change is in the audit trail.
3. **What an expense records:** date, amount, supplier, category, how paid (cash, card, EFT), optional note, optional slip photo. Fuel also records litres. No VAT fields (ACE is not VAT registered). No team, vehicle or client link in this module.
4. **Dashboard:** the owner's home page after sign in (first link in the menu). The Reports page stays as the detailed month by month view and gains expenses.
5. **Monthly expenses (added by the owner):** some expenses are a fixed amount every month (for example insurance). The owner sets them up once and the system adds the expense each month by itself.
6. **Slips (added by the owner):** a slip is NOT needed for expenses in general. It IS required for diesel and petrol.

## Stage 10a: Expenses

### Pages (staff app)

- `/expenses` (owner and manager). Owner: the full list for a chosen month (month picker like Reports), totals by category, filters for category and "paid by", a link to each entry, and "Add expense". Manager: "Add expense" and "Logged today by you" (only his own entries from today, each with Fix and nothing else). A crew member has no access.
- `/expenses/new` (owner and manager): the add form, built for a phone (large controls). Fields: Category, Amount (rand), Date (default today, cannot be in the future, at most 60 days back for the manager, any past date for the owner), Supplier, Paid with, Litres (shown for diesel and petrol), Note, Slip photo (camera or file; required for diesel and petrol, optional otherwise).
- `/expenses/[id]` (owner; the manager only for his own entry logged today): details, the slip photo, and the audit trail. Owner actions: Edit (amount, date, supplier, category, paid with, litres, note), Replace or add slip, Void with a reason. The manager: Fix (same fields except he cannot void or change the date to before today).
- `/expenses/monthly` (owner only): the list of monthly expenses (see below) and "Add monthly expense".
- `/expenses/categories` (owner only): the category list (add, rename, switch off, tick "needs a slip", tick "asks litres").

### Monthly expenses

A monthly expense is a **template**: name, supplier, category, amount, paid with, day of the month it goes off (1 to 28), the first month, an optional last month, and a note. Owner only.

- The system turns a template into real expense rows by itself, one per month, from the first month up to and including the current month, once that month's charge day has been reached. This runs when the owner opens Expenses, the Dashboard or Reports (the same lazy, safe-to-repeat pattern as the commission statements), and is guarded so the same month is never added twice.
- A generated row is a normal expense (marked "Monthly", with a link to its template). It needs no slip. The owner can edit or void a single generated row.
- Changing a template's amount applies from the NEXT month that has not yet been generated; rows already generated keep their amount. Ending a template (last month or switching it off) stops future rows only.
- A template cannot be deleted once it has generated rows; it is switched off.

### Rules

- Money is whole cents; amount must be above zero and at most R1,000,000.
- Diesel and petrol (categories ticked "needs a slip") must have a slip photo when logged. Ruling: only the owner may log one without a slip, and must then type a reason in the note; the manager cannot. The owner can add a slip to an entry later.
- Slip photos: JPEG only, resized and re-encoded with all metadata (including location) stripped (reuse the existing attendance/job photo pipeline), stored in a new PRIVATE bucket `expense-slips`, shown only through staff-only routes. Kept for 5 years (tax records); no automatic deletion in this module.
- A void keeps the row and the photo; voided rows are excluded from every total.
- Dates are South African dates. Whole-day edits by the manager use the South African "today".
- Audit entries for: created, edited (before and after, field names only for the note), voided, slip added or replaced, monthly template created, changed, switched off, and category changes.
- Owner-only guards on every owner entry point (`assertRole`), and a scan guard test like the wages and reports ones. A manager can never read another person's entry or a total.

### Data (needs a migration, applied only with the owner's yes)

- `expense_categories`: id, name (unique among active), slipRequired, asksLitres, active, sortOrder, createdAt. Seeded: Diesel (slip, litres), Petrol (slip, litres), Vehicle repairs and service, Tools and equipment, Materials and plants, Chemicals, Insurance, Phone and data, Other.
- `expenses`: id, categoryId, amountCents, spentOn (date), supplier, paidWith (CASH, CARD, EFT), litresMilli (nullable, thousandths of a litre), note, slipKey (nullable storage key), slipAddedAt, source (MANUAL or MONTHLY), monthlyExpenseId (nullable), loggedById (staff id), createdAt, updatedAt, voidedAt, voidReason, voidedById. A unique index on (monthlyExpenseId, forMonth) where monthlyExpenseId is not null so a month can never be generated twice. CHECK constraints: amount between 1 and 100000000; litres null or positive; voided rows have a reason.
- `monthly_expenses`: id, name, supplier, categoryId, amountCents, paidWith, dayOfMonth (1 to 28), startsMonth (date, first of month), endsMonth (nullable), active, note, createdById, createdAt, updatedAt.
- Row Level Security on, REVOKE for `anon` and `authenticated`, no `ace_portal` access (the portal never sees expenses). Guard triggers: a voided expense cannot be un-voided or have its amount changed; an expense's category and amount may not change when `voidedAt` is set (same style as the wages and commission guards).
- Advisory lock for monthly generation (next free salt after 11, so salt 12).

### Out of scope for 10a

Slip reading (10b), the dashboard (10c), VAT, team or vehicle or client links, reimbursements to the manager, budgets, CSV export of expenses (a later small addition to the accountant export), offline logging.

## Stage 10c: Owner dashboard

`/dashboard` (owner only, first menu link and the page the owner lands on after sign in; other roles keep today's landing page). For the chosen month (default current), each figure shown with last month beside it and the difference:

- **Billed** (money coming in): issued, not void invoices with an issue date in the month.
- **Collected**: non-voided payments received in the month, and the percentage of Billed.
- **Still outstanding**: all unpaid issued invoice balances as at today, with the part that is late (past due date) and the ageing buckets already used on Reports.
- **Expenses**: non-voided expenses with a date in the month, total and by category (largest first).
- **Staff costs**: gross wages plus employer UIF plus commission, approved or paid, by pay date (as on Reports).
- **Left over** = Collected minus Expenses minus Staff costs, labelled a rough cash guide.
- A 12 month strip of Billed, Collected, Expenses and Left over.

The dashboard reuses the Reports calculations (extend, do not duplicate). The Reports page gains an Expenses block and the 12 month table gains an Expenses column. No new money definitions: expenses are by `spentOn`.

## Stage 10b: Slip reading

- On `/expenses/new`, after a photo is chosen, the page sends it to the server, which strips metadata, resizes, stores it, sends the cleaned image to Claude's vision model (model id `claude-haiku-5-5`, configurable by environment variable) with a fixed instruction to return only JSON: total amount, date, shop name, litres (if fuel), fuel type (diesel or petrol if shown), and a confidence note. The server validates the JSON with zod; anything invalid is treated as "could not read".
- The form is filled with the reading and every filled field is highlighted for checking; the person edits and taps Save. Nothing is saved from the reading alone.
- Failure, a timeout (12 seconds), no key configured, or the daily limit reached all lead to the same plain message and a blank form to type into; the photo is kept.
- Limits: at most 40 readings per person per day and 200 per day in total (settings, owner editable), a lock so one slip cannot be read twice at once, and an audit entry per reading (who, when, ok or failed; never the image or the text read).
- The API key `ANTHROPIC_API_KEY` is server-side only, created by the owner (go-live item). The privacy notice must say slip photos are sent to Anthropic to be read. Prompt-injection safety: the model's output is only data parsed into fixed fields; text in a slip can never trigger an action.

## Testing

Pure unit tests (money, dates, monthly generation maths, reading parser), database tests with made-up data only (names "ZZ E2E", dates in 2099, rolled-back transactions, run only with `node scripts/test-db.mjs`), owner-only scan guards, route handler tests, and a real-browser check at phone size for each stage with the owner's yes (it writes to the shared development database).

## Go-live items added by this module

Apply the new migration(s); create the private `expense-slips` bucket; (10b) create `ANTHROPIC_API_KEY`; update the privacy notice; enter the monthly expenses (insurance and so on); tell the manager the rules (slips for diesel and petrol).
