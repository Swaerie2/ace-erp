# Module 8: attendance, wages and manager commission

Status: Design approved by the owner in conversation (2026-12-15). Not built yet. Builds on Module 6 (teams, team members, rounds, visits), Module 5 (invoices, payments) and the shared PDF branding. Built in three stages (8a, 8b, 8c), each reviewed and merged on its own.

## Purpose

ACE pays its garden workers a fixed rate for every day worked, twice a month, and pays its manager commission on the business he brings in. Today none of this is recorded. This module records who worked each day (with proof: time, place, photo), turns that into a wages sheet and payslips, and works out the manager's commission from real client payments. Wages and commission are owner-only.

## Decisions (owner, 2026-12-15)

1. **Pay basis: a fixed rate per day worked.** Half days exist. Each worker has their own day rate, kept as a history with a "from" date. Hours do not drive pay.
2. **Extra pay lines:** bonus, paid time off (added to gross), and cash advance, loan repayment, fine (taken off after UIF), each with a note. No overtime or Saturday rate.
3. **Pay periods are half-months:** the 1st to the 15th (paid on the 15th) and the 16th to the last day of the month (paid on the last day).
4. **UIF:** 1% of gross pay is taken from the worker and the employer adds 1% (shown, not deducted). Flat on gross, **no monthly ceiling** (owner's choice; a ceiling can be added later as a setting). Everyone on the sheet pays it.
5. **Check in and out is done by the manager** (or the owner) on their own phone while signed in. The worker types their PIN on that phone. Each check in records server time, GPS location and a selfie.
6. **Location is recorded wherever the team is.** No near-the-depot check. If the location cannot be read the check in still counts and is flagged "no location".
7. **A check in with no check out counts as a full day** and is flagged "no check out".
8. **Check out:** a "Sign out all" button for the manager (one tap, his phone's location, no PINs or selfies), and a manual sign out for one worker who leaves early (time, place and a required reason).
9. **Team for the day.** A worker has a usual team. At check in the manager can put a worker in a different team for that day (the rotating worker). The day's team does not move any jobs and does not change pay.
10. **Photos are deleted after 2 months.** The attendance records stay.
11. **Payslips:** one PDF per worker per period, available once the sheet is marked paid. Downloaded and shared by the owner. Nothing is sent automatically.
12. **Commission** (rates are settings): a client the manager brought in earns him 15% of what the client pays on each monthly invoice for the first 12 months of that client; a monthly client the owner brought in earns him 10% once, on what is paid against the client's first monthly invoice; every once-off invoice earns him 10%, whoever found the client. Earned only on money actually paid. Payments received in a calendar month are paid out on the 15th of the next month.
13. **Statements are owner-only.** The owner sends the manager a PDF. The manager has no commission page.
14. **Manager pay:** commission only. He is not on the wages sheet.
15. **Not covered:** PAYE and any tax on wages or commission, SDL, whether UIF applies to the commission, leave balances, overtime.

## Stages

| Stage             | Delivers                                                                                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **8a Attendance** | PINs, check in and out with selfie and location, the day's team, sign out all, early sign out, corrections, the attendance page for owner and manager, photo cleanup. No money yet. |
| **8b Wages**      | Day rates, the pay sheet per half-month with UIF and extra lines, approve and mark paid, the sheet PDF, payslip PDFs, wages settings. Owner only.                                   |
| **8c Commission** | "Brought in by" on customers, the commission rules, monthly statements (draft, approve, paid), clawbacks, the statement PDF. Owner only.                                            |

## Who sees what

- **Owner:** everything.
- **Manager:** the Attendance page only (check in and out, sign out all, early sign out, corrections for the days he handles). No rates, no wages, no commission, no PINs of others.
- **Crew and field sessions:** nothing from this module.
- **Portal login (`ace_portal`):** no grant on any new table. The frozen portal rights test must still match exactly.
- All new tables have row level security and no public access, like the other staff tables.

## 8a: Attendance

### Data (one migration, shown to the owner before it is applied)

- **TeamMember** gains `pinHash`, `pinSalt`, `pinSetAt`, `pinFailures`, `pinLockedUntil` and `jobTitle` (default "Garden worker", printed on payslips). The member's own `teamId` stays and means the usual team.
- **Attendance:** one row per worker per South African day (`memberId`, `date`, unique together). Fields: `teamId` (the day's team), `checkInAt`, check-in `lat`, `lng`, `accuracyMeters`, `locationMissing`, `photoState`; `checkOutAt`, `checkOutKind` (`ALL`, `MANUAL`), check-out `lat`, `lng`, `checkOutPlace` (typed), `checkOutReason`; `dayPart` (`FULL` or `HALF`); `source` (`CHECKED_IN` or `ADDED_BY_STAFF`); `createdById`. Two check ins on one day are one row.
- **AttendanceCorrection:** append-only note per change (`attendanceId`, `byId`, `at`, `note`, `before`, `after` as JSON). Corrections never overwrite silently.
- **AttendanceSettings** is part of the singleton `WagesSettings` (below): `photoRetentionMonths` (default 2).
- Private storage bucket `attendance-photos`, created with the owner's yes the same way the job photo bucket was; keys are built only from record ids.
- Personal data classing: the privacy coverage test must class every new column (selfie, location, PIN hash are staff data, never customer data).

### Behaviour

- **PIN.** 4 to 6 digits, set and reset only by the owner on the Workers page. Stored as a salted `scrypt` hash. The manager picks the worker first, so the PIN is checked against that one worker only. Five wrong tries lock that worker for 10 minutes. A PIN with nobody signed in does nothing; there is no PIN sign-in.
- **Check in.** Manager taps a worker, the worker types the PIN, the phone takes a selfie and reads its location, the server stamps its own time. The day's team defaults to the usual team and can be changed for the day. Only today's date, and only if the worker has no open check in today.
- **Sign out all.** Checks out every worker who is checked in and not yet out, at the server time, with the manager's phone location. `checkOutKind = ALL`.
- **Early sign out.** The manager picks one worker, sets the time (default now, never before the check in, never in the future), a typed place and a required reason; his phone's location is added when available. `checkOutKind = MANUAL`.
- **Corrections.** Owner or manager can mark a day half or full, add a missing check out time, or add a day that has no check in (`source = ADDED_BY_STAFF`, reason required). Each is a correction note with the person's name. A day on an approved pay sheet can only be corrected after the owner reopens that sheet.
- **Flags** (shown, never blocking): no check out, no location (check in or check out), added by staff, early sign out.
- **Retention.** A cleanup removes selfie files and sets `photoState = DELETED` once a photo is older than the retention months. Same approach as the job photo cleanup. The rows stay.
- **Privacy notice.** Staff are told what is recorded (a selfie and the phone's location are recorded at check in and sign out; the selfie is deleted after 2 months; the times and places are kept with the payroll records). Nothing is tracked between check ins. The notice text is a go-live item for the owner to give the workers.
- **Time.** Always the server clock; the date is the South African date.

### Pages

- `/attendance` (owner and manager, phone first): today's board of workers (not in, in, out, flags), tap to check in, Sign out all, early sign out, a day list with corrections.
- `/wages/workers` (owner): list of workers with usual team, PIN set or not, set or reset PIN, job title, day rate history (8b).

## 8b: Wages

### Data

- **WorkerRate:** `memberId`, `effectiveFrom` (date), `dayRateCents`. The rate for a day is the latest row with `effectiveFrom` on or before that day. A worker with no rate for a day makes the sheet show "no rate" and block approval.
- **WagesSettings** (singleton): `uifEmployeeBps` (100), `uifEmployerBps` (100), `photoRetentionMonths` (2), `uifReference` (text, optional, printed on payslips), commission settings (8c: `managerMonthlyBps` 1500, `ownerFirstInvoiceBps` 1000, `onceOffBps` 1000, `firstYearMonths` 12, `commissionManagerId` the staff user who earns commission), `lastCleanupAt`, `updatedAt`, `updatedById`.
- **PaySheet:** `periodStart`, `periodEnd`, `payDate` (the 15th, or the last day of the month), `status` (`DRAFT`, `APPROVED`, `PAID`), `approvedAt`, `approvedById`, `paidOn`, `paidById`. Unique on `periodStart`.
- **PaySheetLine:** one per worker, **written only when the sheet is approved** (frozen): `memberId`, `workerName` (snapshot), `jobTitle`, `fullDays`, `halfDays`, `dayDetail` (JSON list of date, part, rate), `daysPayCents`, `extraGrossCents`, `grossCents`, `uifEmployeeCents`, `uifEmployerCents`, `deductionsCents`, `netCents`.
- **PayAdjustment:** `sheetId`, `memberId`, `kind` (`BONUS`, `PAID_TIME_OFF`, `ADVANCE`, `LOAN_REPAYMENT`, `FINE`), `amountCents` (positive), `note`, `createdById`. Editable only while the sheet is a draft.

### Rules

- Sheets for a period are created on demand and are idempotent: opening Wages makes the current and previous period if missing. While a draft, a sheet's figures are **recomputed live** from attendance, rates and adjustments.
- A worker's day counts if they have an attendance row for a date inside the period; `FULL` pays the day rate in force that day, `HALF` pays half (rounded half up to the cent).
- `gross = days pay + BONUS + PAID_TIME_OFF`. `uifEmployee = round(gross x uifEmployeeBps / 10000)`, half up. `uifEmployer` the same with its own rate, shown and totalled but never taken from the worker. `deductions = ADVANCE + LOAN_REPAYMENT + FINE`. `net = gross - uifEmployee - deductions`.
- Approval is blocked while any worker has no rate for a worked day, or a negative net. Flags (no check out, no location) are shown but do not block.
- **Approve** writes the frozen lines, takes a lock so attendance corrections and adjustments for that period are refused; **Mark paid** (owner types the payment date) makes payslips available. The owner can **Reopen** an approved sheet that is not yet paid (the frozen lines are deleted, audited with a reason). A paid sheet is final.
- All money is whole cents. Everything is audited (`wages.*` actions).

### Pages and documents

- `/wages` (owner): list of periods; a sheet page with one row per worker (days, rate, gross, UIF, deductions, net, flags), extra lines, approve, mark paid, reopen, sheet PDF; settings (UIF rates, UIF reference, photo retention).
- **Sheet PDF:** the period, a table of workers and totals including the employer UIF total, in the shared ACE style (`packages/ui/src/pdf-brand.tsx`).
- **Payslip PDF** (one per worker, once the sheet is paid): ACE's legal name and address (from the company profile), the worker's name and job title, the period and payment date, days and half days with the rate, gross, UIF deduction and each other deduction, net pay, the employer's UIF contribution, the UIF reference when set.

## 8c: Commission

### Data

- **Customer** gains `broughtById` (a staff user id, empty means the owner). Owner-only to change, audited. Existing customers stay empty (the owner).
- **CommissionStatement:** `staffUserId` (the manager), `month` (first day of the calendar month the payments were received in or before), `payDate` (the 15th of the next month), `status` (`DRAFT`, `APPROVED`, `PAID`), `approvedAt`, `approvedById`, `paidOn`, `paidById`. Unique on (`staffUserId`, `month`).
- **CommissionLine:** written when the statement is approved (frozen): `statementId`, `paymentAllocationId` (unique, so a payment is never counted twice; null for a clawback), `customerId`, `invoiceId`, `rule` (`MANAGER_MONTHLY`, `OWNER_FIRST_INVOICE`, `ONCE_OFF`, `CLAWBACK`), `baseCents`, `rateBps`, `commissionCents` (negative for a clawback), `reversesLineId`. The client name is read from the customer at display time (so an anonymised client shows as anonymised); no name is stored on the line.

### Rules

- **What is eligible:** a payment allocation on an `ISSUED` invoice, whose payment is not voided, and not yet on any statement.
- **Which statement:** the statement of month M takes every eligible allocation with `receivedOn` on or before the last day of M that is not yet on a statement. A payment recorded late therefore rolls into the next open statement and is never lost.
- **Base:** the allocated amount, scaled down to exclude late-fee lines: `allocated x (invoice total - late-fee lines) / invoice total`, half up to the cent. A late fee never earns commission.
- **Whose client:** `Customer.broughtById` of the invoice's `customerId` (the property owner or complex, not the agency that is billed).
- **Rule by invoice:**
  1. `ONCE_OFF` invoice: `onceOffBps` (10%), any client.
  2. `MONTHLY` invoice, client brought in by a manager: `managerMonthlyBps` (15%) if the invoice's `serviceMonth` is within the first `firstYearMonths` (12) months counted from the client's earliest non-void monthly invoice month.
  3. `MONTHLY` invoice, client brought in by the owner: `ownerFirstInvoiceBps` (10%), only on the client's earliest non-void monthly invoice, which earns on every payment against it until it is paid.
  4. Anything else earns nothing.
- **Who earns rule 3:** a client the owner brought in (`broughtById` empty) has no earner of its own, so rule 3 and rule 1 (once-off) go to the one staff user named in the setting `commissionManagerId`. Clients a manager brought in earn that manager under rule 1 or 2. With one manager today, the setting is that manager. A once-off invoice for a client another manager brought in earns that manager.
- **Clawback:** if a payment that is already on an approved or paid statement is later voided, the next draft statement gets a negative line (`CLAWBACK`) equal to the original commission, pointing at it. A void before approval simply leaves the payment out.
- A draft is recomputed live and shows the lines and total. **Approve** freezes the lines. **Mark paid** (owner types the date, normally the 15th) completes it. Reopen and audit work as for the pay sheet.
- Rounding is per line, half up, in cents.

### Pages and documents

- `/wages/commission` (owner): statements by month, draft view with each line (client, invoice, amount paid, rule, percentage, commission), total, approve, mark paid, reopen, PDF.
- Customer page: "Brought in by" (owner only).
- **Statement PDF** in the shared ACE style, for the owner to send to the manager.

## Testing

- **Unit tests:** pay periods and pay dates (including February and leap years); rate lookup by date; half-day rounding; UIF rounding; sheet maths (gross, UIF, deductions, net, negative net); PIN rules and lockout timing; commission rule selection, first-12-months window, late-fee scaling, late-recorded roll-forward, clawback, rounding.
- **Database tests** (run through `node scripts/test-db.mjs`, serialised with an advisory lock where tables are shared): one attendance row per worker per day; check in only today; open check in rules; sign out all; early sign out limits; corrections append-only; approved-sheet lock; frozen lines; unique allocation per statement; owner-only access; manager cannot reach wages or commission; crew and field sessions cannot reach anything; privacy coverage; portal rights unchanged.
- **Real-browser check at phone size** with made-up data only ("ZZ E2E" workers, example emails, dates in 2099 for database tests). The camera cannot be driven in the check pane, so the selfie step is tested with the file-pick fallback; the owner tries the real camera on a real phone over https as a go-live step.
- No real staff data, selfies, locations or PINs in git or in tests.

## Known limits (accepted)

- No overtime, Saturday or public-holiday rate, no leave balances.
- No PAYE, SDL or UIF ceiling. A ceiling can be added later as a setting.
- Location is only as good as the phone; it is a record, not a proof, and nothing is compared with the garden's position.
- A worker with no phone-present manager cannot be checked in; the manager corrects the day afterwards.
- The selfie can only be taken on a phone with a camera and permission; without it the check in is refused.
- Commission tax and UIF treatment is for the owner's accountant.

## Go-live

- Apply the new migration or migrations to the LIVE database before deploy, together with the earlier ones still waiting (`20261208150000_portal_business_contact`, `20261211120000_route_places`, `20261212120000_route_day_plan`, `20261214120000_route_moves`).
- Create the private `attendance-photos` bucket on the live project with the same setup command as the job photos.
- Enter every worker's PIN, day rate and job title; enter the UIF reference if the owner has one; mark the customers the manager brought in.
- Tell the workers what is recorded, in writing, before the first check in.
- Test a check in on a real phone over https (camera and location permission).
