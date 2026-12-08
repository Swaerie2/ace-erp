# Module 6: jobs, rounds, the team's day and job reports

Status: Stage 6a implemented on branch module-6-jobs and checked in a real browser at phone size (2026-12-08). Stage 6b (portal proof of service) planned, not started. Design approved by the owner in conversation (2026-12-04). Builds on Modules 1 to 5 (customers, quotes and agreed scope, client portal, invoices).

## Purpose

Plan each team's regular rounds, let the person carrying the phone work through the day and record proof of service, and email the client a job report the moment the job is signed off.

## Stages

- **6a (this document):** teams, rounds, visits, the week board, missed visits, the locked field mode, doing a job (times, photos, work list, two sign-offs), the emailed job report with a private link, storage and retention.
- **6b (later, separate plan):** a portal "Proof of service" page for clients and managing agencies.

## Owner decisions (2026-12-04)

1. Fixed teams with fixed days. A property can have **several rounds** with different services and frequencies (for example a weekly mow and a quarterly weed treatment).
2. On site: arrive, before photos, work done, after photos, sign-off, complete. The report shows arrival time, completion time, what was done and who signed.
3. **Sign-off:** the team member holding the phone signs for quality; the owner or person on site also types their name and signs. If nobody is there, the job can still be completed with a reason ("Nobody on site" or "Declined to sign"), and the report says so.
4. The report email is sent **automatically** on completion.
5. The manager usually drives the day but sometimes drops a team off: the manager **hands the phone over** to a chosen team member in a **locked field mode**.
6. A missed visit is recorded as missed and can be rescheduled if there is time; nothing moves by itself.
7. **Complexes:** photos are tagged with a unit number or "Common area". Up to 4 photos per unit (at least one before and one after for a unit that is photographed) and up to 12 for common areas.
8. Photos are deleted after **12 months**; the job record stays.
9. For a complex with a managing agency, **both** the complex's and the agency's ticked contacts receive the report.

## Planning (owner and manager)

