# Import of existing monthly agreements: design

Date: 2026-12-17. Approved in chat by the owner. Go-live decision 3 in `docs/GO-LIVE.md`.

## Purpose

ACE already has monthly clients. Before go-live, each one needs a monthly agreement in the system so the monthly run
invoices them and crew visits can be scheduled, without sending them a quote, without billing a month that was
already billed the old way, and without paying new-client commission on them.

## The owner's decisions

1. The first billed month is the same for everyone, picked at import, with an optional different month per row.
2. One monthly price per property.
3. The system supplies the spreadsheet, already listing the properties; the owner types the prices.
4. Imported clients never earn the manager's first-invoice 10%.

## The screen

`/customers/import-agreements`, owner only, linked from the Customers page. Three steps on one page:

1. **First month to bill.** The month the service is for. Allowed: last month to 12 months ahead.
2. **Download the list** (CSV). One row per property that is not archived, belongs to a customer who is not
   archived or anonymised, and has no current monthly agreement. Columns:
   `Property code` (do not change), `Customer number`, `Customer`, `Property`, `Address`, `Customer status`,
   `Pays` (in advance or at month end), `Monthly price`, `Description`, `First month`.
   The last three are for the owner to fill in. Cells that a spreadsheet could read as a formula are made safe, as
   the accounting export does.
3. **Upload, check, confirm.** The preview shows how many agreements will be created, the **total per month in
   rand**, rows left blank (skipped), and rows with mistakes (skipped, with their line number and the reason).
   Confirm creates all the good rows in one transaction, or none.

### Reading the file

- A row with a blank `Monthly price` is skipped.
- Price: the same rule as expenses ("650", "1,234.50"; "650,00" is refused), above zero, within the limit quote
  lines already use.
- Description: blank means "Monthly garden maintenance"; same length limit as a quote line.
- First month: blank means the month picked in step 1. Accepts `2027-02`, `2027/02`, `Feb 2027`, `February 2027`
  and `Feb-27` (what Excel tends to write), within the allowed range.
- Matching is by `Property code` only. An unknown code, the same code twice, or a property that has meanwhile got a
  monthly agreement is reported, never guessed.
- Limits: 2,000 rows and 2 MB, as the customer import.

## What is stored

An imported agreement is an accepted quote, so invoicing, visits and the property page work unchanged.

- Status `ACCEPTED`, with a normal quote number.
- One line: priced, monthly, the typed description and price.
- `acceptedStartDate`: the earlier of the import day and the 1st of the first billed month, so crews can be
  scheduled from the import day.
- New column `importedAt` (when it was imported; empty for real quotes).
- New column `billFromMonth` (the first day of the first billed month; empty for real quotes).
- No recipient, wording, content hash, scope items, client link, acceptance method or accepted-by name.
- The customer's status is not changed. A lead with a price typed is made active, as accepting a quote does.
- One audit line: counts and the monthly total, no names.
- Nothing is sent to anyone. No portal access is granted and no welcome email goes out.

The migration adds the two columns, a check that `billFromMonth` is set only with `importedAt` and is the 1st of a
month, and lets the portal's database role read `importedAt` (it needs it to hide these quotes).

## Behaviour

**Invoicing.** A property's floor is the latest `billFromMonth` of its imported agreements. The monthly run and the
catch-up never bill that property for a service month before the floor, including through a later quote that
replaced the imported one. An imported agreement is never billed as a part month. Catch-up offers a draft, as today,
if the run date of the first month has already passed.

**Clients.** Imported quotes never appear in the portal and cannot be opened or acted on there. They have no client
link and no PDF.

**Staff.** The quote list and property page label it "Imported agreement". Its page shows the price, first billed
month and import date. It cannot be sent, linked, printed, revised or reversed. A price change is a new quote, which
replaces it in the usual way.

**Removing a mistake.** The owner can remove an imported agreement while no draft or issued invoice uses it. It
becomes `WITHDRAWN`, and the property is listed again in the next download.

**Commission.** A customer with an accepted imported agreement never earns the manager's first-invoice 10%. The
manager's monthly share for customers "brought in by" the manager is unchanged, and its first year is counted from
the first invoice in this system, so the owner should mark only customers where that is right.

## Out of scope

Editing an imported agreement in place, more than one price line per property, importing past invoices or
balances, and creating visit rounds.

## Testing

Made-up data only.

- Reading the file: prices, months, blank rows, duplicates, unknown codes, formula-safe download.
- Import: all or nothing, re-check at confirm time, owner only, nothing sent.
- Invoicing: no bill before the floor (run, catch-up, replacement), full month at the floor, both billing timings.
- Portal: hidden from lists and refused by id, including with the restricted database role.
- Commission: no first-invoice share; monthly share unchanged.
- Staff actions refused on an imported agreement; removal rules.
