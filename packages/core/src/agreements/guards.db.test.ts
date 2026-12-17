// How the rest of the system treats an imported agreement: invoicing, the client portal and staff quote actions.

import { describe, expect, it } from "vitest";
import { listStartMonthCandidates } from "../invoices/catchup";
import { createMonthlyDrafts } from "../invoices/run";
import {
  makeAcceptedQuote,
  makeBillingCustomer,
  manager,
  owner,
  replaceAgreement,
  sameTx,
  serviceLine,
} from "../invoices/test-helpers";
import { getPortalHome } from "../portal/home";
import { acceptPortalQuote, getPortalQuote } from "../portal/quotes";
import { asPortal, scopeOf } from "../portal/test-helpers";
import { reviseQuote } from "../quotes/issue";
import { createQuoteLink } from "../quotes/link";
import { getPropertyAgreement, reverseAcceptance } from "../quotes/outcomes";
import { fromDateString } from "../quotes/reference";
import { IMPORTED_AGREEMENT_MESSAGE } from "../quotes/store";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { AGREEMENT_HEADER } from "./file";
import { commitAgreementImport } from "./import";

type Tx = Parameters<Parameters<typeof withRollback>[0]>[0];

const TODAY = "2098-01-10";

/** A made-up client with one imported agreement of R650, first billed in `month`. */
async function imported(tx: Tx, month: string, billingTiming: "PRE" | "POST" = "PRE") {
  const c = await makeBillingCustomer(tx, { billingTiming });
  const text = `${AGREEMENT_HEADER.join(",")}\n${c.propertyId},,,,,,,650,,\n`;
  await commitAgreementImport(tx, owner, text, month, TODAY);
  const quote = await tx.quote.findFirstOrThrow({
    where: { propertyId: c.propertyId },
    select: { id: true },
  });
  const contact = await tx.contact.findFirstOrThrow({
    where: { customerId: c.customerId },
    select: { id: true, email: true },
  });
  return { ...c, quoteId: quote.id, contactId: contact.id, email: contact.email ?? "" };
}

/** The amounts and descriptions drafted for one client by the run of `runMonth`. */
async function run(tx: Tx, customerId: string, runMonth: string) {
  const result = await createMonthlyDrafts(tx, manager, runMonth, {
    run: sameTx(tx),
    only: [customerId],
    today: `${runMonth}-20`,
  });
  const id = result.created[0]?.invoiceId;
  if (!id) return [];
  return tx.invoiceLine.findMany({
    where: { invoiceId: id },
    select: { amountCents: true, description: true },
  });
}

describe.skipIf(!dbTestsEnabled)("an imported agreement and invoicing", () => {
  it("bills nothing before the first month, then the full amount (in advance)", async () => {
    await withRollback(async (tx) => {
      const c = await imported(tx, "2098-03", "PRE");
      // The January run bills February, which the old system already did.
      expect(await run(tx, c.customerId, "2098-01")).toEqual([]);
      const march = await run(tx, c.customerId, "2098-02");
      expect(march.map((l) => l.amountCents)).toEqual([65000]);
      expect(march[0]?.description).not.toContain("part month");
    });
  });

  it("bills the whole first month at month end, even though it started on the import day", async () => {
    await withRollback(async (tx) => {
      const c = await imported(tx, "2098-01", "POST");
      const january = await run(tx, c.customerId, "2098-01");
      expect(january.map((l) => l.amountCents)).toEqual([65000]);
      expect(january[0]?.description).not.toContain("part month");
    });
  });

  it("keeps the first month for a new price that replaced it before billing began", async () => {
    await withRollback(async (tx) => {
      const c = await imported(tx, "2098-03", "PRE");
      const next = await makeAcceptedQuote(tx, {
        customerId: c.customerId,
        propertyId: c.propertyId,
        startDate: "2098-01-15",
        lines: [serviceLine(90000)],
      });
      await replaceAgreement(tx, c.quoteId, next.quoteId);
      expect(await run(tx, c.customerId, "2098-01")).toEqual([]);
      const march = await run(tx, c.customerId, "2098-02");
      expect(march.map((l) => l.amountCents)).toEqual([90000]);
      expect(march[0]?.description).not.toContain("part month");
    });
  });

  it("offers a catch-up only from the first month on", async () => {
    await withRollback(async (tx) => {
      const c = await imported(tx, "2098-03", "PRE");
      // Imported after the run that would have billed March.
      await tx.quote.update({
        where: { id: c.quoteId },
        data: { acceptedAt: fromDateString("2098-02-22") },
        select: { id: true },
      });
      const offered = (await listStartMonthCandidates(tx, manager, "2098-02-25")).filter(
        (r) => r.customerId === c.customerId,
      );
      expect(offered.map((r) => [r.serviceMonth, r.amountPreviewCents])).toEqual([
        ["2098-03", 65000],
      ]);
    });
  });
});

describe.skipIf(!dbTestsEnabled)("an imported agreement is not a quote", () => {
  it("is hidden from the client portal, also with the portal's own database login", async () => {
    await withRollback(async (tx) => {
      const c = await imported(tx, "2098-02");
      await tx.contact.update({ where: { id: c.contactId }, data: { portalAccess: true } });
      await asPortal(tx, async () => {
        const scope = await scopeOf(tx, c.email);
        const home = await getPortalHome(tx, scope);
        expect(home.groups.flatMap((g) => g.properties.flatMap((p) => p.quotes))).toEqual([]);
        expect(await getPortalQuote(tx, scope, c.quoteId)).toBeNull();
        const outcome = await acceptPortalQuote(
          tx,
          scope,
          c.quoteId,
          { acceptedBy: "ZZ E2E Person", startDate: "2098-02-01", chosenLineIds: [] },
          { ip: null, userAgent: null },
        );
        expect(outcome).toEqual({ outcome: "NOT_FOUND" });
      });
    });
  });

  it("cannot be revised, linked or reversed, and the property shows it as imported", async () => {
    await withRollback(async (tx) => {
      const c = await imported(tx, "2098-03");
      await expect(reviseQuote(tx, owner, c.quoteId)).rejects.toThrow(IMPORTED_AGREEMENT_MESSAGE);
      await expect(createQuoteLink(tx, owner, c.quoteId)).rejects.toThrow(
        IMPORTED_AGREEMENT_MESSAGE,
      );
      await expect(reverseAcceptance(tx, owner, c.quoteId, "ZZ E2E")).rejects.toThrow(
        IMPORTED_AGREEMENT_MESSAGE,
      );
      const agreement = await getPropertyAgreement(tx, owner, c.propertyId);
      expect(agreement.current?.billFromMonth).toEqual(fromDateString("2098-03-01"));
    });
  });
});