- **Teams.** A name and a list of members. A member has a name and can optionally be linked to a staff account; members who never sign in are normal.
- **Rounds.** Made on a property: a name (for example "Weekly maintenance"), the work it covers (picked from the property's agreed scope, plus free lines), a team, a frequency (**weekly, every 2 weeks, monthly, every 3 months, every 6 months, yearly**), a start date that fixes the weekday and cycle (monthly and longer repeat on the same weekday position, for example the first Tuesday; a fifth weekday falls back to the last), and a position in the day. The property's stored frequency and preferred day are pre-filled for confirmation. A round runs only for an active customer with an accepted monthly agreement on that property; once-off work is added as a single job instead.
- **Visits.** The app keeps visits for the next **28 days** from the active rounds. Creating them is idempotent (the same round and date never twice) and happens when a round is saved and when the week board or a day list is opened; no background scheduler is needed. Rounds of one property that fall on the same date for the same team merge into **one visit** listing all their work.
- **Once-off and extra jobs.** From an accepted once-off quote, or added by hand on any date and team.
- **Week board.** Each team's days; move a visit to another day or team, reorder a day, skip, add. Changing one visit never changes the round.
- **Missed list.** Missed visits with the reason; **Reschedule** makes a new visit linked to the missed one; otherwise the record stays.
- **Changes.** Ending a round, an agreement ending, or a customer being paused or archived removes future untouched visits. Past and started visits stay.
- Public holidays are not applied automatically; staff skip or move those visits.

## Hand-over and field mode

- On a phone, a signed-in owner or manager taps **Hand over**, chooses the team and the team member, and confirms. The phone's staff sign-in is **signed out** and replaced by a field session.
- A field session sees only that team's visits for that day: customer and property name, address, map link, access notes, units, work list. **No prices, invoices, payments, quotes, contact lists or other clients.** Any other staff page answers as for a signed-out visitor.
- It ends at midnight (South African time) or when a manager ends it from the office; leaving early on the phone requires a manager sign-in.
- Tokens are random, stored only as hashes, in a secure, HTTP-only cookie. Every field action re-checks the session, the team and the visit date.
- A manager may use the same job screens without handing over. A crew staff account linked to a team member sees that team's day the same way.

## Doing a job

1. **Arrived** records the time.
2. **Photos.** Taken with the camera, shrunk on the phone before upload (longest side about 1600 pixels), tagged **Before** or **After**; on a complex also **Common area** or a **unit number** (the last choice stays selected; a missing unit number can be added on the spot).
3. **Work list.** The merged work of the visit's rounds; tick done, or leave undone with a short reason; a note.
4. **Team sign-off:** the holder's name (from the session) and a finger signature.
5. **Site sign-off:** typed name and signature, or a reason there is none.
6. **Complete** records the time and sends the report.

**Photo rules** (the job total therefore scales with the number of units). Without units: at least one before and one after; at most 12. With units: common areas need at least one before and one after and allow at most 12; a unit that has any photo needs a before and an after (or a recorded reason) and allows at most 4; units need not all be photographed. **Not done:** reason (rain, locked gate, truck, other), optional photo, goes to the Missed list; no client email.

**Signal.** Online only. Photo uploads retry; a job cannot be completed until its photos have arrived; nothing already uploaded is lost if the screen locks. After completion the phone cannot change the job; a manager adds a **correction note** in the office (the original stays).

## The job report

- **Content:** property, date, arrival and completion time, time on site, work done and not done, note, photos grouped (common areas first, then units, before beside after), number of units, team member and signature, site signer and signature or the reason.
- **Email:** sent after completion is saved, to the contacts with the new tick **"Receives job reports"** (switched on at migration for contacts who receive invoices) at the property's customer and, for an agency-managed complex, at the agency. A short email with a **PDF report** attached (small photos, kept within the 15 MB email limit; a very large job shows common areas plus one pair per unit) and a **private link** to see photos larger. A failed email never undoes completion: the office sees "Report not sent" with **Resend**; no recipients shows as such.
- **Private report link:** like invoice links (random 256-bit token, only its hash stored, 90 days, cancellable, bot previews ignored, no sign-in, `noindex`, `no-referrer`), on the portal site.
- **WhatsApp:** "Send on WhatsApp" for the link, with the same consent tick and tap-to-send method as invoices.

## Photos and storage

- A **private** storage bucket in the Supabase project; never public addresses. Only the staff app holds the storage key. It accepts uploads from field and staff sessions, checks the file's own bytes (JPEG), size (at most 1 MB after shrinking) and per-visit limits, and removes embedded metadata (location). The portal's report page gets photo bytes through a small authenticated endpoint on the staff app (a shared secret between the two apps), so the portal never holds the storage key.
- **Retention:** photos and signatures are deleted **12 months** after the visit (a setting, 6 or 12, default 12); the visit record, times, names and work list stay, and the report says photos have been removed. Cleanup runs at most once a day when the office is used, and can be run by hand.
- **Storage used** is shown in settings.
- At go-live: expect a paid Supabase plan (the free 1 GB is not enough for normal volume) and check backups.

## Data (new)

Teams, team members, property units (and a complex switch), rounds, visits (status planned, in progress, completed, missed, skipped, cancelled), visit work items, photos, sign-offs, correction notes, report send state, report links, field sessions, job settings; a "receives job reports" contact flag. All with row level security and no public access; the portal database login gets only what the private report page needs (exact column rights, frozen by the existing test).

## Privacy and security

- Photos may show people and property: they are used only for proof of service, shown only to staff, the report recipients and link holders.
- **Anonymise** deletes a customer's photos, signatures, typed signer names, notes and links, keeping dates and statuses. Export lists visits.
- Audit lines carry fixed words and ids only.
- Crew and field sessions never see money.

## Testing

- **Unit:** recurrence dates (all frequencies, year ends, fifth weekdays, fortnight cycles), merging, photo limit rules, retention dates, report layout.
- **Database:** visit generation is idempotent; changes and cancellations; field session limits (cannot reach other teams, days or staff data); completion rules; report recipients (agency and complex); links; anonymise; portal rights.
- **Real browser at phone size** with real photo uploads: hand over, a house job and a complex job, missed and reschedule, report email in the dev log with the PDF, private link, midnight and end-session behaviour. Made-up data only.

## Not in 6a

Portal proof-of-service pages (6b), GPS tracking, route optimisation, timesheets or pay, working with no signal at all, automatic public holidays, automatic invoicing of once-off jobs (staff invoice them as today).

## Needs the owner's permission when the time comes

Applying the database migration; creating the private storage bucket in the Supabase project; any temporary use of the portal database login in testing.
