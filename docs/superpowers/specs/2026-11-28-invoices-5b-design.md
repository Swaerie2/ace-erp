# Module 5b: invoices in the client portal, "I have paid", and WhatsApp links

Status: Design approved by the owner in conversation (2026-11-28); written spec awaiting the owner's read-through. Builds on Module 5a (merged, PR #6) and Module 4 (portal). Parent spec: `2026-11-27-invoices-design.md` (stage 5b rows); company profile note: `2026-11-27-company-profile-addendum.md`.

## Purpose

Clients can see and download their invoices and statements in the portal and tell ACE they have paid. Because some clients miss email, staff can also send a client a private invoice link by WhatsApp with one tap.

## Decisions (owner, 2026-11-28)

1. **Who sees what.** A signed-in person sees the invoices of their own customers and of the complexes they manage (the same live scope as quotes). Only the **paying party** (the invoice's bill-to customer, so the agency for an agency-billed complex) sees **Statements** and can press **I have paid**. A complex's trustees see their complex's invoices and status but never an agency's statement or payments. Anything outside the scope looks like a missing page.
2. **Invoice pages.** List grouped by client and complex, newest first, with number, service month, amount, due date and status (Unpaid, Part paid, Overdue, Paid, Cancelled). Drafts are never visible. One invoice page shows the same document staff see (logo, company address, bank details, payment reference) with a Download PDF button; the "How to pay" block shows only while something is owed (the `showPayment` rule from 5a).
3. **I have paid.** The paying party enters the date paid and their bank reference (text only, no file). Allowed only on an ISSUED invoice that still owes money, one WAITING report per invoice, date not in the future and not before the invoice's issue date. Staff confirm or dismiss it on the existing Reported payments screen (5a). After reporting, the client sees "You told us on <date> that you paid. We will confirm it once we see it in the bank." until staff resolve it.
4. **Statements (paying party only).** Period boxes (default the last three months), opening balance, invoices, payments, closing balance, what is still owed, per-complex breakdown for agencies, and a PDF. Payments show **date and amount only**: the portal role cannot read payment references or notes.
5. **Alerts to staff.** The staff Payments menu item shows a count of waiting reports. Invoice settings gets an **Alert email** box (owner only, optional). Each new client report sends one email to that address saying only that a payment report is waiting (fixed subject and body; no names, amounts, references or links with secrets). A failed email never blocks or undoes the report.
6. **WhatsApp (staff taps send).** On an issued invoice, **Send on WhatsApp** opens `https://wa.me/<number>?text=<message>` with a ready message and a private invoice link; the staff member presses send in WhatsApp themselves. No automatic sending and no WhatsApp Business API now. The code is arranged so an automatic sender could replace the tap later (a separate decision: Meta business account, approved templates, costs).
7. **Private invoice link.** A long random link shows one invoice (document and PDF) with no sign-in, like the private quote link. It expires after 60 days, can be cancelled by staff, stops working when the customer is anonymised, and shows a Cancelled label for a voided invoice. It never offers I have paid or statements: the page says "Sign in to tell us you have paid or to see your statement" with a link to the normal email sign-in. Several links per invoice may exist (an earlier message keeps working); at most 10 active at once, the oldest are revoked beyond that.
8. **Permission to message.** Each contact gets a tick box "OK to message on WhatsApp" (default off). The button works only when the chosen contact has that ticked and a valid mobile number; otherwise it is disabled with the plain reason. The cell number is the contact's existing `phone` (+27 format); WhatsApp needs digits only, so the app builds `27XXXXXXXXX`.
9. **Not in 5b:** WhatsApp for quote links (easy to add later with the same pattern), automatic WhatsApp or SMS, payment gateways, file proof of payment, emailing statements.

## Data model (one migration, applied only with the owner's yes)

- **`invoice_links`**: `id`, `invoiceId` (restrict), `tokenHash` (unique; SHA-256 of the 43-character base64url token, same generator as quote links; the token itself is shown once to staff and never stored or logged), `expiresAt`, `revokedAt`, `createdById` (staff), `createdAt`, `firstViewedAt`, `lastViewedAt`. RLS on; revoked from `anon` and `authenticated`.
- **`contacts.whatsappOk`** `Boolean @default(false)`.
- **`invoice_settings.alertEmail`** `String @default("")` (lowercase, validated like contact emails).
- **`payment_reports`**: a partial unique index `(invoiceId) WHERE status = 'WAITING'` (one waiting report per invoice), a CHECK that `paidOn` is not before 2000 (sanity) and a CHECK that `reference` is at most 100 characters (the app allows 60). The table already exists (5a).
- **Frozen portal grants** (`EXPECTED_PORTAL_GRANTS` catalogue updated, nothing else changes). Column-level, almost all with `USING (true)` policies (exceptions below), so every portal query must carry its own scope in its WHERE clause (the Module 4 rule):
  - `invoices`: SELECT of `id, customerId, billToCustomerId, kind, serviceMonth, status, numberYear, numberSeq, issuedAt, dueDate, totalCents, recipientName, recipientAddress, bankSnapshot, voidedAt` (not `contentHash`, staff ids, void reason, email status). The policy is `USING ("status" <> 'DRAFT')`, not `USING (true)`: a draft invoice is unreadable by the portal role even if a query forgets its own filter.
  - `invoice_lines`: SELECT of `id, invoiceId, sortOrder, kind, description, amountCents` (not `propertyId`, `sourceQuoteLineId` or `forInvoiceId`).
  - `payment_allocations`: SELECT of `id, invoiceId, paymentId, amountCents`; `payments`: SELECT of `id, payerCustomerId, receivedOn, amountCents, voidedAt` (NO `reference`, `note`, `voidReason`).
  - `payment_reports`: SELECT of `id, invoiceId, status, paidOn, createdAt`; INSERT of `id, invoiceId, reportedByContactId, paidOn, reference, status, createdAt` (Prisma always writes the id, status and created time in an insert; the portal has no right to `resolvedAt` or `resolvedById`). The INSERT policy is `WITH CHECK ("status" = 'WAITING' AND EXISTS (an ISSUED invoice with that id))`: the portal can only add a waiting report for an issued invoice, never a confirmed or dismissed one, and never one for a draft, void or unknown invoice.
  - `invoice_links`: SELECT of `id, invoiceId, tokenHash, expiresAt, revokedAt, firstViewedAt, lastViewedAt` (the view times are readable because "set the first view only if empty" must read them); UPDATE of `firstViewedAt, lastViewedAt`.
  - `invoice_settings`: SELECT of `id, alertEmail` only (Prisma adds the key to every select; policy `USING ("id" = 'singleton')`). `customers`: SELECT of `number` added (the other customer and contact grants are unchanged; `contacts.whatsappOk` is not readable by the portal). `quotes` grants unchanged.
  - The portal never writes invoices, payments or allocations. Prisma pitfall for portal code: `create` or `update` without a `select` returns every column (`RETURNING *`) and fails with "permission denied" under these column grants, so every portal write names a `select` of granted columns.

## Core (packages/core)

- `portal/invoices.ts` (scope-based, no staff `Actor`; explicit selects): `listPortalInvoices(store, scope)`, `getPortalInvoice(store, scope, id)` (document data for the signed-in view, plus whether the person may report payment), `listPortalStatementCustomers(store, scope)` (the paying customers among the person's own customers), `getPortalStatement(store, scope, customerId, period)` (builds `StatementData` with the existing `buildStatementData`, payments without references), `reportPayment(store, scope, invoiceId, input)` (limits in decision 3, per-person rate limit using the existing rate-limit table, audit actor type CUSTOMER with fixed words, sends the alert after commit through a caller-supplied function so core stays testable).
- `portal/invoice-link.ts`: `resolveInvoiceLink(store, token)` (hash lookup, expiry, revoked, anonymised; not-found otherwise), `recordInvoiceLinkView`, document data for the private page. Bot and link-preview visitors do not count as a view (same visitor check as the quote link page).
- `invoices/links.ts` (staff, `assertRole`, owner and manager): `createInvoiceLink(store, actor, invoiceId)` returns `{ token }` once; refuses unless the invoice is ISSUED (a VOID invoice also gets no new link), enforces the 10-active cap, audit `invoice.link_created`; `revokeInvoiceLinks(store, actor, invoiceId)`, audit `invoice.links_revoked` with the count.
- `invoices/whatsapp.ts` (pure, unit tested): `toWhatsAppNumber(phone)` from the stored +27 format, `buildInvoiceWhatsAppMessage({...})` (plain text, no em dashes, trimmed amounts), `whatsappUrl(number, text)`.
- Staff: contact form gets the WhatsApp tick box (`whatsappOk`) with an audit field name only; `invoiceSettings` gets `alertEmail`; `listWaitingReportCount(store, actor)` for the menu.
- Anonymise and export: `invoice_links` rows deleted on anonymise (they point at a person's invoice); payment report references already scrubbed (5a); export lists links count only.

## Apps

- **Portal** (`apps/portal`): `/invoices` (list), `/invoices/[id]` (document, PDF link, I have paid form for the paying party, waiting-report notice), `/invoices/[id]/pdf`, `/statements` (paying customers, period form, document view), `/statements/[customerId]/pdf`, `/i/[token]` (private invoice page, no sign-in; `noindex`, no-referrer, bot-safe) and `/i/[token]/pdf`. Home page links to Invoices and Statements. The same security headers and session rules as Module 4. The logo comes from the existing `/company-logo`.
- **Staff** (`apps/admin`): on the invoice page a "Send on WhatsApp" block (contact picker among the bill-to's contacts with a number; creates a link, builds the message, opens WhatsApp in a new tab, shows "Last link made on <date>, viewed <date or not yet>"; "Cancel all links"), the WhatsApp tick on the contact form, Alert email in Invoice settings, the waiting count on the Payments menu item, "Viewed by client" on the invoice page.
- `PORTAL_URL` (already a Module 4 setting) builds the link; the staff app refuses to make a link when it is not set in production.

## Privacy and security

- The portal sees only what the exact grants allow; payment references and notes never reach it. Private links are random 256-bit values, stored as hashes, rate limited with the existing `public_link_hits` table, expiring, revocable, `noindex`, `Referrer-Policy: no-referrer`.
- WhatsApp message text is built in the staff app and goes only to the staff member's own browser and WhatsApp; it is never written to logs or the audit log (audit lines: ids and fixed words).
- Contact consent is explicit (`whatsappOk`). Messages are one tap each and one-to-one.
- Alert emails carry no personal data. All client input is cleaned with the Module 5a control-character rules.
- Staff pages and actions keep the staff gate (owner or manager; owner for settings; crew never).

## Testing

- **Unit:** WhatsApp number and message builders, link token shape and expiry maths, payment report validation, portal statement building without references.
- **Database (rolled back, at most two issued quotes per test):** every portal function with scope cases (own, managed complex, other customer, agency vs trustee for statements and reports), limits on reports (balance, one waiting, dates, rate limit), link create/resolve/expire/revoke/cap, anonymise, the frozen portal grants catalogue, payment_reports unique index, privacy coverage for the new table and columns.
- **Real browser (made-up data, throwaway accounts):** staff WhatsApp button (the wa.me URL built correctly, link opens the private page in the portal app, preview bots do not count), portal sign-in, invoice list and page, PDF, statement, I have paid then staff confirm and dismiss, alert email in the dev log, trustee vs agency isolation, phone width, and one real run through the actual `ace_portal` login (temporarily enabled then switched back off, with the owner's approval).
- **Go-live additions:** enter the Alert email in Invoice settings; tick WhatsApp OK for clients who agreed to it; check a WhatsApp link on a real phone.
