import { describe, expect, it } from "vitest";
import { ForbiddenError } from "../customers/access";
import {
  auditFor,
  makeAcceptedQuote,
  makeBillingCustomer,
  manager,
  owner,
  serviceLine,
} from "../invoices/test-helpers";
import { toDateString } from "../quotes/reference";
import { dbTestsEnabled, withRollback } from "../testing/rollback";
import { AGREEMENT_HEADER } from "./file";
import {
  AGREEMENT_MESSAGES,
  commitAgreementImport,
  listImportableProperties,
  previewAgreementImport,
  removeImportedAgreement,
} from "./import";

const TODAY = "2098-01-10";
const HEADER = AGREEMENT_HEADER.join(",");

/** A filled-in file: one row per [property code, price, description, first month]. */
const file = (...rows: [string, string, string?, string?][]) =>
  [
    HEADER,
    ...rows.map(([code, price, description = "", month = ""]) =>
      [code, "", "", "", "", "", "", `"${price}"`, description, month].join(","),
    ),
  ].join("\n");

describe.skipIf(!dbTestsEnabled)("importing agreements", () => {
  it("is for the owner only", async () => {
    await withRollback(async (tx) => {
      const c = await makeBillingCustomer(tx);
      const text = file([c.propertyId, "650"]);
      await expect(listImportableProperties(tx, manager)).rejects.toThrow(ForbiddenError);
      await expect(previewAgreementImport(tx, manager, text, "2098-02", TODAY)).rejects.toThrow(
        ForbiddenError,
      );
      await expect(commitAgreementImport(tx, manager, text, "2098-02", TODAY)).rejects.toThrow(
        ForbiddenError,
      );
    });
  });

  it("lists properties without a monthly agreement, and leaves out priced and archived ones", async () => {
    await withRollback(async (tx) => {
      const free = await makeBillingCustomer(tx);
      const priced = await makeBillingCustomer(tx);
      await makeAcceptedQuote(tx, {
        customerId: priced.customerId,
        propertyId: priced.propertyId,
        startDate: "2098-01-01",
        lines: [serviceLine(100000)],
      });
      const gone = await makeBillingCustomer(tx, { status: "ARCHIVED" });
      const listed = new Set((await listImportableProperties(tx, owner)).map((r) => r.propertyId));
      expect(listed.has(free.propertyId)).toBe(true);
      expect(listed.has(priced.propertyId)).toBe(false);
      expect(listed.has(gone.propertyId)).toBe(false);
    });
  });

  it("previews good rows with the monthly total, and reports each bad row", async () => {
    await withRollback(async (tx) => {
      const a = await makeBillingCustomer(tx);
      const b = await makeBillingCustomer(tx);
      const c = await makeBillingCustomer(tx);
      const d = await makeBillingCustomer(tx);
      const preview = await previewAgreementImport(
        tx,
        owner,
        file(
          [a.propertyId, "650"],
          [b.propertyId, "1,234.50", "Garden care", "Mar-98"],
          [c.propertyId, ""],
          [d.propertyId, "650,00"],
          ["not-a-code", "100"],
        ),
        "2098-02",
        TODAY,
      );
      expect(preview.create.map((r) => [r.amountCents, r.billFromMonth, r.description])).toEqual([
        [65000, "2098-02", "Monthly garden maintenance"],
        [123450, "2098-03", "Garden care"],
      ]);
      expect(preview.totalCents).toBe(188450);
      expect(preview.blank).toBe(1);
      expect(preview.errors).toEqual([
        { line: 5, message: AGREEMENT_MESSAGES.price },
        { line: 6, message: AGREEMENT_MESSAGES.unknownCode },
      ]);
    });
  });

  it("refuses both rows of a repeated code, and a month out of range", async () => {
    await withRollback(async (tx) => {
      const a = await makeBillingCustomer(tx);
      const preview = await previewAgreementImport(
        tx,
        owner,
        file([a.propertyId, "1"], [a.propertyId, "2"]),
        "2098-02",
        TODAY,
      );
      expect(preview.create).toEqual([]);
      expect(preview.errors.map((e) => e.message)).toEqual([
        AGREEMENT_MESSAGES.repeatedCode,
        AGREEMENT_MESSAGES.repeatedCode,
      ]);
      await expect(
        previewAgreementImport(tx, owner, file([a.propertyId, "1"]), "2099-06", TODAY),
      ).rejects.toThrow(AGREEMENT_MESSAGES.month);
    });
  });

  it("creates accepted quotes marked as imported, makes a lead active and sends nothing", async () => {
    await withRollback(async (tx) => {
      const later = await makeBillingCustomer(tx, { status: "LEAD" });
      const now = await makeBillingCustomer(tx);
      const result = await commitAgreementImport(
        tx,
        owner,
        file([later.propertyId, "650"], [now.propertyId, "700", "", "2097-12"]),
        "2098-03",
        TODAY,
      );
      expect(result).toEqual({ created: 2, totalCents: 135000 });
      const quotes = await tx.quote.findMany({
        where: { propertyId: { in: [later.propertyId, now.propertyId] } },
        include: { lines: true },
        orderBy: { numberSeq: "asc" },
      });
      expect(quotes).toHaveLength(2);
      const [first, second] = quotes;
      expect(first).toMatchObject({
        status: "ACCEPTED",
        numberYear: 2098,
        linkToken: null,
        sentAt: null,
        recipientName: null,
        wordingSnapshot: null,
        acceptedMethod: null,
      });
      expect(second!.numberSeq).toBe(first!.numberSeq! + 1);
      expect(first!.importedAt).not.toBeNull();
      expect(toDateString(first!.billFromMonth!)).toBe("2098-03-01");
      // Visits can start today; a past billing month keeps its own 1st.
      expect(toDateString(first!.acceptedStartDate!)).toBe(TODAY);
      expect(toDateString(second!.acceptedStartDate!)).toBe("2097-12-01");
      expect(first!.lines).toMatchObject([
        { lineKind: "PRICED", billing: "MONTHLY", amountCents: 65000 },
      ]);
      const lead = await tx.customer.findUniqueOrThrow({ where: { id: later.customerId } });
      expect(lead.status).toBe("ACTIVE");
      const contacts = await tx.contact.findMany({ where: { customerId: later.customerId } });
      expect(contacts.every((c) => !c.portalAccess && c.portalInvitedAt === null)).toBe(true);
      expect(await tx.invoice.count({ where: { customerId: later.customerId } })).toBe(0);
    });
  });

  it("has nothing to do the second time", async () => {
    await withRollback(async (tx) => {
      const a = await makeBillingCustomer(tx);
      const text = file([a.propertyId, "650"]);
      await commitAgreementImport(tx, owner, text, "2098-02", TODAY);
      await expect(commitAgreementImport(tx, owner, text, "2098-02", TODAY)).rejects.toThrow(
        AGREEMENT_MESSAGES.nothing,
      );
      const preview = await previewAgreementImport(tx, owner, text, "2098-02", TODAY);
      expect(preview.errors).toEqual([{ line: 2, message: AGREEMENT_MESSAGES.notAvailable }]);
    });
  });

  it("removes a mistake while no invoice uses it, and the property can be imported again", async () => {
    await withRollback(async (tx) => {
      const a = await makeBillingCustomer(tx);
      const text = file([a.propertyId, "650"]);
      await commitAgreementImport(tx, owner, text, "2098-02", TODAY);
      const quote = await tx.quote.findFirstOrThrow({
        where: { propertyId: a.propertyId },
        include: { lines: true },
      });
      await expect(removeImportedAgreement(tx, manager, quote.id)).rejects.toThrow(ForbiddenError);

      const invoice = await tx.invoice.create({
        data: {
          customerId: a.customerId,
          billToCustomerId: a.customerId,
          kind: "MONTHLY",
          serviceMonth: new Date("2098-02-01T00:00:00Z"),
          lines: {
            create: [
              {
                kind: "SERVICE",
                description: "ZZ E2E line",
                amountCents: 65000,
                sortOrder: 1,
                sourceQuoteLineId: quote.lines[0]!.id,
              },
            ],
          },
        },
      });
      await expect(removeImportedAgreement(tx, owner, quote.id)).rejects.toThrow(
        AGREEMENT_MESSAGES.invoiced,
      );
      await tx.invoiceLine.deleteMany({ where: { invoiceId: invoice.id } });

      await removeImportedAgreement(tx, owner, quote.id);
      const after = await tx.quote.findUniqueOrThrow({ where: { id: quote.id } });
      expect(after.status).toBe("WITHDRAWN");
      expect((await auditFor(tx, "quote", quote.id)).map((r) => r.action)).toContain(
        "quote.withdrawn",
      );
      const again = await previewAgreementImport(tx, owner, text, "2098-02", TODAY);
      expect(again.create).toHaveLength(1);
    });
  });

  it("refuses to remove a real quote", async () => {
    await withRollback(async (tx) => {
      const a = await makeBillingCustomer(tx);
      const { quoteId } = await makeAcceptedQuote(tx, {
        customerId: a.customerId,
        propertyId: a.propertyId,
        startDate: "2098-01-01",
        lines: [serviceLine(100000)],
      });
      await expect(removeImportedAgreement(tx, owner, quoteId)).rejects.toThrow(
        AGREEMENT_MESSAGES.notImported,
      );
    });
  });
});
