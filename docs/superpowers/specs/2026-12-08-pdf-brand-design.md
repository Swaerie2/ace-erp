# Branded PDFs: job reports, quotes, invoices and statements

Status: Design approved by the owner in conversation (2026-12-08). Not built yet. Branch `pdf-brand`.

## Purpose

Every PDF a client receives looks like ACE Garden Services: the website's fonts and colours, the logo, and a consistent header and footer. Today the PDFs use plain Helvetica, colours that are slightly off the brand, and a bare layout.

## Decisions (owner, 2026-12-08)

1. **All client PDFs match.** The job report, quote, invoice and statement share one set of brand parts. (The statement shares its file with the invoice and is a client document too, so it is included.)
2. **Style C, "bold green header".** Chosen from three mockups.
3. **Full contact footer on every PDF**, including the job report. For that the portal login may read three more settings (phone, email, website): one small migration, applied only with the owner's yes.

## The look

- **Fonts:** Poppins (headings) and Inter (body text), the same as the website and portal, embedded in the PDF. Open Font License files committed in `packages/ui` with their licence text. Helvetica is no longer used.
- **Colours:** the website's exact values: forest `#22422e`, forest deep `#152a1d`, ochre `#b5651d`, ochre light `#d98a4a`, cream `#f6f0e3`, charcoal `#242018`. Muted text and hairlines are tints of charcoal. Defined once and imported by every PDF.
- **Page 1 header:** a forest band across the full page width (no side margin), holding:
  - the uploaded logo on a white rounded tile (so its dark green lettering stays visible). With no logo uploaded, "ACE Garden Services" in cream Poppins instead;
  - the document title in large cream Poppins: "Job report", "Quote", "Invoice", "Statement";
  - one key line in ochre light under the title: the job date, the quote reference, the invoice reference, or the statement period;
  - a thin ochre stripe under the band.
- **Pages 2 onward:** a slim forest strip with the title and key line in cream (no logo), so long documents do not repeat the big band.
- **Footer on every page:** a hairline, then the business name, phone, email and website on the left and "Page N of M" on the right, in muted Inter. Empty values are left out without leaving stray separators.
- **Body:** section headings in forest Poppins with a short ochre bar beside them; info boxes (the job report's property and times, the quote's summary cards, the invoice's bank box) on cream with rounded corners; photos with rounded corners on a cream placeholder.
- **Print:** A4, black-and-white printing stays readable (cream boxes fall away to white, text stays dark).

## What does not change

The content, wording and order of each document; which photos are drawn and the page-break rules (`wrap={false}` rows, `minPresenceAhead`); `MORE_PHOTOS_ONLINE` and `PHOTOS_REMOVED_PDF`; all data, scope and permission checks; the routes that serve PDFs. Every place that renders a PDF picks up the new look through the shared components: staff downloads, emails, the private link pages and the signed-in portal.

## Data

- **Job report contact details.** `JobReportDocument` gains `business: { name, phone, email, website }` (phone, email and website may be empty strings). The name stays the fixed `JOB_REPORT_BUSINESS_NAME`. Phone, email and website are read live from the `quote_wording` row (the same settings the quote and invoice snapshots are taken from) by both report readers: the staff app's and the portal's shared `report-read.ts`. A job report is not a frozen document, so live values are right.
- **Migration** (one, owner's yes before applying): `GRANT SELECT ("id", "phone", "email", "website") ON "quote_wording" TO "ace_portal"` and a policy `ace_portal_access` FOR SELECT TO `ace_portal` USING (`"id" = 'singleton'`), the same pattern as `invoice_settings` in `20261128120000_invoices_portal`. The frozen grants test (`EXPECTED_PORTAL_GRANTS`) gains these four entries.
- Quotes, invoices and statements already carry phone, email and website in their frozen snapshots. Nothing changes there.

## Code

- **`packages/ui/src/pdf-brand.tsx`** (new): font registration (once, idempotent), the colour constants, and hook-free parts: `BrandHeader` (page 1 band), `BrandRunningHeader` (pages 2 onward, using `fixed` plus a page-number check), `BrandFooter`, `SectionHeading`, and a `brandPage` style. `pdf-logo.tsx` gains the white tile variant.
- **`job-report-pdf.tsx`, `quote-pdf.tsx`, `invoice-pdf.tsx`** (invoice and statement): use the shared parts and colours; their own layout code stays.
- **Fonts on the server:** the font files must load in both apps' route handlers and survive the production build (file tracing). The plan settles how (for example importing the files so the bundler includes them, or `outputFileTracingIncludes`), and the build of both apps proves it.

## Testing

- Existing PDF tests keep passing (updated where they check styles or text that moved). New unit tests: the footer leaves out empty contact values; the header falls back to text when there is no logo; the job report document carries the business contact details.
- Database: the job report readers return the contact details (staff and portal, the portal one as `ace_portal`); the grants test matches exactly.
- **Visual check:** render sample PDFs with made-up data ("ZZ E2E" names) to files in the scratchpad and look at them: a short job report, a long job report with many photos (page breaks, running header, footer page count), a complex report, a quote, an invoice and a statement, each with and without a logo. The owner gets the samples to judge before the PR.
- Typecheck, lint, unit tests and the build of both apps.

## Needs the owner's permission when the time comes

Downloading the font files (named source, file names and sizes stated first); applying the migration; pushing and the PR.

## Not in this change

Emails' HTML look, the portal and staff web pages, a cover page or watermark, colour photos converted for print, new document content.
